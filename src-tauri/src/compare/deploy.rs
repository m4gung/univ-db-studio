use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::compare::introspect::introspect_schema;
use crate::compare::schema_diff::compare_schemas;
use crate::compare::{qualify_name, quote_ident, sha256_hex, CompareEndpoint, EnvironmentTier};
use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentOperation {
    pub id: String,
    pub order: usize,
    pub category: String, // "schema" | "data"
    pub object_type: String,
    pub object_name: String,
    pub sql_statements: Vec<String>,
    pub rollback_sql: Vec<String>,
    pub rollback_note: Option<String>,
    pub is_destructive: bool,
    pub cannot_run_in_tx: bool,
    pub reversible: bool,
    pub estimated_affected_rows: Option<usize>,
    pub warnings: Vec<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentPlan {
    pub id: String,
    pub name: String,
    pub stage: String, // "dev_to_staging" | "staging_to_prod" | "dev_to_prod" | "custom"
    pub promoted_from_plan_id: Option<String>,
    pub source: CompareEndpoint,
    pub target: CompareEndpoint,
    pub migration_tracking_schema: String,
    pub target_fingerprint_at_plan: String,
    pub migration_checksum: String,
    pub sql_checksum: String,
    pub transaction_strategy: String,
    pub lock_timeout_ms: u64,
    pub statement_timeout_ms: u64,
    pub operations: Vec<DeploymentOperation>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationCheckItem {
    pub id: String,
    pub label: String,
    pub passed: bool,
    pub severity: String, // "pass" | "warn" | "error"
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreDeploymentValidationResult {
    pub plan_id: String,
    pub can_deploy: bool,
    pub is_stale: bool,
    pub duplicate_detected: bool,
    pub checksum_mismatch: bool,
    pub requires_typed_confirmation: bool,
    pub destructive_count: usize,
    pub current_target_fingerprint: String,
    pub checks: Vec<ValidationCheckItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteDeploymentRequest {
    pub plan: DeploymentPlan,
    pub confirmed_target_database: String,
    pub backup_reference: Option<String>,
    pub confirm_destructive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationExecutionOutcome {
    pub operation_id: String,
    pub object_name: String,
    pub status: String, // "succeeded" | "failed" | "skipped"
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostDeploymentVerification {
    pub verified: bool,
    pub remaining_diff_count: usize,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentReport {
    pub deployment_id: String,
    pub plan_id: String,
    pub deployment_name: String,
    pub stage: String,
    pub source_summary: String,
    pub target_summary: String,
    pub status: String, // "succeeded" | "partial" | "failed"
    pub started_at: String,
    pub finished_at: String,
    pub duration_ms: u128,
    pub executed_by: String,
    pub migration_checksum: String,
    pub sql_checksum: String,
    pub backup_reference: Option<String>,
    pub succeeded_count: usize,
    pub failed_count: usize,
    pub skipped_count: usize,
    pub outcomes: Vec<OperationExecutionOutcome>,
    pub verification: PostDeploymentVerification,
    pub rollback_sql_script: String,
    pub rollback_limitations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationHistoryRecord {
    pub migration_id: String,
    pub deployment_name: String,
    pub source_environment: String,
    pub target_environment: String,
    pub migration_checksum: String,
    pub sql_checksum: String,
    pub status: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub executed_by: String,
    pub error_details: Option<String>,
    pub backup_reference: Option<String>,
}

pub fn recompute_plan_checksums(plan: &mut DeploymentPlan) {
    let all_sql: String = plan
        .operations
        .iter()
        .filter(|op| op.enabled)
        .flat_map(|op| op.sql_statements.iter().cloned())
        .collect::<Vec<_>>()
        .join("\n");
    plan.sql_checksum = sha256_hex(all_sql.as_bytes());
    let migration_sig = format!(
        "{}|{}|{}|{}",
        plan.source.schema, plan.target.schema, plan.stage, plan.sql_checksum
    );
    plan.migration_checksum = sha256_hex(migration_sig.as_bytes());

    let has_non_tx = plan
        .operations
        .iter()
        .any(|op| op.enabled && op.cannot_run_in_tx);
    if has_non_tx {
        plan.transaction_strategy = "per_statement_autocommit".to_string();
    } else if plan.transaction_strategy.is_empty() {
        plan.transaction_strategy = "single_transaction".to_string();
    }
}

pub async fn ensure_migration_tracking_table(
    pool: &PgPool,
    tracking_schema: &str,
) -> Result<(), AppError> {
    let qschema = quote_ident(tracking_schema);
    sqlx::query(&format!("CREATE SCHEMA IF NOT EXISTS {qschema};"))
        .execute(pool)
        .await
        .map_err(|e| AppError::Validation(format!("Failed to ensure tracking schema: {e}")))?;

    let qtable = qualify_name(tracking_schema, "_uds_migrations");
    sqlx::query(&format!(
        r#"
        CREATE TABLE IF NOT EXISTS {qtable} (
            migration_id TEXT PRIMARY KEY,
            deployment_name TEXT NOT NULL,
            source_environment TEXT NOT NULL,
            target_environment TEXT NOT NULL,
            migration_checksum TEXT NOT NULL,
            sql_checksum TEXT NOT NULL,
            status TEXT NOT NULL,
            started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            finished_at TIMESTAMPTZ,
            executed_by TEXT NOT NULL,
            error_details TEXT,
            backup_reference TEXT
        );
        "#
    ))
    .execute(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to ensure _uds_migrations table: {e}")))?;
    Ok(())
}

pub async fn list_migration_history(
    pool: &PgPool,
    tracking_schema: &str,
) -> Result<Vec<MigrationHistoryRecord>, AppError> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = '_uds_migrations')",
    )
    .bind(tracking_schema)
    .fetch_one(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to check migration history table: {e}")))?;

    if !exists {
        return Ok(Vec::new());
    }

    let qtable = qualify_name(tracking_schema, "_uds_migrations");
    let rows = sqlx::query(&format!(
        r#"
        SELECT migration_id, deployment_name, source_environment, target_environment,
               migration_checksum, sql_checksum, status,
               started_at::text AS started_at, finished_at::text AS finished_at,
               executed_by, error_details, backup_reference
        FROM {qtable}
        ORDER BY started_at DESC
        LIMIT 100
        "#
    ))
    .fetch_all(pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to read migration history: {e}")))?;

    Ok(rows
        .into_iter()
        .map(|r| MigrationHistoryRecord {
            migration_id: r.get("migration_id"),
            deployment_name: r.get("deployment_name"),
            source_environment: r.get("source_environment"),
            target_environment: r.get("target_environment"),
            migration_checksum: r.get("migration_checksum"),
            sql_checksum: r.get("sql_checksum"),
            status: r.get("status"),
            started_at: r.get("started_at"),
            finished_at: r.get("finished_at"),
            executed_by: r.get("executed_by"),
            error_details: r.get("error_details"),
            backup_reference: r.get("backup_reference"),
        })
        .collect())
}

pub async fn validate_deployment_plan(
    source_pool: &PgPool,
    target_pool: &PgPool,
    plan: &DeploymentPlan,
) -> Result<PreDeploymentValidationResult, AppError> {
    let mut checks = Vec::new();

    // 1. Source connection check
    let src_ok = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(source_pool)
        .await
        .is_ok();
    checks.push(ValidationCheckItem {
        id: "source_conn".to_string(),
        label: "Source Connection".to_string(),
        passed: src_ok,
        severity: if src_ok { "pass" } else { "error" }.to_string(),
        detail: if src_ok {
            format!(
                "Connected to {} ({})",
                plan.source.connection_name, plan.source.database
            )
        } else {
            "Source database is unreachable.".to_string()
        },
    });

    // 2. Target connection check
    let tgt_ok = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(target_pool)
        .await
        .is_ok();
    checks.push(ValidationCheckItem {
        id: "target_conn".to_string(),
        label: "Target Connection".to_string(),
        passed: tgt_ok,
        severity: if tgt_ok { "pass" } else { "error" }.to_string(),
        detail: if tgt_ok {
            format!(
                "Connected to {} ({}) [{}]",
                plan.target.connection_name,
                plan.target.database,
                plan.target.environment.as_str().to_uppercase()
            )
        } else {
            "Target database is unreachable.".to_string()
        },
    });

    // 3. Target read-only check
    let not_read_only = !plan.target.read_only;
    checks.push(ValidationCheckItem {
        id: "target_writable".to_string(),
        label: "Target Write Permission".to_string(),
        passed: not_read_only,
        severity: if not_read_only { "pass" } else { "error" }.to_string(),
        detail: if not_read_only {
            "Target connection allows DDL/DML deployment.".to_string()
        } else {
            "Target connection is marked Read-Only. Disable read-only or switch target.".to_string()
        },
    });

    // 4. Stale plan detection
    let current_target_snap = introspect_schema(target_pool, &plan.target.schema).await?;
    let is_stale = !plan.target_fingerprint_at_plan.is_empty()
        && current_target_snap.fingerprint != plan.target_fingerprint_at_plan;
    checks.push(ValidationCheckItem {
        id: "stale_plan".to_string(),
        label: "Target Drift / Stale Plan Check".to_string(),
        passed: !is_stale,
        severity: if is_stale { "error" } else { "pass" }.to_string(),
        detail: if is_stale {
            "Target schema changed since this plan was generated. Re-compare before deploying."
                .to_string()
        } else {
            "Target schema state matches the comparison snapshot.".to_string()
        },
    });

    // 5. Migration history duplicate & checksum mismatch check
    let history = list_migration_history(target_pool, &plan.migration_tracking_schema)
        .await
        .unwrap_or_default();
    let duplicate_detected = history
        .iter()
        .any(|h| h.status == "succeeded" && h.migration_checksum == plan.migration_checksum);
    let checksum_mismatch = history.iter().any(|h| {
        h.deployment_name == plan.name
            && h.status == "succeeded"
            && h.migration_checksum != plan.migration_checksum
    });
    checks.push(ValidationCheckItem {
        id: "duplicate_migration".to_string(),
        label: "Duplicate & Checksum Check".to_string(),
        passed: !duplicate_detected && !checksum_mismatch,
        severity: if duplicate_detected || checksum_mismatch {
            "error"
        } else {
            "pass"
        }
        .to_string(),
        detail: if duplicate_detected {
            "This exact migration checksum has already been applied to target.".to_string()
        } else if checksum_mismatch {
            format!(
                "A migration named '{}' was previously applied with a different checksum.",
                plan.name
            )
        } else {
            "No duplicate migration or checksum conflict detected.".to_string()
        },
    });

    // 6. Enabled operations & destructive warnings
    let enabled_ops: Vec<&DeploymentOperation> =
        plan.operations.iter().filter(|o| o.enabled).collect();
    let destructive_count = enabled_ops.iter().filter(|o| o.is_destructive).count();
    let has_ops = !enabled_ops.is_empty();
    checks.push(ValidationCheckItem {
        id: "operations_selected".to_string(),
        label: "Selected Operations".to_string(),
        passed: has_ops,
        severity: if has_ops { "pass" } else { "error" }.to_string(),
        detail: if has_ops {
            format!(
                "{} operation(s) queued in dependency order.",
                enabled_ops.len()
            )
        } else {
            "No operations are enabled in this deployment plan.".to_string()
        },
    });

    checks.push(ValidationCheckItem {
        id: "destructive_ops".to_string(),
        label: "Destructive Operation Review".to_string(),
        passed: true,
        severity: if destructive_count > 0 { "warn" } else { "pass" }.to_string(),
        detail: if destructive_count > 0 {
            format!("{destructive_count} destructive operation(s) enabled. Backup strongly recommended.")
        } else {
            "No destructive DROP/DELETE operations enabled.".to_string()
        },
    });

    // 7. Transaction strategy
    let has_non_tx = enabled_ops.iter().any(|o| o.cannot_run_in_tx);
    checks.push(ValidationCheckItem {
        id: "tx_strategy".to_string(),
        label: "Transaction Strategy".to_string(),
        passed: true,
        severity: if has_non_tx { "warn" } else { "pass" }.to_string(),
        detail: if has_non_tx {
            "Contains statements that cannot run inside a transaction block; using per-statement autocommit.".to_string()
        } else {
            format!("Strategy: {}", plan.transaction_strategy)
        },
    });

    let requires_typed_confirmation =
        plan.target.environment == EnvironmentTier::Production || destructive_count > 0;
    let can_deploy = checks.iter().all(|c| c.severity != "error");

    Ok(PreDeploymentValidationResult {
        plan_id: plan.id.clone(),
        can_deploy,
        is_stale,
        duplicate_detected,
        checksum_mismatch,
        requires_typed_confirmation,
        destructive_count,
        current_target_fingerprint: current_target_snap.fingerprint,
        checks,
    })
}

pub async fn execute_deployment_plan(
    source_pool: &PgPool,
    target_pool: &PgPool,
    req: &ExecuteDeploymentRequest,
) -> Result<DeploymentReport, AppError> {
    let validation = validate_deployment_plan(source_pool, target_pool, &req.plan).await?;
    if !validation.can_deploy {
        let reasons: Vec<String> = validation
            .checks
            .iter()
            .filter(|c| c.severity == "error")
            .map(|c| c.detail.clone())
            .collect();
        return Err(AppError::Validation(format!(
            "Pre-deployment validation failed: {}",
            reasons.join(" | ")
        )));
    }

    if validation.requires_typed_confirmation
        && req.confirmed_target_database.trim() != req.plan.target.database
    {
        return Err(AppError::Validation(format!(
            "Production / destructive safety check failed: type exact target database name '{}' to confirm.",
            req.plan.target.database
        )));
    }

    if validation.destructive_count > 0 && !req.confirm_destructive {
        return Err(AppError::Validation(
            "Explicit destructive operation confirmation is required.".to_string(),
        ));
    }

    ensure_migration_tracking_table(target_pool, &req.plan.migration_tracking_schema).await?;

    let executed_by: String = sqlx::query_scalar("SELECT current_user::text")
        .fetch_one(target_pool)
        .await
        .unwrap_or_else(|_| req.plan.target.connection_name.clone());

    let deployment_id = uuid::Uuid::new_v4().to_string();
    let started_at = chrono::Utc::now();
    let qtable = qualify_name(&req.plan.migration_tracking_schema, "_uds_migrations");

    sqlx::query(&format!(
        r#"
        INSERT INTO {qtable} (
            migration_id, deployment_name, source_environment, target_environment,
            migration_checksum, sql_checksum, status, started_at, executed_by, backup_reference
        ) VALUES ($1, $2, $3, $4, $5, $6, 'running', NOW(), $7, $8)
        "#
    ))
    .bind(&deployment_id)
    .bind(&req.plan.name)
    .bind(req.plan.source.environment.as_str())
    .bind(req.plan.target.environment.as_str())
    .bind(&req.plan.migration_checksum)
    .bind(&req.plan.sql_checksum)
    .bind(&executed_by)
    .bind(&req.backup_reference)
    .execute(target_pool)
    .await
    .map_err(|e| AppError::Validation(format!("Failed to record migration start: {e}")))?;

    let lock_timeout = req.plan.lock_timeout_ms.max(1000);
    let stmt_timeout = req.plan.statement_timeout_ms.max(1000);
    let mut outcomes = Vec::new();
    let mut succeeded_count = 0usize;
    let mut failed_count = 0usize;
    let mut skipped_count = 0usize;
    let mut error_details: Option<String> = None;

    let use_single_tx = req.plan.transaction_strategy == "single_transaction"
        && !req
            .plan
            .operations
            .iter()
            .any(|o| o.enabled && o.cannot_run_in_tx);

    if use_single_tx {
        let mut tx = target_pool.begin().await.map_err(|e| {
            AppError::Validation(format!("Failed to begin deployment transaction: {e}"))
        })?;
        let _ = sqlx::query(&format!("SET LOCAL lock_timeout = '{lock_timeout}ms'"))
            .execute(&mut *tx)
            .await;
        let _ = sqlx::query(&format!("SET LOCAL statement_timeout = '{stmt_timeout}ms'"))
            .execute(&mut *tx)
            .await;

        let mut aborted = false;
        for op in &req.plan.operations {
            if !op.enabled {
                skipped_count += 1;
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "skipped".to_string(),
                    error: None,
                });
                continue;
            }
            if aborted {
                skipped_count += 1;
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "skipped".to_string(),
                    error: Some("Skipped due to earlier transaction failure".to_string()),
                });
                continue;
            }
            let mut op_err = None;
            for stmt in &op.sql_statements {
                if let Err(e) = sqlx::query(stmt).execute(&mut *tx).await {
                    op_err = Some(format!("{e} (SQL: {stmt})"));
                    break;
                }
            }
            if let Some(err_msg) = op_err {
                aborted = true;
                failed_count += 1;
                error_details = Some(err_msg.clone());
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "failed".to_string(),
                    error: Some(err_msg),
                });
            } else {
                succeeded_count += 1;
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "succeeded".to_string(),
                    error: None,
                });
            }
        }

        if aborted {
            let _ = tx.rollback().await;
        } else {
            tx.commit().await.map_err(|e| {
                AppError::Validation(format!("Failed to commit deployment transaction: {e}"))
            })?;
        }
    } else {
        for op in &req.plan.operations {
            if !op.enabled {
                skipped_count += 1;
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "skipped".to_string(),
                    error: None,
                });
                continue;
            }
            let mut op_err = None;
            for stmt in &op.sql_statements {
                if let Err(e) = sqlx::query(stmt).execute(target_pool).await {
                    op_err = Some(format!("{e} (SQL: {stmt})"));
                    break;
                }
            }
            if let Some(err_msg) = op_err {
                failed_count += 1;
                if error_details.is_none() {
                    error_details = Some(err_msg.clone());
                }
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "failed".to_string(),
                    error: Some(err_msg),
                });
            } else {
                succeeded_count += 1;
                outcomes.push(OperationExecutionOutcome {
                    operation_id: op.id.clone(),
                    object_name: op.object_name.clone(),
                    status: "succeeded".to_string(),
                    error: None,
                });
            }
        }
    }

    let final_status = if failed_count == 0 {
        "succeeded"
    } else if succeeded_count > 0 && !use_single_tx {
        "partial"
    } else {
        "failed"
    };

    let _ = sqlx::query(&format!(
        "UPDATE {qtable} SET status = $1, finished_at = NOW(), error_details = $2 WHERE migration_id = $3"
    ))
    .bind(final_status)
    .bind(&error_details)
    .bind(&deployment_id)
    .execute(target_pool)
    .await;

    // Post-deployment verification
    let verification =
        verify_post_deployment(source_pool, target_pool, &req.plan, failed_count).await;

    let finished_at = chrono::Utc::now();
    let duration_ms = (finished_at - started_at).num_milliseconds().max(0) as u128;

    let rollback_sql_script = req
        .plan
        .operations
        .iter()
        .rev()
        .filter(|op| op.enabled && !op.rollback_sql.is_empty())
        .flat_map(|op| op.rollback_sql.iter().cloned())
        .collect::<Vec<_>>()
        .join("\n");

    let rollback_limitations = req
        .plan
        .operations
        .iter()
        .filter(|op| op.enabled && !op.reversible)
        .filter_map(|op| {
            op.rollback_note
                .clone()
                .map(|n| format!("{}: {n}", op.object_name))
        })
        .collect();

    Ok(DeploymentReport {
        deployment_id,
        plan_id: req.plan.id.clone(),
        deployment_name: req.plan.name.clone(),
        stage: req.plan.stage.clone(),
        source_summary: format!(
            "{} / {}.{}",
            req.plan.source.connection_name, req.plan.source.database, req.plan.source.schema
        ),
        target_summary: format!(
            "{} / {}.{}",
            req.plan.target.connection_name, req.plan.target.database, req.plan.target.schema
        ),
        status: final_status.to_string(),
        started_at: started_at.to_rfc3339(),
        finished_at: finished_at.to_rfc3339(),
        duration_ms,
        executed_by,
        migration_checksum: req.plan.migration_checksum.clone(),
        sql_checksum: req.plan.sql_checksum.clone(),
        backup_reference: req.backup_reference.clone(),
        succeeded_count,
        failed_count,
        skipped_count,
        outcomes,
        verification,
        rollback_sql_script,
        rollback_limitations,
    })
}

