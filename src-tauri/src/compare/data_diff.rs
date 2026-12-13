use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, Row};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::RwLock;

use crate::compare::{qualify_name, quote_ident};
use crate::error::AppError;

#[derive(Default)]
pub struct CompareCancelRegistry {
    tokens: RwLock<HashMap<String, Arc<AtomicBool>>>,
}

impl CompareCancelRegistry {
    pub async fn register(&self, job_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        let mut guard = self.tokens.write().await;
        guard.insert(job_id.to_string(), flag.clone());
        flag
    }

    pub async fn cancel(&self, job_id: &str) -> bool {
        let guard = self.tokens.read().await;
        if let Some(flag) = guard.get(job_id) {
            flag.store(true, Ordering::Relaxed);
            true
        } else {
            false
        }
    }

    pub async fn finish(&self, job_id: &str) {
        let mut guard = self.tokens.write().await;
        guard.remove(job_id);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RowDiffKind {
    SourceOnly,
    Modified,
    TargetOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DataSyncMode {
    InsertMissing,
    UpdateChanged,
    InsertAndUpdate,
    FullSync,
    SelectedOnly,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataCompareRequest {
    pub job_id: Option<String>,
    pub source_connection_id: String,
    pub target_connection_id: String,
    pub source_schema: String,
    pub target_schema: String,
    pub tables: Vec<TableCompareSpec>,
    pub batch_size: Option<usize>,
    pub max_rows_per_table: Option<usize>,
    pub sample_only: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableCompareSpec {
    pub table_name: String,
    pub key_columns: Vec<String>,
    pub compare_columns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellDiff {
    pub column: String,
    pub source_value: Value,
    pub target_value: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowDiffItem {
    pub id: String,
    pub kind: RowDiffKind,
    pub key_values: BTreeMap<String, Value>,
    pub source_row: Option<BTreeMap<String, Value>>,
    pub target_row: Option<BTreeMap<String, Value>>,
    pub changed_cells: Vec<CellDiff>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDataDiffResult {
    pub table_name: String,
    pub key_columns: Vec<String>,
    pub compared_columns: Vec<String>,
    pub requires_key_config: bool,
    pub warning: Option<String>,
    pub is_approximate: bool,
    pub source_rows_scanned: usize,
    pub target_rows_scanned: usize,
    pub source_only_count: usize,
    pub modified_count: usize,
    pub target_only_count: usize,
    pub identical_count: usize,
    pub diffs: Vec<RowDiffItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataComparisonResult {
    pub source_schema: String,
    pub target_schema: String,
    pub sample_only: bool,
    pub compared_at: String,
    pub tables: Vec<TableDataDiffResult>,
}

pub async fn compare_table_data(
    source_pool: &PgPool,
    target_pool: &PgPool,
    req: &DataCompareRequest,
    cancel_flag: Option<&AtomicBool>,
) -> Result<DataComparisonResult, AppError> {
    let batch_size = req.batch_size.unwrap_or(500).clamp(50, 5000);
    let sample_only = req.sample_only.unwrap_or(true);
    let max_rows = req
        .max_rows_per_table
        .unwrap_or(if sample_only { 1000 } else { 50_000 });

    let mut table_results = Vec::new();

    for spec in &req.tables {
        if cancel_flag.is_some_and(|f| f.load(Ordering::Relaxed)) {
            return Err(AppError::Validation(
                "Data comparison cancelled by user".to_string(),
            ));
        }

        let res = compare_single_table(
            source_pool,
            target_pool,
            &req.source_schema,
            &req.target_schema,
            spec,
            batch_size,
            max_rows,
            sample_only,
            cancel_flag,
        )
        .await?;
        table_results.push(res);
    }

    Ok(DataComparisonResult {
        source_schema: req.source_schema.clone(),
        target_schema: req.target_schema.clone(),
        sample_only,
        compared_at: chrono::Utc::now().to_rfc3339(),
        tables: table_results,
    })
}

#[allow(clippy::too_many_arguments)]
async fn compare_single_table(
    source_pool: &PgPool,
    target_pool: &PgPool,
    source_schema: &str,
    target_schema: &str,
    spec: &TableCompareSpec,
    batch_size: usize,
    max_rows: usize,
    sample_only: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<TableDataDiffResult, AppError> {
    let mut key_columns = spec.key_columns.clone();
    if key_columns.is_empty() {
        key_columns =
            detect_primary_key_columns(source_pool, source_schema, &spec.table_name).await?;
    }

    if key_columns.is_empty() {
        return Ok(TableDataDiffResult {
            table_name: spec.table_name.clone(),
            key_columns: Vec::new(),
            compared_columns: spec.compare_columns.clone(),
            requires_key_config: true,
            warning: Some(format!(
                "Table '{}' has no Primary Key. Select explicit matching key columns before comparing data.",
                spec.table_name
            )),
            is_approximate: false,
            source_rows_scanned: 0,
            target_rows_scanned: 0,
            source_only_count: 0,
            modified_count: 0,
            target_only_count: 0,
            identical_count: 0,
            diffs: Vec::new(),
        });
    }

    let mut compare_cols = spec.compare_columns.clone();
    if compare_cols.is_empty() {
        compare_cols = fetch_common_columns(
            source_pool,
            target_pool,
            source_schema,
            target_schema,
            &spec.table_name,
        )
        .await?;
    }

    for k in &key_columns {
        if !compare_cols.contains(k) {
            compare_cols.insert(0, k.clone());
        }
    }

    let (src_rows, src_truncated) = fetch_rows_chunked(
        source_pool,
        source_schema,
        &spec.table_name,
        &compare_cols,
        &key_columns,
        batch_size,
        max_rows,
        cancel_flag,
    )
    .await?;

    let (tgt_rows, tgt_truncated) = fetch_rows_chunked(
        target_pool,
        target_schema,
        &spec.table_name,
        &compare_cols,
        &key_columns,
        batch_size,
        max_rows,
        cancel_flag,
    )
    .await?;

    let mut src_map: BTreeMap<String, BTreeMap<String, Value>> = BTreeMap::new();
    for row in &src_rows {
        let key_sig = build_key_signature(row, &key_columns);
        src_map.insert(key_sig, row.clone());
    }

    let mut tgt_map: BTreeMap<String, BTreeMap<String, Value>> = BTreeMap::new();
    for row in &tgt_rows {
        let key_sig = build_key_signature(row, &key_columns);
        tgt_map.insert(key_sig, row.clone());
    }

    let mut diffs = Vec::new();
    let mut source_only_count = 0usize;
    let mut modified_count = 0usize;
    let mut target_only_count = 0usize;
    let mut identical_count = 0usize;

    for (key_sig, src_row) in &src_map {
        let key_values = extract_key_map(src_row, &key_columns);
        match tgt_map.get(key_sig) {
            None => {
                source_only_count += 1;
                diffs.push(RowDiffItem {
                    id: format!("{}:ins:{key_sig}", spec.table_name),
                    kind: RowDiffKind::SourceOnly,
                    key_values,
                    source_row: Some(src_row.clone()),
                    target_row: None,
                    changed_cells: Vec::new(),
                });
            }
            Some(tgt_row) => {
                let mut changed_cells = Vec::new();
                for col in &compare_cols {
                    if key_columns.contains(col) {
                        continue;
                    }
                    let sv = src_row.get(col).cloned().unwrap_or(Value::Null);
                    let tv = tgt_row.get(col).cloned().unwrap_or(Value::Null);
                    if !values_equal(&sv, &tv) {
                        changed_cells.push(CellDiff {
                            column: col.clone(),
                            source_value: sv,
                            target_value: tv,
                        });
                    }
                }
                if changed_cells.is_empty() {
                    identical_count += 1;
                } else {
                    modified_count += 1;
                    diffs.push(RowDiffItem {
                        id: format!("{}:upd:{key_sig}", spec.table_name),
                        kind: RowDiffKind::Modified,
                        key_values,
                        source_row: Some(src_row.clone()),
                        target_row: Some(tgt_row.clone()),
                        changed_cells,
                    });
                }
            }
        }
    }

    for (key_sig, tgt_row) in &tgt_map {
        if !src_map.contains_key(key_sig) {
            target_only_count += 1;
            diffs.push(RowDiffItem {
                id: format!("{}:del:{key_sig}", spec.table_name),
                kind: RowDiffKind::TargetOnly,
                key_values: extract_key_map(tgt_row, &key_columns),
                source_row: None,
                target_row: Some(tgt_row.clone()),
                changed_cells: Vec::new(),
            });
        }
    }

    let is_approximate = sample_only && (src_truncated || tgt_truncated);
    let warning = if is_approximate {
        Some(format!(
            "Sample comparison limited to {} rows per side. Switch to Full Comparison or increase batch limit for complete results.",
            max_rows
        ))
    } else {
        None
    };

    Ok(TableDataDiffResult {
        table_name: spec.table_name.clone(),
        key_columns,
        compared_columns: compare_cols,
        requires_key_config: false,
        warning,
        is_approximate,
        source_rows_scanned: src_rows.len(),
        target_rows_scanned: tgt_rows.len(),
        source_only_count,
        modified_count,
        target_only_count,
        identical_count,
        diffs,
    })
}

async fn detect_primary_key_columns(
    pool: &PgPool,
    schema: &str,
    table: &str,
) -> Result<Vec<String>, AppError> {
    let cols: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT a.attname
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
        WHERE n.nspname = $1
          AND c.relname = $2
          AND i.indisprimary
        ORDER BY k.ord
        "#,
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to detect PK for {schema}.{table}: {e}")))?;
    Ok(cols)
}

async fn fetch_common_columns(
    source_pool: &PgPool,
    target_pool: &PgPool,
    source_schema: &str,
    target_schema: &str,
    table: &str,
) -> Result<Vec<String>, AppError> {
    let src_cols: Vec<String> = sqlx::query_scalar(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
    )
    .bind(source_schema)
    .bind(table)
    .fetch_all(source_pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to list source columns: {e}")))?;

    let tgt_cols: Vec<String> = sqlx::query_scalar(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
    )
    .bind(target_schema)
    .bind(table)
    .fetch_all(target_pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to list target columns: {e}")))?;

    Ok(src_cols
        .into_iter()
        .filter(|c| tgt_cols.contains(c))
        .collect())
}

#[allow(clippy::too_many_arguments)]
async fn fetch_rows_chunked(
    pool: &PgPool,
    schema: &str,
    table: &str,
    columns: &[String],
    key_columns: &[String],
    batch_size: usize,
    max_rows: usize,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(Vec<BTreeMap<String, Value>>, bool), AppError> {
    let select_list = columns
        .iter()
        .map(|c| quote_ident(c))
        .collect::<Vec<_>>()
        .join(", ");
    let order_list = key_columns
        .iter()
        .map(|c| quote_ident(c))
        .collect::<Vec<_>>()
        .join(", ");
    let qtable = qualify_name(schema, table);

    let mut all_rows = Vec::new();
    let mut offset = 0usize;
    let mut truncated = false;

    while all_rows.len() < max_rows {
        if cancel_flag.is_some_and(|f| f.load(Ordering::Relaxed)) {
            return Err(AppError::Validation(
                "Data comparison cancelled by user".to_string(),
            ));
        }

        let remaining = max_rows - all_rows.len();
        let limit = batch_size.min(remaining);
        let sql = format!(
            "SELECT row_to_json(sub) AS row_json FROM (SELECT {select_list} FROM {qtable} ORDER BY {order_list} LIMIT {limit} OFFSET {offset}) sub"
        );
        let rows = sqlx::query(&sql)
            .fetch_all(pool)
            .await
            .map_err(|e| AppError::Validation(format!("Chunked read failed on {qtable}: {e}")))?;

        let count = rows.len();
        for r in rows {
            let val: Value = r.get("row_json");
            if let Value::Object(map) = val {
                let bmap: BTreeMap<String, Value> = map.into_iter().collect();
                all_rows.push(bmap);
            }
        }
        if count < limit {
            break;
        }
        offset += count;
        if all_rows.len() >= max_rows {
            truncated = true;
            break;
        }
    }

    Ok((all_rows, truncated))
}

fn build_key_signature(row: &BTreeMap<String, Value>, key_columns: &[String]) -> String {
    key_columns
        .iter()
        .map(|k| {
            let v = row.get(k).unwrap_or(&Value::Null);
            serde_json::to_string(v).unwrap_or_else(|_| "null".to_string())
        })
        .collect::<Vec<_>>()
        .join("|")
}

fn extract_key_map(
    row: &BTreeMap<String, Value>,
    key_columns: &[String],
) -> BTreeMap<String, Value> {
    let mut map = BTreeMap::new();
    for k in key_columns {
        map.insert(k.clone(), row.get(k).cloned().unwrap_or(Value::Null));
    }
    map
}

pub fn values_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Null, Value::Null) => true,
        (Value::Number(na), Value::Number(nb)) => {
            if na == nb {
                return true;
            }
            match (na.as_f64(), nb.as_f64()) {
                (Some(fa), Some(fb)) => (fa - fb).abs() < 1e-12,
                _ => false,
            }
        }
        (Value::Array(aa), Value::Array(ab)) => {
            aa.len() == ab.len() && aa.iter().zip(ab.iter()).all(|(x, y)| values_equal(x, y))
        }
        (Value::Object(oa), Value::Object(ob)) => {
            oa.len() == ob.len()
                && oa
                    .iter()
                    .all(|(k, va)| ob.get(k).is_some_and(|vb| values_equal(va, vb)))
        }
        _ => a == b,
    }
}

pub fn generate_data_sync_sql(
    target_schema: &str,
    table_result: &TableDataDiffResult,
    mode: DataSyncMode,
    selected_diff_ids: &[String],
    allow_delete: bool,
) -> Vec<String> {
    let qtable = qualify_name(target_schema, &table_result.table_name);
    let mut stmts = Vec::new();

    for diff in &table_result.diffs {
        if mode == DataSyncMode::SelectedOnly && !selected_diff_ids.contains(&diff.id) {
            continue;
        }
        match diff.kind {
            RowDiffKind::SourceOnly => {
                if matches!(
                    mode,
                    DataSyncMode::InsertMissing
                        | DataSyncMode::InsertAndUpdate
                        | DataSyncMode::FullSync
                        | DataSyncMode::SelectedOnly
                ) {
                    if let Some(src_row) = &diff.source_row {
                        let cols: Vec<String> = src_row.keys().map(|k| quote_ident(k)).collect();
                        let vals: Vec<String> = src_row.values().map(json_to_sql_literal).collect();
                        let pk_cols: Vec<String> = table_result
                            .key_columns
                            .iter()
                            .map(|k| quote_ident(k))
                            .collect();
                        let update_cols: Vec<String> = src_row
                            .keys()
                            .filter(|k| !table_result.key_columns.contains(k))
                            .map(|k| format!("{} = EXCLUDED.{}", quote_ident(k), quote_ident(k)))
                            .collect();
                        let conflict = if update_cols.is_empty() {
                            format!("ON CONFLICT ({}) DO NOTHING", pk_cols.join(", "))
                        } else {
                            format!(
                                "ON CONFLICT ({}) DO UPDATE SET {}",
                                pk_cols.join(", "),
                                update_cols.join(", ")
                            )
                        };
                        stmts.push(format!(
                            "INSERT INTO {qtable} ({}) VALUES ({}) {conflict};",
                            cols.join(", "),
                            vals.join(", ")
                        ));
                    }
                }
            }
            RowDiffKind::Modified => {
                if matches!(
                    mode,
                    DataSyncMode::UpdateChanged
                        | DataSyncMode::InsertAndUpdate
                        | DataSyncMode::FullSync
                        | DataSyncMode::SelectedOnly
                ) && !diff.changed_cells.is_empty()
                {
                    let sets: Vec<String> = diff
                        .changed_cells
                        .iter()
                        .map(|c| {
                            format!(
                                "{} = {}",
                                quote_ident(&c.column),
                                json_to_sql_literal(&c.source_value)
                            )
                        })
                        .collect();
                    let where_clause = diff
                        .key_values
                        .iter()
                        .map(|(k, v)| format!("{} = {}", quote_ident(k), json_to_sql_literal(v)))
                        .collect::<Vec<_>>()
                        .join(" AND ");
                    stmts.push(format!(
                        "UPDATE {qtable} SET {} WHERE {where_clause};",
                        sets.join(", ")
                    ));
                }
            }
            RowDiffKind::TargetOnly => {
                if allow_delete
                    && matches!(mode, DataSyncMode::FullSync | DataSyncMode::SelectedOnly)
                {
                    let where_clause = diff
                        .key_values
                        .iter()
                        .map(|(k, v)| format!("{} = {}", quote_ident(k), json_to_sql_literal(v)))
                        .collect::<Vec<_>>()
                        .join(" AND ");
                    stmts.push(format!("DELETE FROM {qtable} WHERE {where_clause};"));
                }
            }
        }
    }

    stmts
}

fn json_to_sql_literal(val: &Value) -> String {
    match val {
        Value::Null => "NULL".to_string(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => format!("'{}'", s.replace('\'', "''")),
        Value::Array(_) | Value::Object(_) => {
            let s = serde_json::to_string(val).unwrap_or_else(|_| "{}".to_string());
            format!("'{}'", s.replace('\'', "''"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_upsert_update_and_explicit_delete_safely() {
        let mut key_map = BTreeMap::new();
        key_map.insert("id".to_string(), Value::from(1));

        let mut src_row = BTreeMap::new();
        src_row.insert("id".to_string(), Value::from(1));
        src_row.insert("name".to_string(), Value::from("Alice"));

        let mut key_map_2 = BTreeMap::new();
        key_map_2.insert("id".to_string(), Value::from(2));

        let table_res = TableDataDiffResult {
            table_name: "users".to_string(),
            key_columns: vec!["id".to_string()],
            compared_columns: vec!["id".to_string(), "name".to_string()],
            requires_key_config: false,
            warning: None,
            is_approximate: false,
            source_rows_scanned: 1,
            target_rows_scanned: 1,
            source_only_count: 1,
            modified_count: 0,
            target_only_count: 1,
            identical_count: 0,
            diffs: vec![
                RowDiffItem {
                    id: "users:ins:1".to_string(),
                    kind: RowDiffKind::SourceOnly,
                    key_values: key_map,
                    source_row: Some(src_row),
                    target_row: None,
                    changed_cells: Vec::new(),
                },
                RowDiffItem {
                    id: "users:del:2".to_string(),
                    kind: RowDiffKind::TargetOnly,
                    key_values: key_map_2,
                    source_row: None,
                    target_row: None,
                    changed_cells: Vec::new(),
                },
            ],
        };

        let safe_stmts =
            generate_data_sync_sql("public", &table_res, DataSyncMode::FullSync, &[], false);
        assert_eq!(safe_stmts.len(), 1);
        assert!(safe_stmts[0].starts_with("INSERT INTO \"public\".\"users\""));

        let full_stmts =
            generate_data_sync_sql("public", &table_res, DataSyncMode::FullSync, &[], true);
        assert_eq!(full_stmts.len(), 2);
        assert!(full_stmts[1].starts_with("DELETE FROM \"public\".\"users\""));
    }
}
