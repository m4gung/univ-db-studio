use sqlx::{PgPool, Row};

use super::types::{
    ColumnInfo, ConstraintInfo, DatabaseInfo, ErdColumnNode, ErdRelationEdge, ErdTableNode,
    ExtensionInfo, IndexInfo, RelationInfo, RelationKind, RoutineInfo, SchemaErdGraph, SchemaInfo,
    SequenceInfo, TableDetails, TypeInfo,
};
use crate::error::AppError;

pub async fn fetch_databases(pool: &PgPool) -> Result<Vec<DatabaseInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT d.datname AS name,
               pg_catalog.pg_get_userbyid(d.datdba) AS owner,
               pg_catalog.pg_encoding_to_char(d.encoding) AS encoding,
               CASE WHEN has_database_privilege(d.datname, 'CONNECT')
                    THEN pg_catalog.pg_database_size(d.datname)
                    ELSE NULL
               END AS size_bytes
        FROM pg_catalog.pg_database d
        WHERE NOT d.datistemplate
        ORDER BY d.datname
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list databases: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| DatabaseInfo {
            name: r.get("name"),
            owner: r.get("owner"),
            encoding: r.get("encoding"),
            size_bytes: r.get("size_bytes"),
        })
        .collect())
}

pub async fn fetch_schemas(pool: &PgPool) -> Result<Vec<SchemaInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT nspname AS name,
               pg_catalog.pg_get_userbyid(nspowner) AS owner
        FROM pg_catalog.pg_namespace
        WHERE nspname NOT LIKE 'pg_temp_%'
          AND nspname NOT LIKE 'pg_toast_temp_%'
          AND nspname <> 'pg_toast'
        ORDER BY CASE WHEN nspname = 'public' THEN 0 ELSE 1 END, nspname
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list schemas: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| SchemaInfo {
            name: r.get("name"),
            owner: r.get("owner"),
        })
        .collect())
}

pub async fn fetch_relations(pool: &PgPool, schema: &str) -> Result<Vec<RelationInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT n.nspname AS schema_name,
               c.relname AS rel_name,
               c.relkind::text AS rel_kind,
               CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint ELSE NULL END AS row_estimate,
               CASE WHEN c.relkind IN ('r', 'p', 'm')
                    THEN pg_catalog.pg_total_relation_size(c.oid)
                    ELSE NULL
               END AS size_bytes,
               pg_catalog.obj_description(c.oid, 'pg_class') AS comment
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relkind IN ('r', 'p', 'v', 'm')
        ORDER BY c.relkind, c.relname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list relations: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let kind_char: String = r.get("rel_kind");
            let kind = match kind_char.as_str() {
                "v" => RelationKind::View,
                "m" => RelationKind::MaterializedView,
                _ => RelationKind::Table,
            };
            RelationInfo {
                schema: r.get("schema_name"),
                name: r.get("rel_name"),
                kind,
                row_estimate: r.get("row_estimate"),
                size_bytes: r.get("size_bytes"),
                comment: r.get("comment"),
            }
        })
        .collect())
}

