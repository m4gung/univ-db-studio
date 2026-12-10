use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::data::quote_ident;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnDesign {
    pub name: String,
    pub data_type: String,
    pub length_or_precision: Option<String>,
    pub nullable: bool,
    pub default_value: Option<String>,
    pub is_primary_key: bool,
    pub is_unique: bool,
    pub is_identity: bool,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKeyDesign {
    pub name: String,
    pub column: String,
    pub ref_schema: String,
    pub ref_table: String,
    pub ref_column: String,
    pub on_delete: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckConstraintDesign {
    pub name: String,
    pub expression: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexDesign {
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDesignSpec {
    pub schema: String,
    pub table_name: String,
    pub columns: Vec<ColumnDesign>,
    pub foreign_keys: Vec<ForeignKeyDesign>,
    pub check_constraints: Vec<CheckConstraintDesign>,
    pub indexes: Vec<IndexDesign>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AlterTableOp {
    AddColumn { column: ColumnDesign },
    DropColumn { column_name: String },
    RenameColumn { old_name: String, new_name: String },
    AddIndex { index: IndexDesign },
    DropIndex { index_name: String },
}

fn format_column_type(col: &ColumnDesign) -> Result<String, AppError> {
    let base = col.data_type.trim();
    if base.is_empty() {
        return Err(AppError::Validation(format!(
            "Data type is required for column {}",
            col.name
        )));
    }
    match col.length_or_precision.as_deref().map(str::trim) {
        Some(param) if !param.is_empty() => Ok(format!("{base}({param})")),
        _ => Ok(base.to_string()),
    }
}

fn format_column_def(col: &ColumnDesign) -> Result<String, AppError> {
    if col.name.trim().is_empty() {
        return Err(AppError::Validation(
            "Column name cannot be empty".to_string(),
        ));
    }
    let mut parts = vec![quote_ident(col.name.trim()), format_column_type(col)?];

    if col.is_identity {
        parts.push("GENERATED ALWAYS AS IDENTITY".to_string());
    }
    if !col.nullable || col.is_primary_key {
        parts.push("NOT NULL".to_string());
    }
    if let Some(def) = col.default_value.as_deref().map(str::trim) {
        if !def.is_empty() && !col.is_identity {
            parts.push(format!("DEFAULT {def}"));
        }
    }
    if col.is_unique && !col.is_primary_key {
        parts.push("UNIQUE".to_string());
    }

    Ok(parts.join(" "))
}

pub fn generate_create_table_ddl(spec: &TableDesignSpec) -> Result<String, AppError> {
    if spec.schema.trim().is_empty() || spec.table_name.trim().is_empty() {
        return Err(AppError::Validation(
            "Schema and table name are required".to_string(),
        ));
    }
    if spec.columns.is_empty() {
        return Err(AppError::Validation(
            "At least one column is required".to_string(),
        ));
    }

    let qualified_table = format!(
        "{}.{}",
        quote_ident(spec.schema.trim()),
        quote_ident(spec.table_name.trim())
    );

    let mut body_lines: Vec<String> = Vec::new();
    let mut pk_cols: Vec<String> = Vec::new();

    for col in &spec.columns {
        body_lines.push(format!("  {}", format_column_def(col)?));
        if col.is_primary_key {
            pk_cols.push(quote_ident(col.name.trim()));
        }
    }

    if !pk_cols.is_empty() {
        body_lines.push(format!("  PRIMARY KEY ({})", pk_cols.join(", ")));
    }

    for fk in &spec.foreign_keys {
        if fk.column.trim().is_empty()
            || fk.ref_table.trim().is_empty()
            || fk.ref_column.trim().is_empty()
        {
            return Err(AppError::Validation(
                "Foreign key requires column, referenced table, and referenced column".to_string(),
            ));
        }
        let cname = if fk.name.trim().is_empty() {
            format!("fk_{}_{}", spec.table_name.trim(), fk.column.trim())
        } else {
            fk.name.trim().to_string()
        };
        let ref_schema = if fk.ref_schema.trim().is_empty() {
            spec.schema.trim()
        } else {
            fk.ref_schema.trim()
        };
        let on_del = match fk.on_delete.trim().to_uppercase().as_str() {
            "CASCADE" | "SET NULL" | "RESTRICT" | "NO ACTION" => fk.on_delete.trim().to_uppercase(),
            _ => "NO ACTION".to_string(),
        };
        body_lines.push(format!(
            "  CONSTRAINT {} FOREIGN KEY ({}) REFERENCES {}.{} ({}) ON DELETE {on_del}",
            quote_ident(&cname),
            quote_ident(fk.column.trim()),
            quote_ident(ref_schema),
            quote_ident(fk.ref_table.trim()),
            quote_ident(fk.ref_column.trim()),
        ));
    }

    for chk in &spec.check_constraints {
        if chk.expression.trim().is_empty() {
            continue;
        }
        let cname = if chk.name.trim().is_empty() {
            format!("chk_{}", spec.table_name.trim())
        } else {
            chk.name.trim().to_string()
        };
        body_lines.push(format!(
            "  CONSTRAINT {} CHECK ({})",
            quote_ident(&cname),
            chk.expression.trim()
        ));
    }

    let mut statements = vec![format!(
        "CREATE TABLE {qualified_table} (\n{}\n);",
        body_lines.join(",\n")
    )];

    for idx in &spec.indexes {
        if idx.columns.is_empty() {
            continue;
        }
        let idx_name = if idx.name.trim().is_empty() {
            format!("idx_{}_{}", spec.table_name.trim(), idx.columns.join("_"))
        } else {
            idx.name.trim().to_string()
        };
        let unique_kw = if idx.unique { "UNIQUE " } else { "" };
        let cols_sql = idx
            .columns
            .iter()
            .map(|c| quote_ident(c.trim()))
            .collect::<Vec<_>>()
            .join(", ");
        statements.push(format!(
            "CREATE {unique_kw}INDEX {} ON {qualified_table} ({cols_sql});",
            quote_ident(&idx_name)
        ));
    }

    if let Some(comment) = spec
        .comment
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let escaped = comment.replace('\'', "''");
        statements.push(format!(
            "COMMENT ON TABLE {qualified_table} IS '{escaped}';"
        ));
    }

    for col in &spec.columns {
        if let Some(comment) = col
            .comment
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let escaped = comment.replace('\'', "''");
            statements.push(format!(
                "COMMENT ON COLUMN {qualified_table}.{} IS '{escaped}';",
                quote_ident(col.name.trim())
            ));
        }
    }

    Ok(statements.join("\n\n"))
}

pub fn generate_alter_table_ddl(
    schema: &str,
    table_name: &str,
    ops: &[AlterTableOp],
) -> Result<String, AppError> {
    if schema.trim().is_empty() || table_name.trim().is_empty() {
        return Err(AppError::Validation(
            "Schema and table name are required".to_string(),
        ));
    }
    let qualified_table = format!(
        "{}.{}",
        quote_ident(schema.trim()),
        quote_ident(table_name.trim())
    );
    let mut stmts = Vec::new();

    for op in ops {
        match op {
            AlterTableOp::AddColumn { column } => {
                stmts.push(format!(
                    "ALTER TABLE {qualified_table} ADD COLUMN {};",
                    format_column_def(column)?
                ));
            }
            AlterTableOp::DropColumn { column_name } => {
                stmts.push(format!(
                    "ALTER TABLE {qualified_table} DROP COLUMN {};",
                    quote_ident(column_name.trim())
                ));
            }
            AlterTableOp::RenameColumn { old_name, new_name } => {
                stmts.push(format!(
                    "ALTER TABLE {qualified_table} RENAME COLUMN {} TO {};",
                    quote_ident(old_name.trim()),
                    quote_ident(new_name.trim())
                ));
            }
            AlterTableOp::AddIndex { index } => {
                if index.columns.is_empty() {
                    return Err(AppError::Validation(
                        "Index requires at least one column".to_string(),
                    ));
                }
                let unique_kw = if index.unique { "UNIQUE " } else { "" };
                let cols_sql = index
                    .columns
                    .iter()
                    .map(|c| quote_ident(c.trim()))
                    .collect::<Vec<_>>()
                    .join(", ");
                stmts.push(format!(
                    "CREATE {unique_kw}INDEX {} ON {qualified_table} ({cols_sql});",
                    quote_ident(index.name.trim())
                ));
            }
            AlterTableOp::DropIndex { index_name } => {
                stmts.push(format!(
                    "DROP INDEX {}.{};",
                    quote_ident(schema.trim()),
                    quote_ident(index_name.trim())
                ));
            }
        }
    }

    Ok(stmts.join("\n"))
}

pub async fn execute_ddl(pool: &PgPool, ddl: &str, read_only: bool) -> Result<(), AppError> {
    if read_only {
        return Err(AppError::Validation(
            "Session is read-only. DDL execution is disabled.".to_string(),
        ));
    }
    if ddl.trim().is_empty() {
        return Err(AppError::Validation("DDL script is empty".to_string()));
    }

    let mut conn = pool
        .acquire()
        .await
        .map_err(|e| AppError::Storage(format!("Failed to acquire connection: {e}")))?;

    sqlx::query("BEGIN")
        .execute(&mut *conn)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to start DDL transaction: {e}")))?;

    let mut stream = sqlx::raw_sql(ddl).fetch_many(&mut *conn);
    while let Some(item) = stream.next().await {
        if let Err(e) = item {
            drop(stream);
            let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
            return Err(AppError::Validation(format!("DDL execution failed: {e}")));
        }
    }
    drop(stream);

    sqlx::query("COMMIT")
        .execute(&mut *conn)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to commit DDL transaction: {e}")))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_create_table_with_pk_fk_and_index() {
        let spec = TableDesignSpec {
            schema: "public".to_string(),
            table_name: "orders".to_string(),
            columns: vec![
                ColumnDesign {
                    name: "id".to_string(),
                    data_type: "bigint".to_string(),
                    length_or_precision: None,
                    nullable: false,
                    default_value: None,
                    is_primary_key: true,
                    is_unique: false,
                    is_identity: true,
                    comment: None,
                },
                ColumnDesign {
                    name: "user_id".to_string(),
                    data_type: "bigint".to_string(),
                    length_or_precision: None,
                    nullable: false,
                    default_value: None,
                    is_primary_key: false,
                    is_unique: false,
                    is_identity: false,
                    comment: None,
                },
            ],
            foreign_keys: vec![ForeignKeyDesign {
                name: "fk_orders_user".to_string(),
                column: "user_id".to_string(),
                ref_schema: "public".to_string(),
                ref_table: "users".to_string(),
                ref_column: "id".to_string(),
                on_delete: "CASCADE".to_string(),
            }],
            check_constraints: vec![],
            indexes: vec![IndexDesign {
                name: "idx_orders_user".to_string(),
                columns: vec!["user_id".to_string()],
                unique: false,
            }],
            comment: Some("Customer orders".to_string()),
        };

        let ddl = generate_create_table_ddl(&spec).expect("generate ddl");
        assert!(ddl.contains("CREATE TABLE \"public\".\"orders\""));
        assert!(ddl.contains("GENERATED ALWAYS AS IDENTITY"));
        assert!(ddl.contains("PRIMARY KEY (\"id\")"));
        assert!(ddl.contains(
            "FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\" (\"id\") ON DELETE CASCADE"
        ));
        assert!(
            ddl.contains("CREATE INDEX \"idx_orders_user\" ON \"public\".\"orders\" (\"user_id\")")
        );
    }

    #[test]
    fn generates_alter_table_statements() {
        let ddl = generate_alter_table_ddl(
            "public",
            "users",
            &[AlterTableOp::AddColumn {
                column: ColumnDesign {
                    name: "bio".to_string(),
                    data_type: "text".to_string(),
                    length_or_precision: None,
                    nullable: true,
                    default_value: None,
                    is_primary_key: false,
                    is_unique: false,
                    is_identity: false,
                    comment: None,
                },
            }],
        )
        .expect("alter ddl");
        assert_eq!(
            ddl,
            "ALTER TABLE \"public\".\"users\" ADD COLUMN \"bio\" text;"
        );
    }
}
