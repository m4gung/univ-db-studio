use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use std::collections::BTreeMap;

use crate::compare::sha256_hex;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgColumnSnapshot {
    pub name: String,
    pub ordinal_position: i32,
    pub data_type: String,
    pub formatted_type: String,
    pub is_nullable: bool,
    pub column_default: Option<String>,
    pub is_identity: bool,
    pub identity_generation: Option<String>,
    pub is_generated: bool,
    pub generation_expression: Option<String>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgConstraintSnapshot {
    pub name: String,
    /// p = primary key, f = foreign key, u = unique, c = check, x = exclusion
    pub constraint_type: String,
    pub definition: String,
    pub columns: Vec<String>,
    pub referenced_schema: Option<String>,
    pub referenced_table: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgIndexSnapshot {
    pub name: String,
    pub table_name: String,
    pub is_unique: bool,
    pub method: String,
    pub definition: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgTableSnapshot {
    pub name: String,
    pub owner: String,
    pub comment: Option<String>,
    pub columns: Vec<PgColumnSnapshot>,
    pub constraints: Vec<PgConstraintSnapshot>,
    pub indexes: Vec<PgIndexSnapshot>,
    pub estimated_rows: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgViewSnapshot {
    pub name: String,
    pub is_materialized: bool,
    pub definition: String,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgRoutineSnapshot {
    pub name: String,
    pub identity_args: String,
    pub kind: String,
    pub definition: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgTriggerSnapshot {
    pub name: String,
    pub table_name: String,
    pub definition: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgSequenceSnapshot {
    pub name: String,
    pub data_type: String,
    pub start_value: i64,
    pub increment_by: i64,
    pub min_value: i64,
    pub max_value: i64,
    pub cache_size: i64,
    pub cycle: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgTypeSnapshot {
    pub name: String,
    /// enum | domain | composite
    pub kind: String,
    pub enum_labels: Vec<String>,
    pub domain_base_type: Option<String>,
    pub domain_default: Option<String>,
    pub domain_not_null: bool,
    pub composite_attributes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgExtensionSnapshot {
    pub name: String,
    pub version: String,
    pub schema: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaSnapshot {
    pub schema_name: String,
    pub schema_exists: bool,
    pub tables: BTreeMap<String, PgTableSnapshot>,
    pub views: BTreeMap<String, PgViewSnapshot>,
    pub routines: BTreeMap<String, PgRoutineSnapshot>,
    pub triggers: BTreeMap<String, PgTriggerSnapshot>,
    pub sequences: BTreeMap<String, PgSequenceSnapshot>,
    pub types: BTreeMap<String, PgTypeSnapshot>,
    pub extensions: BTreeMap<String, PgExtensionSnapshot>,
    pub fingerprint: String,
}

pub async fn introspect_schema(pool: &PgPool, schema: &str) -> Result<SchemaSnapshot, AppError> {
    let schema_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name = $1)",
    )
    .bind(schema)
    .fetch_one(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Schema check failed for '{schema}': {e}")))?;

    if !schema_exists {
        let mut empty = SchemaSnapshot {
            schema_name: schema.to_string(),
            schema_exists: false,
            tables: BTreeMap::new(),
            views: BTreeMap::new(),
            routines: BTreeMap::new(),
            triggers: BTreeMap::new(),
            sequences: BTreeMap::new(),
            types: BTreeMap::new(),
            extensions: BTreeMap::new(),
            fingerprint: String::new(),
        };
        empty.fingerprint = compute_fingerprint(&empty);
        return Ok(empty);
    }

    let tables = fetch_tables(pool, schema).await?;
    let views = fetch_views(pool, schema).await?;
    let routines = fetch_routines(pool, schema).await?;
    let triggers = fetch_triggers(pool, schema).await?;
    let sequences = fetch_sequences(pool, schema).await?;
    let types = fetch_types(pool, schema).await?;
    let extensions = fetch_extensions(pool).await?;

    let mut snap = SchemaSnapshot {
        schema_name: schema.to_string(),
        schema_exists: true,
        tables,
        views,
        routines,
        triggers,
        sequences,
        types,
        extensions,
        fingerprint: String::new(),
    };
    snap.fingerprint = compute_fingerprint(&snap);
    Ok(snap)
}

fn compute_fingerprint(snap: &SchemaSnapshot) -> String {
    let json = serde_json::to_vec(snap).unwrap_or_default();
    sha256_hex(&json)
}

async fn fetch_tables(
    pool: &PgPool,
    schema: &str,
) -> Result<BTreeMap<String, PgTableSnapshot>, AppError> {
    let table_rows = sqlx::query(
        r#"
        SELECT c.relname AS name,
               pg_get_userbyid(c.relowner) AS owner,
               obj_description(c.oid, 'pg_class') AS comment,
               COALESCE(c.reltuples::bigint, 0) AS estimated_rows
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relkind IN ('r', 'p')
        ORDER BY c.relname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to introspect tables in '{schema}': {e}")))?;

    let col_rows = sqlx::query(
        r#"
        SELECT c.relname AS table_name,
               a.attname AS col_name,
               a.attnum::int AS ordinal_position,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS formatted_type,
               NOT a.attnotnull AS is_nullable,
               pg_get_expr(ad.adbin, ad.adrelid) AS column_default,
               a.attidentity::text AS attidentity,
               a.attgenerated::text AS attgenerated,
               col_description(c.oid, a.attnum) AS comment
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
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
    .map_err(|e| {
        AppError::Validation(format!("Failed to introspect columns in '{schema}': {e}"))
    })?;

    let con_rows = sqlx::query(
        r#"
        SELECT tc.relname AS table_name,
               con.conname AS name,
               con.contype::text AS contype,
               pg_get_constraintdef(con.oid, true) AS definition,
               COALESCE(
                 (SELECT array_agg(att.attname ORDER BY u.ord)
                  FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
                  JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = u.attnum),
                 ARRAY[]::text[]
               ) AS columns,
               rn.nspname AS referenced_schema,
               rc.relname AS referenced_table
        FROM pg_constraint con
        JOIN pg_class tc ON tc.oid = con.conrelid
        JOIN pg_namespace tn ON tn.oid = tc.relnamespace
        LEFT JOIN pg_class rc ON rc.oid = con.confrelid
        LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
        WHERE tn.nspname = $1
          AND tc.relkind IN ('r', 'p')
        ORDER BY tc.relname, con.contype, con.conname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| {
        AppError::Validation(format!(
            "Failed to introspect constraints in '{schema}': {e}"
        ))
    })?;

    let idx_rows = sqlx::query(
        r#"
        SELECT t.relname AS table_name,
               ic.relname AS index_name,
               i.indisunique AS is_unique,
               am.amname AS method,
               pg_get_indexdef(i.indexrelid) AS definition
        FROM pg_index i
        JOIN pg_class t ON t.oid = i.indrelid
        JOIN pg_namespace tn ON tn.oid = t.relnamespace
        JOIN pg_class ic ON ic.oid = i.indexrelid
        JOIN pg_am am ON am.oid = ic.relam
        LEFT JOIN pg_constraint con ON con.conindid = i.indexrelid
        WHERE tn.nspname = $1
          AND t.relkind IN ('r', 'p')
          AND NOT i.indisprimary
          AND con.oid IS NULL
        ORDER BY t.relname, ic.relname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| {
        AppError::Validation(format!("Failed to introspect indexes in '{schema}': {e}"))
    })?;

    let mut tables = BTreeMap::new();
    for r in table_rows {
        let name: String = r.get("name");
        tables.insert(
            name.clone(),
            PgTableSnapshot {
                name,
                owner: r.get("owner"),
                comment: r.get("comment"),
                columns: Vec::new(),
                constraints: Vec::new(),
                indexes: Vec::new(),
                estimated_rows: r.get::<i64, _>("estimated_rows").max(0),
            },
        );
    }

    for r in col_rows {
        let table_name: String = r.get("table_name");
        if let Some(table) = tables.get_mut(&table_name) {
            let attidentity: String = r.get("attidentity");
            let attgenerated: String = r.get("attgenerated");
            let formatted_type: String = r.get("formatted_type");
            let is_identity = attidentity == "a" || attidentity == "d";
            let is_generated = attgenerated == "s";
            let col_default: Option<String> = r.get("column_default");
            table.columns.push(PgColumnSnapshot {
                name: r.get("col_name"),
                ordinal_position: r.get("ordinal_position"),
                data_type: formatted_type.clone(),
                formatted_type,
                is_nullable: r.get("is_nullable"),
                column_default: if is_generated {
                    None
                } else {
                    col_default.clone()
                },
                is_identity,
                identity_generation: match attidentity.as_str() {
                    "a" => Some("ALWAYS".to_string()),
                    "d" => Some("BY DEFAULT".to_string()),
                    _ => None,
                },
                is_generated,
                generation_expression: if is_generated { col_default } else { None },
                comment: r.get("comment"),
            });
        }
    }

    for r in con_rows {
        let table_name: String = r.get("table_name");
        if let Some(table) = tables.get_mut(&table_name) {
            table.constraints.push(PgConstraintSnapshot {
                name: r.get("name"),
                constraint_type: r.get("contype"),
                definition: r.get("definition"),
                columns: r.get("columns"),
                referenced_schema: r.get("referenced_schema"),
                referenced_table: r.get("referenced_table"),
            });
        }
    }

    for r in idx_rows {
        let table_name: String = r.get("table_name");
        if let Some(table) = tables.get_mut(&table_name) {
            table.indexes.push(PgIndexSnapshot {
                name: r.get("index_name"),
                table_name,
                is_unique: r.get("is_unique"),
                method: r.get("method"),
                definition: r.get("definition"),
            });
        }
    }

    Ok(tables)
}

async fn fetch_views(
    pool: &PgPool,
    schema: &str,
) -> Result<BTreeMap<String, PgViewSnapshot>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT c.relname AS name,
               (c.relkind = 'm') AS is_materialized,
               pg_get_viewdef(c.oid, true) AS definition,
               obj_description(c.oid, 'pg_class') AS comment
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relkind IN ('v', 'm')
        ORDER BY c.relname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to introspect views in '{schema}': {e}")))?;

    let mut map = BTreeMap::new();
    for r in rows {
        let name: String = r.get("name");
        map.insert(
            name.clone(),
            PgViewSnapshot {
                name,
                is_materialized: r.get("is_materialized"),
                definition: r
                    .get::<Option<String>, _>("definition")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                comment: r.get("comment"),
            },
        );
    }
    Ok(map)
}

async fn fetch_routines(
    pool: &PgPool,
    schema: &str,
) -> Result<BTreeMap<String, PgRoutineSnapshot>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT p.proname AS name,
               pg_get_function_identity_arguments(p.oid) AS identity_args,
               CASE p.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END AS kind,
               pg_get_functiondef(p.oid) AS definition
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = $1
          AND p.prokind IN ('f', 'p')
          AND NOT EXISTS (
            SELECT 1 FROM pg_depend d
            WHERE d.objid = p.oid AND d.deptype = 'e'
          )
        ORDER BY p.proname, identity_args
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| {
        AppError::Validation(format!("Failed to introspect routines in '{schema}': {e}"))
    })?;

    let mut map = BTreeMap::new();
    for r in rows {
        let name: String = r.get("name");
        let identity_args: String = r.get("identity_args");
        let key = format!("{name}({identity_args})");
        map.insert(
            key,
            PgRoutineSnapshot {
                name,
                identity_args,
                kind: r.get("kind"),
                definition: r
                    .get::<Option<String>, _>("definition")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
            },
        );
    }
    Ok(map)
}

async fn fetch_triggers(
    pool: &PgPool,
    schema: &str,
) -> Result<BTreeMap<String, PgTriggerSnapshot>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT tg.tgname AS name,
               c.relname AS table_name,
               pg_get_triggerdef(tg.oid, true) AS definition
        FROM pg_trigger tg
        JOIN pg_class c ON c.oid = tg.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND NOT tg.tgisinternal
        ORDER BY c.relname, tg.tgname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| {
        AppError::Validation(format!("Failed to introspect triggers in '{schema}': {e}"))
    })?;

    let mut map = BTreeMap::new();
    for r in rows {
        let name: String = r.get("name");
        let table_name: String = r.get("table_name");
        let key = format!("{table_name}.{name}");
        map.insert(
            key,
            PgTriggerSnapshot {
                name,
                table_name,
                definition: r.get("definition"),
            },
        );
    }
    Ok(map)
}

async fn fetch_sequences(
    pool: &PgPool,
    schema: &str,
) -> Result<BTreeMap<String, PgSequenceSnapshot>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT sequencename AS name,
               data_type::text AS data_type,
               start_value::bigint AS start_value,
               increment_by::bigint AS increment_by,
               min_value::bigint AS min_value,
               max_value::bigint AS max_value,
               cache_size::bigint AS cache_size,
               cycle
        FROM pg_sequences
        WHERE schemaname = $1
        ORDER BY sequencename
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| {
        AppError::Validation(format!("Failed to introspect sequences in '{schema}': {e}"))
    })?;

    let mut map = BTreeMap::new();
    for r in rows {
        let name: String = r.get("name");
        map.insert(
            name.clone(),
            PgSequenceSnapshot {
                name,
                data_type: r.get("data_type"),
                start_value: r.get("start_value"),
                increment_by: r.get("increment_by"),
                min_value: r.get("min_value"),
                max_value: r.get("max_value"),
                cache_size: r.get("cache_size"),
                cycle: r.get("cycle"),
            },
        );
    }
    Ok(map)
}

async fn fetch_types(
    pool: &PgPool,
    schema: &str,
) -> Result<BTreeMap<String, PgTypeSnapshot>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT t.typname AS name,
               t.typtype::text AS typtype,
               CASE WHEN t.typtype = 'e' THEN
                 COALESCE(
                   (SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
                    FROM pg_enum e WHERE e.enumtypid = t.oid),
                   ARRAY[]::text[]
                 )
               ELSE ARRAY[]::text[] END AS enum_labels,
               CASE WHEN t.typtype = 'd' THEN format_type(t.typbasetype, t.typtypmod) ELSE NULL END AS domain_base_type,
               t.typdefault AS domain_default,
               t.typnotnull AS domain_not_null,
               CASE WHEN t.typtype = 'c' THEN
                 COALESCE(
                   (SELECT array_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) ORDER BY a.attnum)
                    FROM pg_attribute a
                    WHERE a.attrelid = t.typrelid AND a.attnum > 0 AND NOT a.attisdropped),
                   ARRAY[]::text[]
                 )
               ELSE ARRAY[]::text[] END AS composite_attributes
        FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        LEFT JOIN pg_class c ON c.oid = t.typrelid
        WHERE n.nspname = $1
          AND t.typtype IN ('e', 'd', 'c')
          AND (t.typtype <> 'c' OR c.relkind = 'c')
          AND NOT EXISTS (
            SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e'
          )
        ORDER BY t.typname
        "#,
    )
    .bind(schema)
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to introspect types in '{schema}': {e}")))?;

    let mut map = BTreeMap::new();
    for r in rows {
        let name: String = r.get("name");
        let typtype: String = r.get("typtype");
        let kind = match typtype.as_str() {
            "e" => "enum",
            "d" => "domain",
            _ => "composite",
        }
        .to_string();
        map.insert(
            name.clone(),
            PgTypeSnapshot {
                name,
                kind,
                enum_labels: r.get("enum_labels"),
                domain_base_type: r.get("domain_base_type"),
                domain_default: r.get("domain_default"),
                domain_not_null: r.get("domain_not_null"),
                composite_attributes: r.get("composite_attributes"),
            },
        );
    }
    Ok(map)
}

async fn fetch_extensions(
    pool: &PgPool,
) -> Result<BTreeMap<String, PgExtensionSnapshot>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT e.extname AS name,
               e.extversion AS version,
               n.nspname AS schema
        FROM pg_extension e
        JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname <> 'plpgsql'
        ORDER BY e.extname
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to introspect extensions: {e}")))?;

    let mut map = BTreeMap::new();
    for r in rows {
        let name: String = r.get("name");
        map.insert(
            name.clone(),
            PgExtensionSnapshot {
                name,
                version: r.get("version"),
                schema: r.get("schema"),
            },
        );
    }
    Ok(map)
}