pub async fn fetch_table_details(
    pool: &PgPool,
    schema: &str,
    table: &str,
) -> Result<TableDetails, AppError> {
    let col_rows = sqlx::query(
        r#"
        SELECT a.attname AS name,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
               NOT a.attnotnull AS is_nullable,
               pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS column_default,
               EXISTS (
                   SELECT 1 FROM pg_catalog.pg_index i
                   WHERE i.indrelid = c.oid
                     AND i.indisprimary
                     AND a.attnum = ANY(i.indkey)
               ) AS is_primary_key,
               a.attnum::int AS ordinal_position,
               pg_catalog.col_description(c.oid, a.attnum) AS comment
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = $1
          AND c.relname = $2
          AND a.attnum > 0
          AND NOT a.attisdropped
        ORDER BY a.attnum
        "#,
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list columns: {e}")))?;

    let columns = col_rows
        .into_iter()
        .map(|r| ColumnInfo {
            name: r.get("name"),
            data_type: r.get("data_type"),
            is_nullable: r.get("is_nullable"),
            column_default: r.get("column_default"),
            is_primary_key: r.get("is_primary_key"),
            ordinal_position: r.get("ordinal_position"),
            comment: r.get("comment"),
        })
        .collect();

    let idx_rows = sqlx::query(
        r#"
        SELECT ic.relname AS name,
               i.indisunique AS is_unique,
               i.indisprimary AS is_primary,
               pg_catalog.pg_get_indexdef(i.indexrelid) AS definition
        FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
        JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = $2
        ORDER BY i.indisprimary DESC, ic.relname
        "#,
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list indexes: {e}")))?;

    let indexes = idx_rows
        .into_iter()
        .map(|r| IndexInfo {
            name: r.get("name"),
            is_unique: r.get("is_unique"),
            is_primary: r.get("is_primary"),
            definition: r.get("definition"),
        })
        .collect();

    let con_rows = sqlx::query(
        r#"
        SELECT con.conname AS name,
               CASE con.contype
                   WHEN 'p' THEN 'PRIMARY KEY'
                   WHEN 'f' THEN 'FOREIGN KEY'
                   WHEN 'u' THEN 'UNIQUE'
                   WHEN 'c' THEN 'CHECK'
                   WHEN 'x' THEN 'EXCLUDE'
                   ELSE con.contype::text
               END AS constraint_type,
               pg_catalog.pg_get_constraintdef(con.oid) AS definition
        FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = $2
        ORDER BY con.contype, con.conname
        "#,
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list constraints: {e}")))?;

    let constraints = con_rows
        .into_iter()
        .map(|r| ConstraintInfo {
            name: r.get("name"),
            constraint_type: r.get("constraint_type"),
            definition: r.get("definition"),
        })
        .collect();

    Ok(TableDetails {
        schema: schema.to_string(),
        table: table.to_string(),
        columns,
        indexes,
        constraints,
    })
}

pub async fn fetch_routines(pool: &PgPool, schema: &str) -> Result<Vec<RoutineInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT n.nspname AS schema_name,
               p.proname AS name,
               CASE p.prokind::text
                   WHEN 'p' THEN 'procedure'
                   ELSE 'function'
               END AS kind,
               COALESCE(pg_catalog.pg_get_function_result(p.oid), 'void') AS return_type,
               COALESCE(pg_catalog.pg_get_function_arguments(p.oid), '') AS arguments
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = $1
          AND p.prokind IN ('f', 'p')
        ORDER BY p.proname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list routines: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| RoutineInfo {
            schema: r.get("schema_name"),
            name: r.get("name"),
            kind: r.get("kind"),
            return_type: r
                .try_get::<Option<String>, _>("return_type")
                .ok()
                .flatten()
                .unwrap_or_else(|| "void".to_string()),
            arguments: r.get("arguments"),
        })
        .collect())
}

pub async fn fetch_sequences(pool: &PgPool, schema: &str) -> Result<Vec<SequenceInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT sequence_schema AS schema_name,
               sequence_name AS name,
               data_type
        FROM information_schema.sequences
        WHERE sequence_schema = $1
        ORDER BY sequence_name
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list sequences: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| SequenceInfo {
            schema: r.get("schema_name"),
            name: r.get("name"),
            data_type: r.get("data_type"),
        })
        .collect())
}

pub async fn fetch_types(pool: &PgPool, schema: &str) -> Result<Vec<TypeInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT n.nspname AS schema_name,
               t.typname AS name,
               CASE t.typtype
                   WHEN 'e' THEN 'enum'
                   WHEN 'c' THEN 'composite'
                   WHEN 'd' THEN 'domain'
                   WHEN 'r' THEN 'range'
                   ELSE 'type'
               END AS kind
        FROM pg_catalog.pg_type t
        JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = $1
          AND t.typtype IN ('e', 'c', 'd', 'r')
        ORDER BY t.typname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list types: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| TypeInfo {
            schema: r.get("schema_name"),
            name: r.get("name"),
            kind: r.get("kind"),
        })
        .collect())
}

