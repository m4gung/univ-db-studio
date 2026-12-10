use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::postgres::PgArguments;
use sqlx::query::Query;
use sqlx::{Arguments, PgPool, Postgres};
use std::collections::HashMap;

use crate::error::AppError;
use crate::metadata::postgres as pg_meta;
use crate::metadata::types::ColumnInfo;
use crate::query::{QueryColumn, QueryExecutionResult};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseTableParams {
    pub schema: String,
    pub table: String,
    pub page: u32,
    pub page_size: u32,
    pub sort_column: Option<String>,
    pub sort_asc: Option<bool>,
    pub filter_column: Option<String>,
    pub filter_operator: Option<String>,
    pub filter_value: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableBrowseResult {
    pub columns: Vec<ColumnInfo>,
    pub primary_key_columns: Vec<String>,
    pub grid: QueryExecutionResult,
    pub total_rows: i64,
    pub page: u32,
    pub page_size: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TableRowChange {
    Update {
        #[serde(rename = "pkValues")]
        pk_values: HashMap<String, Value>,
        updates: HashMap<String, Value>,
    },
    Insert {
        values: HashMap<String, Value>,
    },
    Delete {
        #[serde(rename = "pkValues")]
        pk_values: HashMap<String, Value>,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitChangesResult {
    pub applied_count: usize,
    pub message: String,
}

pub fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

fn validate_column<'a>(columns: &'a [ColumnInfo], name: &str) -> Result<&'a ColumnInfo, AppError> {
    columns
        .iter()
        .find(|c| c.name == name)
        .ok_or_else(|| AppError::Validation(format!("Unknown column: {name}")))
}

pub async fn browse_table(
    pool: &PgPool,
    params: &BrowseTableParams,
) -> Result<TableBrowseResult, AppError> {
    let details = pg_meta::fetch_table_details(pool, &params.schema, &params.table).await?;
    let pk_columns: Vec<String> = details
        .columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.clone())
        .collect();

    let qualified_table = format!(
        "{}.{}",
        quote_ident(&params.schema),
        quote_ident(&params.table)
    );

    let mut where_clause = String::new();
    let mut filter_bind: Option<String> = None;

    if let Some(col_name) = params.filter_column.as_deref().filter(|s| !s.is_empty()) {
        validate_column(&details.columns, col_name)?;
        let q_col = quote_ident(col_name);
        let op = params.filter_operator.as_deref().unwrap_or("contains");
        match op {
            "is_null" => where_clause = format!(" WHERE {q_col} IS NULL"),
            "is_not_null" => where_clause = format!(" WHERE {q_col} IS NOT NULL"),
            "equals" => {
                where_clause = format!(" WHERE {q_col}::text = $1");
                filter_bind = Some(params.filter_value.clone().unwrap_or_default());
            }
            "not_equals" => {
                where_clause = format!(" WHERE {q_col}::text <> $1");
                filter_bind = Some(params.filter_value.clone().unwrap_or_default());
            }
            _ => {
                where_clause = format!(" WHERE {q_col}::text ILIKE $1");
                let val = params.filter_value.clone().unwrap_or_default();
                filter_bind = Some(format!("%{val}%"));
            }
        }
    }

    let count_sql = format!("SELECT COUNT(*)::bigint FROM {qualified_table}{where_clause}");
    let mut count_q = sqlx::query_as::<_, (i64,)>(&count_sql);
    if let Some(ref b) = filter_bind {
        count_q = count_q.bind(b);
    }
    let (total_rows,) = count_q
        .fetch_one(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to count rows: {e}")))?;

    let mut order_clause = String::new();
    if let Some(sort_col) = params.sort_column.as_deref().filter(|s| !s.is_empty()) {
        validate_column(&details.columns, sort_col)?;
        let dir = if params.sort_asc.unwrap_or(true) {
            "ASC"
        } else {
            "DESC"
        };
        order_clause = format!(" ORDER BY {} {dir}", quote_ident(sort_col));
    } else if !pk_columns.is_empty() {
        let pk_list = pk_columns
            .iter()
            .map(|c| quote_ident(c))
            .collect::<Vec<_>>()
            .join(", ");
        order_clause = format!(" ORDER BY {pk_list} ASC");
    }

    let page_size = params.page_size.clamp(1, 1000);
    let page = params.page.max(1);
    let offset = i64::from(page - 1) * i64::from(page_size);

    let (limit_idx, offset_idx) = if filter_bind.is_some() {
        (2, 3)
    } else {
        (1, 2)
    };
    let data_sql = format!(
        "SELECT * FROM {qualified_table}{where_clause}{order_clause} LIMIT ${limit_idx} OFFSET ${offset_idx}"
    );

    let started = std::time::Instant::now();
    let mut data_q = sqlx::query(&data_sql);
    if let Some(ref b) = filter_bind {
        data_q = data_q.bind(b);
    }
    data_q = data_q.bind(i64::from(page_size)).bind(offset);

    let pg_rows = data_q
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to browse table: {e}")))?;

    let grid_columns: Vec<QueryColumn> = details
        .columns
        .iter()
        .map(|c| QueryColumn {
            name: c.name.clone(),
            type_name: c.data_type.clone(),
        })
        .collect();

    let rows: Vec<Vec<Value>> = pg_rows
        .iter()
        .map(crate::query::pg_row_to_json_vec)
        .collect();
    let row_count = rows.len();
    let duration_ms = started.elapsed().as_millis() as u64;

    Ok(TableBrowseResult {
        columns: details.columns,
        primary_key_columns: pk_columns,
        grid: QueryExecutionResult {
            query_id: format!("browse-{}-{}", params.schema, params.table),
            columns: grid_columns,
            rows,
            row_count,
            rows_affected: 0,
            truncated: false,
            duration_ms,
            message: format!("Loaded {row_count} of {total_rows} rows in {duration_ms} ms"),
        },
        total_rows,
        page,
        page_size,
    })
}

pub async fn commit_table_changes(
    pool: &PgPool,
    schema: &str,
    table: &str,
    changes: &[TableRowChange],
    read_only: bool,
) -> Result<CommitChangesResult, AppError> {
    if read_only {
        return Err(AppError::Validation(
            "Session is read-only. Data edits are disabled.".to_string(),
        ));
    }
    if changes.is_empty() {
        return Ok(CommitChangesResult {
            applied_count: 0,
            message: "No pending changes to apply.".to_string(),
        });
    }

    let details = pg_meta::fetch_table_details(pool, schema, table).await?;
    let pk_cols: Vec<String> = details
        .columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.clone())
        .collect();

    let qualified_table = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| AppError::Storage(format!("Failed to start transaction: {e}")))?;

    for change in changes {
        match change {
            TableRowChange::Insert { values } => {
                if values.is_empty() {
                    return Err(AppError::Validation("Insert row has no values".to_string()));
                }
                let mut col_names = Vec::new();
                let mut placeholders = Vec::new();
                let mut args = PgArguments::default();

                for (idx, (col, val)) in (1usize..).zip(values.iter()) {
                    validate_column(&details.columns, col)?;
                    col_names.push(quote_ident(col));
                    placeholders.push(format!("${idx}"));
                    bind_json_arg(&mut args, val)?;
                }

                let sql = format!(
                    "INSERT INTO {qualified_table} ({}) VALUES ({})",
                    col_names.join(", "),
                    placeholders.join(", ")
                );
                let q: Query<'_, Postgres, PgArguments> = sqlx::query_with(&sql, args);
                q.execute(&mut *tx)
                    .await
                    .map_err(|e| AppError::Validation(format!("Insert failed: {e}")))?;
            }
            TableRowChange::Update { pk_values, updates } => {
                if pk_cols.is_empty() {
                    return Err(AppError::Validation(
                        "Cannot update rows on a table without a Primary Key.".to_string(),
                    ));
                }
                if updates.is_empty() {
                    continue;
                }
                let mut set_parts = Vec::new();
                let mut where_parts = Vec::new();
                let mut args = PgArguments::default();
                let mut idx = 1usize;

                for (col, val) in updates {
                    validate_column(&details.columns, col)?;
                    set_parts.push(format!("{} = ${idx}", quote_ident(col)));
                    bind_json_arg(&mut args, val)?;
                    idx += 1;
                }
                for pk_col in &pk_cols {
                    let pk_val = pk_values.get(pk_col).ok_or_else(|| {
                        AppError::Validation(format!("Missing primary key value for {pk_col}"))
                    })?;
                    where_parts.push(format!("{} = ${idx}", quote_ident(pk_col)));
                    bind_json_arg(&mut args, pk_val)?;
                    idx += 1;
                }

                let sql = format!(
                    "UPDATE {qualified_table} SET {} WHERE {}",
                    set_parts.join(", "),
                    where_parts.join(" AND ")
                );
                let res = sqlx::query_with(&sql, args)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| AppError::Validation(format!("Update failed: {e}")))?;
                if res.rows_affected() == 0 {
                    return Err(AppError::Validation(
                        "Row was not updated (concurrent modification or missing row). Transaction rolled back.".to_string(),
                    ));
                }
            }
            TableRowChange::Delete { pk_values } => {
                if pk_cols.is_empty() {
                    return Err(AppError::Validation(
                        "Cannot delete rows on a table without a Primary Key.".to_string(),
                    ));
                }
                let mut where_parts = Vec::new();
                let mut args = PgArguments::default();

                for (idx, pk_col) in (1usize..).zip(pk_cols.iter()) {
                    let pk_val = pk_values.get(pk_col).ok_or_else(|| {
                        AppError::Validation(format!("Missing primary key value for {pk_col}"))
                    })?;
                    where_parts.push(format!("{} = ${idx}", quote_ident(pk_col)));
                    bind_json_arg(&mut args, pk_val)?;
                }

                let sql = format!(
                    "DELETE FROM {qualified_table} WHERE {}",
                    where_parts.join(" AND ")
                );
                let res = sqlx::query_with(&sql, args)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| AppError::Validation(format!("Delete failed: {e}")))?;
                if res.rows_affected() == 0 {
                    return Err(AppError::Validation(
                        "Row was not deleted (concurrent modification or missing row). Transaction rolled back.".to_string(),
                    ));
                }
            }
        }
    }

    tx.commit()
        .await
        .map_err(|e| AppError::Storage(format!("Failed to commit transaction: {e}")))?;

    Ok(CommitChangesResult {
        applied_count: changes.len(),
        message: format!("Committed {} change(s) successfully.", changes.len()),
    })
}

fn bind_json_arg(args: &mut PgArguments, val: &Value) -> Result<(), AppError> {
    match val {
        Value::Null => args
            .add(None::<String>)
            .map_err(|e| AppError::Internal(e.to_string())),
        Value::Bool(b) => args.add(*b).map_err(|e| AppError::Internal(e.to_string())),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                args.add(i).map_err(|e| AppError::Internal(e.to_string()))
            } else if let Some(f) = n.as_f64() {
                args.add(f).map_err(|e| AppError::Internal(e.to_string()))
            } else {
                args.add(n.to_string())
                    .map_err(|e| AppError::Internal(e.to_string()))
            }
        }
        Value::String(s) => args
            .add(s.as_str())
            .map_err(|e| AppError::Internal(e.to_string())),
        Value::Array(_) | Value::Object(_) => args
            .add(sqlx::types::Json(val))
            .map_err(|e| AppError::Internal(e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_identifiers_safely() {
        assert_eq!(quote_ident("users"), "\"users\"");
        assert_eq!(quote_ident("my\"table"), "\"my\"\"table\"");
    }
}