async fn verify_post_deployment(
    source_pool: &PgPool,
    target_pool: &PgPool,
    plan: &DeploymentPlan,
    failed_count: usize,
) -> PostDeploymentVerification {
    if failed_count > 0 {
        return PostDeploymentVerification {
            verified: false,
            remaining_diff_count: failed_count,
            notes: vec![format!(
                "{failed_count} operation(s) failed during execution. Deployment is not marked verified."
            )],
        };
    }

    match (
        introspect_schema(source_pool, &plan.source.schema).await,
        introspect_schema(target_pool, &plan.target.schema).await,
    ) {
        (Ok(src), Ok(tgt)) => {
            let recheck = compare_schemas(&src, &tgt);
            let remaining = recheck
                .items
                .iter()
                .filter(|i| i.status != crate::compare::schema_diff::DiffStatus::Identical)
                .count();
            let mut notes = vec![format!(
                "Post-deployment schema re-check completed: {remaining} remaining non-identical object(s)."
            )];
            if remaining == 0 {
                notes.push("Source and target schemas are now synchronized.".to_string());
            }
            PostDeploymentVerification {
                verified: true,
                remaining_diff_count: remaining,
                notes,
            }
        }
        (Err(e), _) | (_, Err(e)) => PostDeploymentVerification {
            verified: false,
            remaining_diff_count: 1,
            notes: vec![format!(
                "Post-deployment re-check encountered an error: {e}"
            )],
        },
    }
}