pub async fn fetch_extensions(pool: &PgPool) -> Result<Vec<ExtensionInfo>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT e.extname AS name,
               e.extversion AS version,
               n.nspname AS schema_name,
               pg_catalog.obj_description(e.oid, 'pg_extension') AS comment
        FROM pg_catalog.pg_extension e
        JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
        ORDER BY e.extname
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to list extensions: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| ExtensionInfo {
            name: r.get("name"),
            version: r.get("version"),
            schema: r.get("schema_name"),
            comment: r.get("comment"),
        })
        .collect())
}

pub async fn fetch_schema_erd(pool: &PgPool, schema: &str) -> Result<SchemaErdGraph, AppError> {
    let table_rows = sqlx::query(
        r#"
        SELECT c.relname AS name,
               COALESCE(c.reltuples::bigint, 0) AS row_estimate
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relkind IN ('r', 'p')
        ORDER BY c.relname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to load ERD tables: {e}")))?;

    let col_rows = sqlx::query(
        r#"
        SELECT c.relname AS table_name,
               a.attname AS col_name,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
               NOT a.attnotnull AS is_nullable,
               EXISTS (
                 SELECT 1 FROM pg_catalog.pg_index i
                 WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY(i.indkey)
               ) AS is_primary_key,
               EXISTS (
                 SELECT 1 FROM pg_catalog.pg_constraint con
                 WHERE con.conrelid = c.oid AND con.contype = 'f' AND a.attnum = ANY(con.conkey)
               ) AS is_foreign_key
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relkind IN ('r', 'p')
          AND a.attnum > 0
          AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to load ERD columns: {e}")))?;

    let edge_rows = sqlx::query(
        r#"
        SELECT con.conname AS constraint_name,
               sn.nspname AS from_schema,
               sc.relname AS from_table,
               ARRAY(
                 SELECT sa.attname
                 FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_catalog.pg_attribute sa ON sa.attrelid = con.conrelid AND sa.attnum = k.attnum
                 ORDER BY k.ord
               ) AS from_columns,
               tn.nspname AS to_schema,
               tc.relname AS to_table,
               ARRAY(
                 SELECT ta.attname
                 FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_catalog.pg_attribute ta ON ta.attrelid = con.confrelid AND ta.attnum = k.attnum
                 ORDER BY k.ord
               ) AS to_columns
        FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class sc ON sc.oid = con.conrelid
        JOIN pg_catalog.pg_namespace sn ON sn.oid = sc.relnamespace
        JOIN pg_catalog.pg_class tc ON tc.oid = con.confrelid
        JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
        WHERE sn.nspname = $1
          AND con.contype = 'f'
        ORDER BY sc.relname, con.conname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to load ERD foreign keys: {e}")))?;

    let mut cols_by_table: std::collections::HashMap<String, Vec<ErdColumnNode>> =
        std::collections::HashMap::new();
    for r in col_rows {
        let tbl: String = r.get("table_name");
        cols_by_table.entry(tbl).or_default().push(ErdColumnNode {
            name: r.get("col_name"),
            data_type: r.get("data_type"),
            is_nullable: r.get("is_nullable"),
            is_primary_key: r.get("is_primary_key"),
            is_foreign_key: r.get("is_foreign_key"),
        });
    }

    let tables = table_rows
        .into_iter()
        .map(|r| {
            let name: String = r.get("name");
            let row_est: i64 = r.get("row_estimate");
            ErdTableNode {
                schema: schema.to_string(),
                columns: cols_by_table.remove(&name).unwrap_or_default(),
                name,
                row_estimate: Some(row_est.max(0)),
            }
        })
        .collect();

    let edges = edge_rows
        .into_iter()
        .map(|r| ErdRelationEdge {
            constraint_name: r.get("constraint_name"),
            from_schema: r.get("from_schema"),
            from_table: r.get("from_table"),
            from_columns: r.get("from_columns"),
            to_schema: r.get("to_schema"),
            to_table: r.get("to_table"),
            to_columns: r.get("to_columns"),
        })
        .collect();

    Ok(SchemaErdGraph {
        schema: schema.to_string(),
        tables,
        edges,
    })
}
