use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};

use crate::compare::introspect::{
    PgColumnSnapshot, PgConstraintSnapshot, PgSequenceSnapshot, PgTableSnapshot, PgTypeSnapshot,
    SchemaSnapshot,
};
use crate::compare::{qualify_name, quote_ident};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffStatus {
    New,
    Modified,
    MissingInSource,
    MissingInTarget,
    Identical,
    Conflict,
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RiskLevel {
    Safe,
    Caution,
    Destructive,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnDiffDetail {
    pub column_name: String,
    pub status: DiffStatus,
    pub source_summary: Option<String>,
    pub target_summary: Option<String>,
    pub changes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaDiffItem {
    pub id: String,
    pub object_type: String,
    pub object_name: String,
    pub parent_name: Option<String>,
    pub status: DiffStatus,
    pub risk_level: RiskLevel,
    pub is_destructive: bool,
    pub selected_by_default: bool,
    pub cannot_run_in_tx: bool,
    pub reversible: bool,
    pub source_sql: String,
    pub target_sql: String,
    pub migration_sql: Vec<String>,
    pub rollback_sql: Vec<String>,
    pub rollback_note: Option<String>,
    pub warnings: Vec<String>,
    pub expand_contract_hint: Option<String>,
    pub depends_on: Vec<String>,
    pub column_diffs: Vec<ColumnDiffDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaComparisonSummary {
    pub total_items: usize,
    pub new_count: usize,
    pub modified_count: usize,
    pub missing_in_source_count: usize,
    pub identical_count: usize,
    pub conflict_count: usize,
    pub unsupported_count: usize,
    pub destructive_count: usize,
    pub circular_dependencies: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaComparisonResult {
    pub source_schema: String,
    pub target_schema: String,
    pub source_fingerprint: String,
    pub target_fingerprint: String,
    pub compared_at: String,
    pub items: Vec<SchemaDiffItem>,
    pub summary: SchemaComparisonSummary,
}

pub fn compare_schemas(source: &SchemaSnapshot, target: &SchemaSnapshot) -> SchemaComparisonResult {
    let mut items = Vec::new();
    let src_schema = &source.schema_name;
    let tgt_schema = &target.schema_name;

    if !target.schema_exists {
        items.push(SchemaDiffItem {
            id: format!("schema:{tgt_schema}"),
            object_type: "schema".to_string(),
            object_name: tgt_schema.clone(),
            parent_name: None,
            status: DiffStatus::New,
            risk_level: RiskLevel::Safe,
            is_destructive: false,
            selected_by_default: true,
            cannot_run_in_tx: false,
            reversible: true,
            source_sql: format!("CREATE SCHEMA IF NOT EXISTS {};", quote_ident(src_schema)),
            target_sql: "-- Missing in target".to_string(),
            migration_sql: vec![format!(
                "CREATE SCHEMA IF NOT EXISTS {};",
                quote_ident(tgt_schema)
            )],
            rollback_sql: vec![format!(
                "DROP SCHEMA IF EXISTS {};",
                quote_ident(tgt_schema)
            )],
            rollback_note: Some("Drops the newly created schema if empty.".to_string()),
            warnings: Vec::new(),
            expand_contract_hint: None,
            depends_on: Vec::new(),
            column_diffs: Vec::new(),
        });
    }

    // 1. Extensions
    for (name, ext) in &source.extensions {
        if !target.extensions.contains_key(name) {
            let sql = format!(
                "CREATE EXTENSION IF NOT EXISTS {} WITH SCHEMA {};",
                quote_ident(name),
                quote_ident(tgt_schema)
            );
            items.push(SchemaDiffItem {
                id: format!("extension:{name}"),
                object_type: "extension".to_string(),
                object_name: name.clone(),
                parent_name: None,
                status: DiffStatus::New,
                risk_level: RiskLevel::Safe,
                is_destructive: false,
                selected_by_default: true,
                cannot_run_in_tx: false,
                reversible: true,
                source_sql: format!(
                    "CREATE EXTENSION {} VERSION '{}';",
                    quote_ident(name),
                    ext.version
                ),
                target_sql: "-- Missing in target".to_string(),
                migration_sql: vec![sql],
                rollback_sql: vec![format!("DROP EXTENSION IF EXISTS {};", quote_ident(name))],
                rollback_note: None,
                warnings: Vec::new(),
                expand_contract_hint: None,
                depends_on: Vec::new(),
                column_diffs: Vec::new(),
            });
        }
    }

    // 2. Types (Enums, Domains, Composites)
    compare_types(source, target, &mut items);

    // 3. Sequences
    compare_sequences(source, target, &mut items);

    // 4. Tables (with dependency-aware FK ordering)
    compare_tables(source, target, &mut items);

    // 5. Views & Materialized Views
    compare_views(source, target, &mut items);

    // 6. Functions & Procedures
    compare_routines(source, target, &mut items);

    // 7. Triggers
    compare_triggers(source, target, &mut items);

    // Dependency-aware sort + circular dependency detection
    let circular_dependencies = sort_items_by_dependencies(&mut items);

    let summary = build_summary(&items, circular_dependencies);
    SchemaComparisonResult {
        source_schema: src_schema.clone(),
        target_schema: tgt_schema.clone(),
        source_fingerprint: source.fingerprint.clone(),
        target_fingerprint: target.fingerprint.clone(),
        compared_at: chrono::Utc::now().to_rfc3339(),
        items,
        summary,
    }
}

fn compare_types(
    source: &SchemaSnapshot,
    target: &SchemaSnapshot,
    items: &mut Vec<SchemaDiffItem>,
) {
    let tgt_schema = &target.schema_name;
    let all_keys: BTreeSet<&String> = source.types.keys().chain(target.types.keys()).collect();
    for name in all_keys {
        match (source.types.get(name), target.types.get(name)) {
            (Some(src), None) => {
                let ddl = render_create_type(tgt_schema, src);
                items.push(SchemaDiffItem {
                    id: format!("type:{name}"),
                    object_type: "type".to_string(),
                    object_name: name.clone(),
                    parent_name: None,
                    status: DiffStatus::New,
                    risk_level: RiskLevel::Safe,
                    is_destructive: false,
                    selected_by_default: true,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: render_create_type(&source.schema_name, src),
                    target_sql: "-- Missing in target".to_string(),
                    migration_sql: vec![ddl],
                    rollback_sql: vec![format!(
                        "DROP TYPE IF EXISTS {};",
                        qualify_name(tgt_schema, name)
                    )],
                    rollback_note: None,
                    warnings: Vec::new(),
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (None, Some(tgt)) => {
                items.push(SchemaDiffItem {
                    id: format!("type:{name}"),
                    object_type: "type".to_string(),
                    object_name: name.clone(),
                    parent_name: None,
                    status: DiffStatus::MissingInSource,
                    risk_level: RiskLevel::Destructive,
                    is_destructive: true,
                    selected_by_default: false,
                    cannot_run_in_tx: false,
                    reversible: false,
                    source_sql: "-- Missing in source".to_string(),
                    target_sql: render_create_type(tgt_schema, tgt),
                    migration_sql: vec![format!(
                        "DROP {} IF EXISTS {} RESTRICT;",
                        if tgt.kind == "domain" {
                            "DOMAIN"
                        } else {
                            "TYPE"
                        },
                        qualify_name(tgt_schema, name)
                    )],
                    rollback_sql: vec![render_create_type(tgt_schema, tgt)],
                    rollback_note: Some(
                        "Dropping a type may fail if target columns still reference it."
                            .to_string(),
                    ),
                    warnings: vec!["Destructive operation: drops target type.".to_string()],
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (Some(src), Some(tgt)) => {
                let src_sql = render_create_type(&source.schema_name, src);
                let tgt_sql = render_create_type(tgt_schema, tgt);
                if src == tgt {
                    items.push(identical_item("type", name, src_sql, tgt_sql));
                } else if src.kind == "enum" && tgt.kind == "enum" {
                    let missing_labels: Vec<&String> = src
                        .enum_labels
                        .iter()
                        .filter(|l| !tgt.enum_labels.contains(l))
                        .collect();
                    let removed_labels: Vec<&String> = tgt
                        .enum_labels
                        .iter()
                        .filter(|l| !src.enum_labels.contains(l))
                        .collect();
                    let mut stmts = Vec::new();
                    let mut warnings = Vec::new();
                    for label in &missing_labels {
                        stmts.push(format!(
                            "ALTER TYPE {} ADD VALUE IF NOT EXISTS '{}';",
                            qualify_name(tgt_schema, name),
                            label.replace('\'', "''")
                        ));
                    }
                    let status = if !removed_labels.is_empty() {
                        warnings.push(format!(
                            "PostgreSQL does not support removing enum values directly ({}).",
                            removed_labels
                                .iter()
                                .map(|s| s.as_str())
                                .collect::<Vec<_>>()
                                .join(", ")
                        ));
                        DiffStatus::Conflict
                    } else {
                        DiffStatus::Modified
                    };
                    items.push(SchemaDiffItem {
                        id: format!("type:{name}"),
                        object_type: "type".to_string(),
                        object_name: name.clone(),
                        parent_name: None,
                        status,
                        risk_level: if removed_labels.is_empty() { RiskLevel::Caution } else { RiskLevel::Destructive },
                        is_destructive: !removed_labels.is_empty(),
                        selected_by_default: removed_labels.is_empty(),
                        cannot_run_in_tx: !missing_labels.is_empty(),
                        reversible: false,
                        source_sql: src_sql,
                        target_sql: tgt_sql,
                        migration_sql: stmts,
                        rollback_sql: Vec::new(),
                        rollback_note: Some("PostgreSQL enum value additions cannot be automatically removed.".to_string()),
                        warnings,
                        expand_contract_hint: if !removed_labels.is_empty() {
                            Some("Create a new enum type, migrate columns via USING cast, then drop the old enum.".to_string())
                        } else {
                            None
                        },
                        depends_on: Vec::new(),
                        column_diffs: Vec::new(),
                    });
                } else {
                    items.push(SchemaDiffItem {
                        id: format!("type:{name}"),
                        object_type: "type".to_string(),
                        object_name: name.clone(),
                        parent_name: None,
                        status: DiffStatus::Conflict,
                        risk_level: RiskLevel::Caution,
                        is_destructive: false,
                        selected_by_default: false,
                        cannot_run_in_tx: false,
                        reversible: false,
                        source_sql: src_sql,
                        target_sql: tgt_sql,
                        migration_sql: Vec::new(),
                        rollback_sql: Vec::new(),
                        rollback_note: Some(
                            "Complex type/domain alteration requires manual review.".to_string(),
                        ),
                        warnings: vec![
                            "Type structure differs; automatic ALTER TYPE is unsupported."
                                .to_string(),
                        ],
                        expand_contract_hint: None,
                        depends_on: Vec::new(),
                        column_diffs: Vec::new(),
                    });
                }
            }
            (None, None) => {}
        }
    }
}

fn render_create_type(schema: &str, t: &PgTypeSnapshot) -> String {
    let qname = qualify_name(schema, &t.name);
    match t.kind.as_str() {
        "enum" => {
            let labels = t
                .enum_labels
                .iter()
                .map(|l| format!("'{}'", l.replace('\'', "''")))
                .collect::<Vec<_>>()
                .join(", ");
            format!("CREATE TYPE {qname} AS ENUM ({labels});")
        }
        "domain" => {
            let base = t.domain_base_type.as_deref().unwrap_or("text");
            let mut sql = format!("CREATE DOMAIN {qname} AS {base}");
            if let Some(def) = &t.domain_default {
                sql.push_str(&format!(" DEFAULT {def}"));
            }
            if t.domain_not_null {
                sql.push_str(" NOT NULL");
            }
            sql.push(';');
            sql
        }
        _ => format!(
            "CREATE TYPE {qname} AS ({});",
            t.composite_attributes.join(", ")
        ),
    }
}

fn compare_sequences(
    source: &SchemaSnapshot,
    target: &SchemaSnapshot,
    items: &mut Vec<SchemaDiffItem>,
) {
    let tgt_schema = &target.schema_name;
    let all_keys: BTreeSet<&String> = source
        .sequences
        .keys()
        .chain(target.sequences.keys())
        .collect();
    for name in all_keys {
        match (source.sequences.get(name), target.sequences.get(name)) {
            (Some(src), None) => {
                let sql = render_create_sequence(tgt_schema, src);
                items.push(SchemaDiffItem {
                    id: format!("sequence:{name}"),
                    object_type: "sequence".to_string(),
                    object_name: name.clone(),
                    parent_name: None,
                    status: DiffStatus::New,
                    risk_level: RiskLevel::Safe,
                    is_destructive: false,
                    selected_by_default: true,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: render_create_sequence(&source.schema_name, src),
                    target_sql: "-- Missing in target".to_string(),
                    migration_sql: vec![sql],
                    rollback_sql: vec![format!(
                        "DROP SEQUENCE IF EXISTS {};",
                        qualify_name(tgt_schema, name)
                    )],
                    rollback_note: None,
                    warnings: Vec::new(),
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (None, Some(tgt)) => {
                items.push(SchemaDiffItem {
                    id: format!("sequence:{name}"),
                    object_type: "sequence".to_string(),
                    object_name: name.clone(),
                    parent_name: None,
                    status: DiffStatus::MissingInSource,
                    risk_level: RiskLevel::Destructive,
                    is_destructive: true,
                    selected_by_default: false,
                    cannot_run_in_tx: false,
                    reversible: false,
                    source_sql: "-- Missing in source".to_string(),
                    target_sql: render_create_sequence(tgt_schema, tgt),
                    migration_sql: vec![format!(
                        "DROP SEQUENCE IF EXISTS {};",
                        qualify_name(tgt_schema, name)
                    )],
                    rollback_sql: vec![render_create_sequence(tgt_schema, tgt)],
                    rollback_note: Some("Sequence current value is lost when dropped.".to_string()),
                    warnings: vec!["Destructive operation: drops target sequence.".to_string()],
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (Some(src), Some(tgt)) => {
                let src_sql = render_create_sequence(&source.schema_name, src);
                let tgt_sql = render_create_sequence(tgt_schema, tgt);
                if src == tgt {
                    items.push(identical_item("sequence", name, src_sql, tgt_sql));
                } else {
                    let alter = format!(
                        "ALTER SEQUENCE {} INCREMENT BY {} MINVALUE {} MAXVALUE {} CACHE {} {};",
                        qualify_name(tgt_schema, name),
                        src.increment_by,
                        src.min_value,
                        src.max_value,
                        src.cache_size,
                        if src.cycle { "CYCLE" } else { "NO CYCLE" }
                    );
                    items.push(SchemaDiffItem {
                        id: format!("sequence:{name}"),
                        object_type: "sequence".to_string(),
                        object_name: name.clone(),
                        parent_name: None,
                        status: DiffStatus::Modified,
                        risk_level: RiskLevel::Safe,
                        is_destructive: false,
                        selected_by_default: true,
                        cannot_run_in_tx: false,
                        reversible: true,
                        source_sql: src_sql,
                        target_sql: tgt_sql,
                        migration_sql: vec![alter],
                        rollback_sql: Vec::new(),
                        rollback_note: None,
                        warnings: Vec::new(),
                        expand_contract_hint: None,
                        depends_on: Vec::new(),
                        column_diffs: Vec::new(),
                    });
                }
            }
            (None, None) => {}
        }
    }
}

fn render_create_sequence(schema: &str, s: &PgSequenceSnapshot) -> String {
    format!(
        "CREATE SEQUENCE IF NOT EXISTS {} AS {} INCREMENT BY {} MINVALUE {} MAXVALUE {} START WITH {} CACHE {} {};",
        qualify_name(schema, &s.name),
        s.data_type,
        s.increment_by,
        s.min_value,
        s.max_value,
        s.start_value,
        s.cache_size,
        if s.cycle { "CYCLE" } else { "NO CYCLE" }
    )
}

fn compare_tables(
    source: &SchemaSnapshot,
    target: &SchemaSnapshot,
    items: &mut Vec<SchemaDiffItem>,
) {
    let src_schema = &source.schema_name;
    let tgt_schema = &target.schema_name;
    let all_tables: BTreeSet<&String> = source.tables.keys().chain(target.tables.keys()).collect();

    for table_name in all_tables {
        match (source.tables.get(table_name), target.tables.get(table_name)) {
            (Some(src_tbl), None) => {
                let mut stmts = vec![render_create_table(tgt_schema, src_tbl, src_schema)];
                for idx in &src_tbl.indexes {
                    stmts.push(rewrite_schema_in_def(
                        &idx.definition,
                        src_schema,
                        tgt_schema,
                    ));
                }
                let mut deps = Vec::new();
                for con in &src_tbl.constraints {
                    if con.constraint_type == "f" {
                        if let Some(ref_tbl) = &con.referenced_table {
                            if ref_tbl != table_name {
                                deps.push(format!("table:{ref_tbl}"));
                            }
                        }
                    }
                }
                items.push(SchemaDiffItem {
                    id: format!("table:{table_name}"),
                    object_type: "table".to_string(),
                    object_name: table_name.clone(),
                    parent_name: None,
                    status: DiffStatus::New,
                    risk_level: RiskLevel::Safe,
                    is_destructive: false,
                    selected_by_default: true,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: render_create_table(src_schema, src_tbl, src_schema),
                    target_sql: "-- Missing in target".to_string(),
                    migration_sql: stmts,
                    rollback_sql: vec![format!(
                        "DROP TABLE IF EXISTS {};",
                        qualify_name(tgt_schema, table_name)
                    )],
                    rollback_note: Some("Drops newly created table.".to_string()),
                    warnings: Vec::new(),
                    expand_contract_hint: None,
                    depends_on: deps,
                    column_diffs: src_tbl
                        .columns
                        .iter()
                        .map(|c| ColumnDiffDetail {
                            column_name: c.name.clone(),
                            status: DiffStatus::New,
                            source_summary: Some(format_col_summary(c)),
                            target_summary: None,
                            changes: vec!["Column added with new table".to_string()],
                        })
                        .collect(),
                });
            }
            (None, Some(tgt_tbl)) => {
                let mut warnings =
                    vec!["Destructive operation: drops target table and all its rows.".to_string()];
                if tgt_tbl.estimated_rows > 0 {
                    warnings.push(format!(
                        "Target table currently has ~{} estimated rows.",
                        tgt_tbl.estimated_rows
                    ));
                }
                items.push(SchemaDiffItem {
                    id: format!("table:{table_name}"),
                    object_type: "table".to_string(),
                    object_name: table_name.clone(),
                    parent_name: None,
                    status: DiffStatus::MissingInSource,
                    risk_level: RiskLevel::Destructive,
                    is_destructive: true,
                    selected_by_default: false,
                    cannot_run_in_tx: false,
                    reversible: false,
                    source_sql: "-- Missing in source".to_string(),
                    target_sql: render_create_table(tgt_schema, tgt_tbl, tgt_schema),
                    migration_sql: vec![format!(
                        "DROP TABLE IF EXISTS {};",
                        qualify_name(tgt_schema, table_name)
                    )],
                    rollback_sql: Vec::new(),
                    rollback_note: Some(
                        "Cannot automatically restore dropped table data without a backup."
                            .to_string(),
                    ),
                    warnings,
                    expand_contract_hint: Some(
                        "Rename the table or archive it via pg_dump before dropping in production."
                            .to_string(),
                    ),
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (Some(src_tbl), Some(tgt_tbl)) => {
                compare_existing_table(src_tbl, tgt_tbl, src_schema, tgt_schema, items);
            }
            (None, None) => {}
        }
    }
}

fn compare_existing_table(
    src_tbl: &PgTableSnapshot,
    tgt_tbl: &PgTableSnapshot,
    src_schema: &str,
    tgt_schema: &str,
    items: &mut Vec<SchemaDiffItem>,
) {
    let table_name = &src_tbl.name;
    let qtable = qualify_name(tgt_schema, table_name);
    let src_cols: BTreeMap<&String, &PgColumnSnapshot> =
        src_tbl.columns.iter().map(|c| (&c.name, c)).collect();
    let tgt_cols: BTreeMap<&String, &PgColumnSnapshot> =
        tgt_tbl.columns.iter().map(|c| (&c.name, c)).collect();

    let mut column_diffs = Vec::new();
    let mut safe_stmts = Vec::new();
    let mut destructive_stmts = Vec::new();
    let mut rollback_stmts = Vec::new();
    let mut warnings = Vec::new();
    let mut hints = Vec::new();
    let mut has_destructive = false;
    let mut has_caution = false;

    for col in &src_tbl.columns {
        if let Some(tgt_col) = tgt_cols.get(&col.name) {
            let mut changes = Vec::new();
            if col.formatted_type != tgt_col.formatted_type {
                changes.push(format!(
                    "Type: {} -> {}",
                    tgt_col.formatted_type, col.formatted_type
                ));
                has_caution = true;
                warnings.push(format!(
                    "Column '{}' type change ({} -> {}) may rewrite table or lose precision.",
                    col.name, tgt_col.formatted_type, col.formatted_type
                ));
                hints.push(format!(
                    "For large tables, add a shadow column for '{}', backfill in batches, and swap.",
                    col.name
                ));
                safe_stmts.push(format!(
                    "ALTER TABLE {qtable} ALTER COLUMN {} TYPE {} USING {}::{};",
                    quote_ident(&col.name),
                    col.formatted_type,
                    quote_ident(&col.name),
                    col.formatted_type
                ));
            }
            if col.is_nullable != tgt_col.is_nullable {
                if !col.is_nullable {
                    changes.push("Nullable: NULL -> NOT NULL".to_string());
                    has_caution = true;
                    warnings.push(format!(
                        "Setting NOT NULL on '{}' will fail if target table contains NULL rows.",
                        col.name
                    ));
                    safe_stmts.push(format!(
                        "ALTER TABLE {qtable} ALTER COLUMN {} SET NOT NULL;",
                        quote_ident(&col.name)
                    ));
                    rollback_stmts.push(format!(
                        "ALTER TABLE {qtable} ALTER COLUMN {} DROP NOT NULL;",
                        quote_ident(&col.name)
                    ));
                } else {
                    changes.push("Nullable: NOT NULL -> NULL".to_string());
                    safe_stmts.push(format!(
                        "ALTER TABLE {qtable} ALTER COLUMN {} DROP NOT NULL;",
                        quote_ident(&col.name)
                    ));
                    rollback_stmts.push(format!(
                        "ALTER TABLE {qtable} ALTER COLUMN {} SET NOT NULL;",
                        quote_ident(&col.name)
                    ));
                }
            }
            if col.column_default != tgt_col.column_default {
                changes.push(format!(
                    "Default: {} -> {}",
                    tgt_col.column_default.as_deref().unwrap_or("none"),
                    col.column_default.as_deref().unwrap_or("none")
                ));
                if let Some(def) = &col.column_default {
                    safe_stmts.push(format!(
                        "ALTER TABLE {qtable} ALTER COLUMN {} SET DEFAULT {};",
                        quote_ident(&col.name),
                        rewrite_schema_in_def(def, src_schema, tgt_schema)
                    ));
                } else {
                    safe_stmts.push(format!(
                        "ALTER TABLE {qtable} ALTER COLUMN {} DROP DEFAULT;",
                        quote_ident(&col.name)
                    ));
                }
            }
            if !changes.is_empty() {
                column_diffs.push(ColumnDiffDetail {
                    column_name: col.name.clone(),
                    status: DiffStatus::Modified,
                    source_summary: Some(format_col_summary(col)),
                    target_summary: Some(format_col_summary(tgt_col)),
                    changes,
                });
            }
        } else {
            // New column
            let mut col_def = format!("{} {}", quote_ident(&col.name), col.formatted_type);
            if let Some(def) = &col.column_default {
                col_def.push_str(&format!(
                    " DEFAULT {}",
                    rewrite_schema_in_def(def, src_schema, tgt_schema)
                ));
            }
            if !col.is_nullable {
                if col.column_default.is_none() {
                    has_caution = true;
                    warnings.push(format!(
                        "Adding NOT NULL column '{}' without a DEFAULT fails if '{}' has existing rows.",
                        col.name, table_name
                    ));
                    hints.push(format!(
                        "Add '{}' as NULLABLE first, backfill values, then apply NOT NULL.",
                        col.name
                    ));
                }
                col_def.push_str(" NOT NULL");
            }
            safe_stmts.push(format!(
                "ALTER TABLE {qtable} ADD COLUMN IF NOT EXISTS {col_def};"
            ));
            rollback_stmts.push(format!(
                "ALTER TABLE {qtable} DROP COLUMN IF EXISTS {};",
                quote_ident(&col.name)
            ));
            column_diffs.push(ColumnDiffDetail {
                column_name: col.name.clone(),
                status: DiffStatus::New,
                source_summary: Some(format_col_summary(col)),
                target_summary: None,
                changes: vec!["New column".to_string()],
            });
        }
    }

    for tgt_col in &tgt_tbl.columns {
        if !src_cols.contains_key(&tgt_col.name) {
            has_destructive = true;
            warnings.push(format!(
                "Column '{}' exists only in target and will be dropped if selected.",
                tgt_col.name
            ));
            destructive_stmts.push(format!(
                "ALTER TABLE {qtable} DROP COLUMN IF EXISTS {};",
                quote_ident(&tgt_col.name)
            ));
            column_diffs.push(ColumnDiffDetail {
                column_name: tgt_col.name.clone(),
                status: DiffStatus::MissingInSource,
                source_summary: None,
                target_summary: Some(format_col_summary(tgt_col)),
                changes: vec!["Column exists only in target".to_string()],
            });
        }
    }

    // Compare constraints (PK, FK, Unique, Check, Exclusion)
    let src_cons: BTreeMap<&String, &PgConstraintSnapshot> =
        src_tbl.constraints.iter().map(|c| (&c.name, c)).collect();
    let tgt_cons: BTreeMap<&String, &PgConstraintSnapshot> =
        tgt_tbl.constraints.iter().map(|c| (&c.name, c)).collect();
    let mut deps = Vec::new();

    for con in &src_tbl.constraints {
        if con.constraint_type == "f" {
            if let Some(ref_tbl) = &con.referenced_table {
                if ref_tbl != table_name {
                    deps.push(format!("table:{ref_tbl}"));
                }
            }
        }
        match tgt_cons.get(&con.name) {
            None => {
                let def = rewrite_schema_in_def(&con.definition, src_schema, tgt_schema);
                safe_stmts.push(format!(
                    "ALTER TABLE {qtable} ADD CONSTRAINT {} {def};",
                    quote_ident(&con.name)
                ));
                rollback_stmts.push(format!(
                    "ALTER TABLE {qtable} DROP CONSTRAINT IF EXISTS {};",
                    quote_ident(&con.name)
                ));
                if con.constraint_type == "f" {
                    has_caution = true;
                    warnings.push(format!(
                        "Adding foreign key '{}' will fail if existing rows violate referential integrity.",
                        con.name
                    ));
                }
            }
            Some(tgt_con) => {
                let norm_src = rewrite_schema_in_def(&con.definition, src_schema, tgt_schema);
                if norm_src != tgt_con.definition {
                    has_caution = true;
                    safe_stmts.push(format!(
                        "ALTER TABLE {qtable} DROP CONSTRAINT IF EXISTS {};",
                        quote_ident(&con.name)
                    ));
                    safe_stmts.push(format!(
                        "ALTER TABLE {qtable} ADD CONSTRAINT {} {norm_src};",
                        quote_ident(&con.name)
                    ));
                }
            }
        }
    }

    for tgt_con in &tgt_tbl.constraints {
        if !src_cons.contains_key(&tgt_con.name) {
            has_destructive = true;
            destructive_stmts.push(format!(
                "ALTER TABLE {qtable} DROP CONSTRAINT IF EXISTS {};",
                quote_ident(&tgt_con.name)
            ));
            warnings.push(format!(
                "Constraint '{}' exists only in target and would be dropped.",
                tgt_con.name
            ));
        }
    }

    // Compare Indexes
    let src_idxs: HashMap<&String, &str> = src_tbl
        .indexes
        .iter()
        .map(|i| (&i.name, i.definition.as_str()))
        .collect();
    let tgt_idxs: HashMap<&String, &str> = tgt_tbl
        .indexes
        .iter()
        .map(|i| (&i.name, i.definition.as_str()))
        .collect();

    for idx in &src_tbl.indexes {
        let rewritten = rewrite_schema_in_def(&idx.definition, src_schema, tgt_schema);
        match tgt_idxs.get(&idx.name) {
            None => {
                if idx.is_unique {
                    has_caution = true;
                    warnings.push(format!(
                        "Unique index '{}' creation fails if duplicate values exist in target.",
                        idx.name
                    ));
                }
                safe_stmts.push(format!("{rewritten};"));
                rollback_stmts.push(format!(
                    "DROP INDEX IF EXISTS {};",
                    qualify_name(tgt_schema, &idx.name)
                ));
            }
            Some(tgt_def) => {
                if rewritten != *tgt_def {
                    has_caution = true;
                    safe_stmts.push(format!(
                        "DROP INDEX IF EXISTS {};",
                        qualify_name(tgt_schema, &idx.name)
                    ));
                    safe_stmts.push(format!("{rewritten};"));
                }
            }
        }
    }
    for idx in &tgt_tbl.indexes {
        if !src_idxs.contains_key(&idx.name) {
            has_destructive = true;
            destructive_stmts.push(format!(
                "DROP INDEX IF EXISTS {};",
                qualify_name(tgt_schema, &idx.name)
            ));
        }
    }

    let mut all_stmts = safe_stmts;
    all_stmts.extend(destructive_stmts);

    let src_sql = render_create_table(src_schema, src_tbl, src_schema);
    let tgt_sql = render_create_table(tgt_schema, tgt_tbl, tgt_schema);

    if all_stmts.is_empty() && column_diffs.is_empty() {
        items.push(identical_item("table", table_name, src_sql, tgt_sql));
        return;
    }

    let risk_level = if has_destructive {
        RiskLevel::Destructive
    } else if has_caution {
        RiskLevel::Caution
    } else {
        RiskLevel::Safe
    };

    items.push(SchemaDiffItem {
        id: format!("table:{table_name}"),
        object_type: "table".to_string(),
        object_name: table_name.clone(),
        parent_name: None,
        status: DiffStatus::Modified,
        risk_level,
        is_destructive: has_destructive,
        selected_by_default: !has_destructive,
        cannot_run_in_tx: false,
        reversible: !has_destructive,
        source_sql: src_sql,
        target_sql: tgt_sql,
        migration_sql: all_stmts,
        rollback_sql: rollback_stmts,
        rollback_note: if has_destructive {
            Some("Dropped columns cannot be restored without a backup.".to_string())
        } else {
            None
        },
        warnings,
        expand_contract_hint: if hints.is_empty() {
            None
        } else {
            Some(hints.join(" "))
        },
        depends_on: deps,
        column_diffs,
    });
}

fn compare_views(
    source: &SchemaSnapshot,
    target: &SchemaSnapshot,
    items: &mut Vec<SchemaDiffItem>,
) {
    let src_schema = &source.schema_name;
    let tgt_schema = &target.schema_name;
    let all_keys: BTreeSet<&String> = source.views.keys().chain(target.views.keys()).collect();

    for name in all_keys {
        match (source.views.get(name), target.views.get(name)) {
            (Some(src), None) => {
                let kind = if src.is_materialized {
                    "MATERIALIZED VIEW"
                } else {
                    "VIEW"
                };
                let def = rewrite_schema_in_def(&src.definition, src_schema, tgt_schema);
                let sql = if src.is_materialized {
                    format!(
                        "CREATE MATERIALIZED VIEW IF NOT EXISTS {} AS\n{};",
                        qualify_name(tgt_schema, name),
                        def.trim_end_matches(';')
                    )
                } else {
                    format!(
                        "CREATE OR REPLACE VIEW {} AS\n{};",
                        qualify_name(tgt_schema, name),
                        def.trim_end_matches(';')
                    )
                };
                items.push(SchemaDiffItem {
                    id: format!("view:{name}"),
                    object_type: if src.is_materialized {
                        "materialized_view"
                    } else {
                        "view"
                    }
                    .to_string(),
                    object_name: name.clone(),
                    parent_name: None,
                    status: DiffStatus::New,
                    risk_level: RiskLevel::Safe,
                    is_destructive: false,
                    selected_by_default: true,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: src.definition.clone(),
                    target_sql: "-- Missing in target".to_string(),
                    migration_sql: vec![sql],
                    rollback_sql: vec![format!(
                        "DROP {kind} IF EXISTS {};",
                        qualify_name(tgt_schema, name)
                    )],
                    rollback_note: None,
                    warnings: Vec::new(),
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (None, Some(tgt)) => {
                let kind = if tgt.is_materialized {
                    "MATERIALIZED VIEW"
                } else {
                    "VIEW"
                };
                items.push(SchemaDiffItem {
                    id: format!("view:{name}"),
                    object_type: if tgt.is_materialized {
                        "materialized_view"
                    } else {
                        "view"
                    }
                    .to_string(),
                    object_name: name.clone(),
                    parent_name: None,
                    status: DiffStatus::MissingInSource,
                    risk_level: RiskLevel::Destructive,
                    is_destructive: true,
                    selected_by_default: false,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: "-- Missing in source".to_string(),
                    target_sql: tgt.definition.clone(),
                    migration_sql: vec![format!(
                        "DROP {kind} IF EXISTS {};",
                        qualify_name(tgt_schema, name)
                    )],
                    rollback_sql: Vec::new(),
                    rollback_note: Some(
                        "View definition can be recreated if no dependents were cascaded."
                            .to_string(),
                    ),
                    warnings: vec![format!("Destructive operation: drops target {kind}.")],
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (Some(src), Some(tgt)) => {
                let norm_src = rewrite_schema_in_def(&src.definition, src_schema, tgt_schema);
                if norm_src == tgt.definition && src.is_materialized == tgt.is_materialized {
                    items.push(identical_item(
                        "view",
                        name,
                        src.definition.clone(),
                        tgt.definition.clone(),
                    ));
                } else {
                    let stmts = if src.is_materialized || tgt.is_materialized {
                        vec![
                            format!(
                                "DROP MATERIALIZED VIEW IF EXISTS {};",
                                qualify_name(tgt_schema, name)
                            ),
                            format!(
                                "CREATE MATERIALIZED VIEW {} AS\n{};",
                                qualify_name(tgt_schema, name),
                                norm_src.trim_end_matches(';')
                            ),
                        ]
                    } else {
                        vec![format!(
                            "CREATE OR REPLACE VIEW {} AS\n{};",
                            qualify_name(tgt_schema, name),
                            norm_src.trim_end_matches(';')
                        )]
                    };
                    items.push(SchemaDiffItem {
                        id: format!("view:{name}"),
                        object_type: if src.is_materialized { "materialized_view" } else { "view" }.to_string(),
                        object_name: name.clone(),
                        parent_name: None,
                        status: DiffStatus::Modified,
                        risk_level: RiskLevel::Caution,
                        is_destructive: src.is_materialized,
                        selected_by_default: !src.is_materialized,
                        cannot_run_in_tx: false,
                        reversible: true,
                        source_sql: src.definition.clone(),
                        target_sql: tgt.definition.clone(),
                        migration_sql: stmts,
                        rollback_sql: Vec::new(),
                        rollback_note: None,
                        warnings: if src.is_materialized {
                            vec!["Materialized view recreation requires REFRESH and drops dependent indexes.".to_string()]
                        } else {
                            Vec::new()
                        },
                        expand_contract_hint: None,
                        depends_on: Vec::new(),
                        column_diffs: Vec::new(),
                    });
                }
            }
            (None, None) => {}
        }
    }
}

fn compare_routines(
    source: &SchemaSnapshot,
    target: &SchemaSnapshot,
    items: &mut Vec<SchemaDiffItem>,
) {
    let src_schema = &source.schema_name;
    let tgt_schema = &target.schema_name;
    let all_keys: BTreeSet<&String> = source
        .routines
        .keys()
        .chain(target.routines.keys())
        .collect();

    for key in all_keys {
        match (source.routines.get(key), target.routines.get(key)) {
            (Some(src), None) => {
                let ddl = rewrite_schema_in_def(&src.definition, src_schema, tgt_schema);
                items.push(SchemaDiffItem {
                    id: format!("routine:{key}"),
                    object_type: src.kind.clone(),
                    object_name: key.clone(),
                    parent_name: None,
                    status: DiffStatus::New,
                    risk_level: RiskLevel::Safe,
                    is_destructive: false,
                    selected_by_default: true,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: src.definition.clone(),
                    target_sql: "-- Missing in target".to_string(),
                    migration_sql: vec![ensure_semicolon(&ddl)],
                    rollback_sql: vec![format!(
                        "DROP {} IF EXISTS {}({});",
                        src.kind.to_uppercase(),
                        qualify_name(tgt_schema, &src.name),
                        src.identity_args
                    )],
                    rollback_note: None,
                    warnings: Vec::new(),
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (None, Some(tgt)) => {
                items.push(SchemaDiffItem {
                    id: format!("routine:{key}"),
                    object_type: tgt.kind.clone(),
                    object_name: key.clone(),
                    parent_name: None,
                    status: DiffStatus::MissingInSource,
                    risk_level: RiskLevel::Destructive,
                    is_destructive: true,
                    selected_by_default: false,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: "-- Missing in source".to_string(),
                    target_sql: tgt.definition.clone(),
                    migration_sql: vec![format!(
                        "DROP {} IF EXISTS {}({});",
                        tgt.kind.to_uppercase(),
                        qualify_name(tgt_schema, &tgt.name),
                        tgt.identity_args
                    )],
                    rollback_sql: vec![ensure_semicolon(&tgt.definition)],
                    rollback_note: None,
                    warnings: vec![format!("Destructive operation: drops target {}.", tgt.kind)],
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (Some(src), Some(tgt)) => {
                let norm_src = rewrite_schema_in_def(&src.definition, src_schema, tgt_schema);
                if norm_src == tgt.definition {
                    items.push(identical_item(
                        &src.kind,
                        key,
                        src.definition.clone(),
                        tgt.definition.clone(),
                    ));
                } else {
                    items.push(SchemaDiffItem {
                        id: format!("routine:{key}"),
                        object_type: src.kind.clone(),
                        object_name: key.clone(),
                        parent_name: None,
                        status: DiffStatus::Modified,
                        risk_level: RiskLevel::Safe,
                        is_destructive: false,
                        selected_by_default: true,
                        cannot_run_in_tx: false,
                        reversible: true,
                        source_sql: src.definition.clone(),
                        target_sql: tgt.definition.clone(),
                        migration_sql: vec![ensure_semicolon(&norm_src)],
                        rollback_sql: vec![ensure_semicolon(&tgt.definition)],
                        rollback_note: None,
                        warnings: Vec::new(),
                        expand_contract_hint: None,
                        depends_on: Vec::new(),
                        column_diffs: Vec::new(),
                    });
                }
            }
            (None, None) => {}
        }
    }
}

fn compare_triggers(
    source: &SchemaSnapshot,
    target: &SchemaSnapshot,
    items: &mut Vec<SchemaDiffItem>,
) {
    let src_schema = &source.schema_name;
    let tgt_schema = &target.schema_name;
    let all_keys: BTreeSet<&String> = source
        .triggers
        .keys()
        .chain(target.triggers.keys())
        .collect();

    for key in all_keys {
        match (source.triggers.get(key), target.triggers.get(key)) {
            (Some(src), None) => {
                let ddl = rewrite_schema_in_def(&src.definition, src_schema, tgt_schema);
                items.push(SchemaDiffItem {
                    id: format!("trigger:{key}"),
                    object_type: "trigger".to_string(),
                    object_name: src.name.clone(),
                    parent_name: Some(src.table_name.clone()),
                    status: DiffStatus::New,
                    risk_level: RiskLevel::Safe,
                    is_destructive: false,
                    selected_by_default: true,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: src.definition.clone(),
                    target_sql: "-- Missing in target".to_string(),
                    migration_sql: vec![ensure_semicolon(&ddl)],
                    rollback_sql: vec![format!(
                        "DROP TRIGGER IF EXISTS {} ON {};",
                        quote_ident(&src.name),
                        qualify_name(tgt_schema, &src.table_name)
                    )],
                    rollback_note: None,
                    warnings: Vec::new(),
                    expand_contract_hint: None,
                    depends_on: vec![format!("table:{}", src.table_name)],
                    column_diffs: Vec::new(),
                });
            }
            (None, Some(tgt)) => {
                items.push(SchemaDiffItem {
                    id: format!("trigger:{key}"),
                    object_type: "trigger".to_string(),
                    object_name: tgt.name.clone(),
                    parent_name: Some(tgt.table_name.clone()),
                    status: DiffStatus::MissingInSource,
                    risk_level: RiskLevel::Destructive,
                    is_destructive: true,
                    selected_by_default: false,
                    cannot_run_in_tx: false,
                    reversible: true,
                    source_sql: "-- Missing in source".to_string(),
                    target_sql: tgt.definition.clone(),
                    migration_sql: vec![format!(
                        "DROP TRIGGER IF EXISTS {} ON {};",
                        quote_ident(&tgt.name),
                        qualify_name(tgt_schema, &tgt.table_name)
                    )],
                    rollback_sql: vec![ensure_semicolon(&tgt.definition)],
                    rollback_note: None,
                    warnings: vec!["Destructive operation: drops target trigger.".to_string()],
                    expand_contract_hint: None,
                    depends_on: Vec::new(),
                    column_diffs: Vec::new(),
                });
            }
            (Some(src), Some(tgt)) => {
                let norm_src = rewrite_schema_in_def(&src.definition, src_schema, tgt_schema);
                if norm_src == tgt.definition {
                    items.push(identical_item(
                        "trigger",
                        &src.name,
                        src.definition.clone(),
                        tgt.definition.clone(),
                    ));
                } else {
                    items.push(SchemaDiffItem {
                        id: format!("trigger:{key}"),
                        object_type: "trigger".to_string(),
                        object_name: src.name.clone(),
                        parent_name: Some(src.table_name.clone()),
                        status: DiffStatus::Modified,
                        risk_level: RiskLevel::Caution,
                        is_destructive: false,
                        selected_by_default: true,
                        cannot_run_in_tx: false,
                        reversible: true,
                        source_sql: src.definition.clone(),
                        target_sql: tgt.definition.clone(),
                        migration_sql: vec![
                            format!(
                                "DROP TRIGGER IF EXISTS {} ON {};",
                                quote_ident(&src.name),
                                qualify_name(tgt_schema, &src.table_name)
                            ),
                            ensure_semicolon(&norm_src),
                        ],
                        rollback_sql: vec![
                            format!(
                                "DROP TRIGGER IF EXISTS {} ON {};",
                                quote_ident(&tgt.name),
                                qualify_name(tgt_schema, &tgt.table_name)
                            ),
                            ensure_semicolon(&tgt.definition),
                        ],
                        rollback_note: None,
                        warnings: Vec::new(),
                        expand_contract_hint: None,
                        depends_on: vec![format!("table:{}", src.table_name)],
                        column_diffs: Vec::new(),
                    });
                }
            }
            (None, None) => {}
        }
    }
}

fn identical_item(
    object_type: &str,
    name: &str,
    src_sql: String,
    tgt_sql: String,
) -> SchemaDiffItem {
    SchemaDiffItem {
        id: format!("{object_type}:{name}"),
        object_type: object_type.to_string(),
        object_name: name.to_string(),
        parent_name: None,
        status: DiffStatus::Identical,
        risk_level: RiskLevel::Safe,
        is_destructive: false,
        selected_by_default: false,
        cannot_run_in_tx: false,
        reversible: true,
        source_sql: src_sql,
        target_sql: tgt_sql,
        migration_sql: Vec::new(),
        rollback_sql: Vec::new(),
        rollback_note: None,
        warnings: Vec::new(),
        expand_contract_hint: None,
        depends_on: Vec::new(),
        column_diffs: Vec::new(),
    }
}

fn render_create_table(schema: &str, tbl: &PgTableSnapshot, src_schema: &str) -> String {
    let mut lines = Vec::new();
    for col in &tbl.columns {
        let mut line = format!("  {} {}", quote_ident(&col.name), col.formatted_type);
        if col.is_identity {
            let gen = col.identity_generation.as_deref().unwrap_or("BY DEFAULT");
            line.push_str(&format!(" GENERATED {gen} AS IDENTITY"));
        } else if col.is_generated {
            if let Some(expr) = &col.generation_expression {
                line.push_str(&format!(" GENERATED ALWAYS AS ({expr}) STORED"));
            }
        } else if let Some(def) = &col.column_default {
            line.push_str(&format!(
                " DEFAULT {}",
                rewrite_schema_in_def(def, src_schema, schema)
            ));
        }
        if !col.is_nullable {
            line.push_str(" NOT NULL");
        }
        lines.push(line);
    }
    for con in &tbl.constraints {
        let def = rewrite_schema_in_def(&con.definition, src_schema, schema);
        lines.push(format!("  CONSTRAINT {} {def}", quote_ident(&con.name)));
    }
    format!(
        "CREATE TABLE IF NOT EXISTS {} (\n{}\n);",
        qualify_name(schema, &tbl.name),
        lines.join(",\n")
    )
}

fn format_col_summary(c: &PgColumnSnapshot) -> String {
    let mut parts = vec![c.formatted_type.clone()];
    parts.push(if c.is_nullable { "NULL" } else { "NOT NULL" }.to_string());
    if let Some(def) = &c.column_default {
        parts.push(format!("DEFAULT {def}"));
    }
    parts.join(" ")
}

fn rewrite_schema_in_def(sql: &str, src_schema: &str, tgt_schema: &str) -> String {
    if src_schema == tgt_schema {
        return sql.to_string();
    }
    sql.replace(&format!("{src_schema}."), &format!("{tgt_schema}."))
        .replace(&format!("\"{src_schema}\"."), &format!("\"{tgt_schema}\"."))
}

fn ensure_semicolon(sql: &str) -> String {
    let trimmed = sql.trim();
    if trimmed.ends_with(';') {
        trimmed.to_string()
    } else {
        format!("{trimmed};")
    }
}

fn phase_rank(object_type: &str) -> usize {
    match object_type {
        "schema" => 0,
        "extension" => 1,
        "type" => 2,
        "sequence" => 3,
        "table" => 4,
        "function" | "procedure" => 5,
        "view" | "materialized_view" => 6,
        "trigger" => 7,
        _ => 8,
    }
}

/// Topological sort using dependency edges (`depends_on`) + object phase ranking.
/// Returns any circular dependency chains detected.
pub fn sort_items_by_dependencies(items: &mut Vec<SchemaDiffItem>) -> Vec<String> {
    let n = items.len();
    if n <= 1 {
        return Vec::new();
    }

    let id_to_idx: HashMap<String, usize> = items
        .iter()
        .enumerate()
        .map(|(i, item)| (item.id.clone(), i))
        .collect();

    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut indegree: Vec<usize> = vec![0; n];

    for (i, item) in items.iter().enumerate() {
        for dep in &item.depends_on {
            if let Some(&dep_idx) = id_to_idx.get(dep) {
                if dep_idx != i {
                    adj[dep_idx].push(i);
                    indegree[i] += 1;
                }
            }
        }
    }

    let mut ready: VecDeque<usize> = VecDeque::new();
    let mut initial: Vec<usize> = (0..n).filter(|&i| indegree[i] == 0).collect();
    initial.sort_by_key(|&i| {
        (
            phase_rank(&items[i].object_type),
            items[i].object_name.clone(),
        )
    });
    ready.extend(initial);

    let mut order = Vec::with_capacity(n);
    let mut visited = vec![false; n];

    while let Some(u) = ready.pop_front() {
        if visited[u] {
            continue;
        }
        visited[u] = true;
        order.push(u);

        let mut next_ready = Vec::new();
        for &v in &adj[u] {
            indegree[v] = indegree[v].saturating_sub(1);
            if indegree[v] == 0 && !visited[v] {
                next_ready.push(v);
            }
        }
        next_ready.sort_by_key(|&i| {
            (
                phase_rank(&items[i].object_type),
                items[i].object_name.clone(),
            )
        });
        ready.extend(next_ready);
    }

    let mut circular = Vec::new();
    if order.len() < n {
        for i in 0..n {
            if !visited[i] {
                circular.push(items[i].id.clone());
                order.push(i);
            }
        }
    }

    let original = std::mem::take(items);
    let mut slots: Vec<Option<SchemaDiffItem>> = original.into_iter().map(Some).collect();
    for idx in order {
        if let Some(item) = slots[idx].take() {
            items.push(item);
        }
    }

    circular
}

fn build_summary(
    items: &[SchemaDiffItem],
    circular_dependencies: Vec<String>,
) -> SchemaComparisonSummary {
    let mut summary = SchemaComparisonSummary {
        total_items: items.len(),
        new_count: 0,
        modified_count: 0,
        missing_in_source_count: 0,
        identical_count: 0,
        conflict_count: 0,
        unsupported_count: 0,
        destructive_count: 0,
        circular_dependencies,
    };

    for item in items {
        match item.status {
            DiffStatus::New => summary.new_count += 1,
            DiffStatus::Modified => summary.modified_count += 1,
            DiffStatus::MissingInSource => summary.missing_in_source_count += 1,
            DiffStatus::MissingInTarget => summary.new_count += 1,
            DiffStatus::Identical => summary.identical_count += 1,
            DiffStatus::Conflict => summary.conflict_count += 1,
            DiffStatus::Unsupported => summary.unsupported_count += 1,
        }
        if item.is_destructive {
            summary.destructive_count += 1;
        }
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compare::introspect::{PgColumnSnapshot, PgConstraintSnapshot, PgTableSnapshot};

    fn empty_snap(schema: &str) -> SchemaSnapshot {
        SchemaSnapshot {
            schema_name: schema.to_string(),
            schema_exists: true,
            tables: BTreeMap::new(),
            views: BTreeMap::new(),
            routines: BTreeMap::new(),
            triggers: BTreeMap::new(),
            sequences: BTreeMap::new(),
            types: BTreeMap::new(),
            extensions: BTreeMap::new(),
            fingerprint: "fp".to_string(),
        }
    }

    fn col(name: &str, ty: &str, nullable: bool) -> PgColumnSnapshot {
        PgColumnSnapshot {
            name: name.to_string(),
            ordinal_position: 1,
            data_type: ty.to_string(),
            formatted_type: ty.to_string(),
            is_nullable: nullable,
            column_default: None,
            is_identity: false,
            identity_generation: None,
            is_generated: false,
            generation_expression: None,
            comment: None,
        }
    }

    #[test]
    fn orders_fk_dependent_tables_and_marks_drops_destructive() {
        let mut src = empty_snap("dev");
        src.tables.insert(
            "orders".to_string(),
            PgTableSnapshot {
                name: "orders".to_string(),
                owner: "postgres".to_string(),
                comment: None,
                columns: vec![
                    col("id", "integer", false),
                    col("user_id", "integer", false),
                ],
                constraints: vec![PgConstraintSnapshot {
                    name: "orders_user_fk".to_string(),
                    constraint_type: "f".to_string(),
                    definition: "FOREIGN KEY (user_id) REFERENCES dev.users(id)".to_string(),
                    columns: vec!["user_id".to_string()],
                    referenced_schema: Some("dev".to_string()),
                    referenced_table: Some("users".to_string()),
                }],
                indexes: Vec::new(),
                estimated_rows: 0,
            },
        );
        src.tables.insert(
            "users".to_string(),
            PgTableSnapshot {
                name: "users".to_string(),
                owner: "postgres".to_string(),
                comment: None,
                columns: vec![col("id", "integer", false)],
                constraints: Vec::new(),
                indexes: Vec::new(),
                estimated_rows: 0,
            },
        );

        let mut tgt = empty_snap("public");
        tgt.tables.insert(
            "legacy_tmp".to_string(),
            PgTableSnapshot {
                name: "legacy_tmp".to_string(),
                owner: "postgres".to_string(),
                comment: None,
                columns: vec![col("id", "integer", false)],
                constraints: Vec::new(),
                indexes: Vec::new(),
                estimated_rows: 10,
            },
        );

        let result = compare_schemas(&src, &tgt);
        let users_pos = result
            .items
            .iter()
            .position(|i| i.object_name == "users")
            .unwrap();
        let orders_pos = result
            .items
            .iter()
            .position(|i| i.object_name == "orders")
            .unwrap();
        assert!(
            users_pos < orders_pos,
            "users must be created before orders"
        );

        let legacy = result
            .items
            .iter()
            .find(|i| i.object_name == "legacy_tmp")
            .unwrap();
        assert!(legacy.is_destructive);
        assert!(!legacy.selected_by_default);
        assert_eq!(result.summary.destructive_count, 1);
    }
}