pub fn render_report_html(report: &DeploymentReport) -> String {
    let mut rows = String::new();
    for o in &report.outcomes {
        rows.push_str(&format!(
            "<tr><td>{}</td><td>{}</td><td>{}</td></tr>\n",
            html_escape(&o.object_name),
            html_escape(&o.status),
            html_escape(o.error.as_deref().unwrap_or("-"))
        ));
    }
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Deployment Report - {}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 32px; color: #111827; }}
  h1 {{ font-size: 20px; margin-bottom: 4px; }}
  .meta {{ color: #4b5563; font-size: 13px; margin-bottom: 20px; }}
  table {{ width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }}
  th, td {{ border: 1px solid #d1d5db; padding: 8px 10px; text-align: left; }}
  th {{ background: #f3f4f6; }}
</style>
</head>
<body>
  <h1>Deployment Report: {}</h1>
  <div class="meta">
    ID: {} | Stage: {} | Status: <strong>{}</strong> | Duration: {}ms<br/>
    Source: {} &rarr; Target: {}<br/>
    Executed By: {} | Checksum: <code>{}</code>
  </div>
  <p>Succeeded: {} | Failed: {} | Skipped: {} | Backup: {}</p>
  <table>
    <thead><tr><th>Object</th><th>Status</th><th>Detail</th></tr></thead>
    <tbody>{}</tbody>
  </table>
</body>
</html>"#,
        html_escape(&report.deployment_name),
        html_escape(&report.deployment_name),
        html_escape(&report.deployment_id),
        html_escape(&report.stage),
        html_escape(&report.status),
        report.duration_ms,
        html_escape(&report.source_summary),
        html_escape(&report.target_summary),
        html_escape(&report.executed_by),
        html_escape(&report.migration_checksum),
        report.succeeded_count,
        report.failed_count,
        report.skipped_count,
        html_escape(report.backup_reference.as_deref().unwrap_or("None")),
        rows
    )
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
