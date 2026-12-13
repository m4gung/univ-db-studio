use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Command;
use universal_db_studio_lib::compare::data_diff::{
    compare_table_data, generate_data_sync_sql, DataCompareRequest, DataSyncMode, TableCompareSpec,
};
use universal_db_studio_lib::compare::deploy::{
    execute_deployment_plan, list_migration_history, recompute_plan_checksums,
    validate_deployment_plan, DeploymentOperation, DeploymentPlan, ExecuteDeploymentRequest,
};
use universal_db_studio_lib::compare::introspect::introspect_schema;
use universal_db_studio_lib::compare::schema_diff::{compare_schemas, DiffStatus};
use universal_db_studio_lib::compare::{CompareEndpoint, EnvironmentTier};

struct EphemeralPg {
    data_dir: PathBuf,
    port: u16,
}

impl EphemeralPg {
    fn start() -> Option<Self> {
        let pg_ctl = if PathBuf::from("/opt/homebrew/bin/pg_ctl").exists() {
            "/opt/homebrew/bin/pg_ctl"
        } else if PathBuf::from("/usr/local/bin/pg_ctl").exists() {
            "/usr/local/bin/pg_ctl"
        } else {
            return None;
        };
        let initdb = if PathBuf::from("/opt/homebrew/bin/initdb").exists() {
            "/opt/homebrew/bin/initdb"
        } else if PathBuf::from("/usr/local/bin/initdb").exists() {
            "/usr/local/bin/initdb"
        } else {
            return None;
        };

        let listener = TcpListener::bind("127.0.0.1:0").ok()?;
        let port = listener.local_addr().ok()?.port();
        drop(listener);

        let data_dir = std::env::temp_dir().join(format!("uds-pg-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&data_dir).ok()?;

        let init_status = Command::new(initdb)
            .args([
                "-D",
                data_dir.to_str()?,
                "-U",
                "postgres",
                "-A",
                "trust",
                "--encoding=UTF8",
            ])
            .output()
            .ok()?;
        if !init_status.status.success() {
            let _ = std::fs::remove_dir_all(&data_dir);
            return None;
        }

        let log_file = data_dir.join("pg.log");
        let start_out = Command::new(pg_ctl)
            .args([
                "-D",
                data_dir.to_str()?,
                "-l",
                log_file.to_str()?,
                "-o",
                &format!("-p {port} -k {}", data_dir.display()),
                "start",
            ])
            .output()
            .ok()?;
        if !start_out.status.success() {
            let _ = std::fs::remove_dir_all(&data_dir);
            return None;
        }

        Some(Self { data_dir, port })
    }

    async fn connect(&self, db: &str) -> PgPool {
        let url = format!("postgres://postgres@127.0.0.1:{}/{db}", self.port);
        PgPoolOptions::new()
            .max_connections(4)
            .connect(&url)
            .await
            .expect("connect to ephemeral postgres")
    }
}

impl Drop for EphemeralPg {
    fn drop(&mut self) {
        let pg_ctl = if PathBuf::from("/opt/homebrew/bin/pg_ctl").exists() {
            "/opt/homebrew/bin/pg_ctl"
        } else {
            "/usr/local/bin/pg_ctl"
        };
        if let Some(dir) = self.data_dir.to_str() {
            let _ = Command::new(pg_ctl)
                .args(["-D", dir, "stop", "-m", "immediate"])
                .output();
        }
        let _ = std::fs::remove_dir_all(&self.data_dir);
    }
}

fn make_endpoint(
    id: &str,
    name: &str,
    db: &str,
    env: EnvironmentTier,
    port: u16,
) -> CompareEndpoint {
    CompareEndpoint {
        connection_id: id.to_string(),
        connection_name: name.to_string(),
        database: db.to_string(),
        schema: "public".to_string(),
        environment: env,
        server_version: Some("PostgreSQL 16".to_string()),
        host: "127.0.0.1".to_string(),
        port,
        read_only: false,
    }
}

#[tokio::test]
async fn real_postgres_schema_data_validation_and_promote_pipeline() {
    let Some(pg) = EphemeralPg::start() else {
        eprintln!("Skipping real PostgreSQL integration test: initdb/pg_ctl unavailable.");
        return;
    };

    let admin_pool = pg.connect("postgres").await;
    for db in ["app_dev", "app_staging", "app_prod"] {
        sqlx::query(&format!("CREATE DATABASE {db}"))
            .execute(&admin_pool)
            .await
            .unwrap();
    }

    let dev_pool = pg.connect("app_dev").await;
    let stg_pool = pg.connect("app_staging").await;
    let prod_pool = pg.connect("app_prod").await;

    // Seed Dev with enum, parent table, child table (FK), view, function, and data
    sqlx::query("CREATE TYPE order_status AS ENUM ('pending', 'paid');")
        .execute(&dev_pool)
        .await
        .unwrap();
    sqlx::query(
        r#"
        CREATE TABLE users (
            id INT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            meta JSONB DEFAULT '{}'::jsonb
        );
        CREATE TABLE orders (
            id INT PRIMARY KEY,
            user_id INT NOT NULL REFERENCES users(id),
            total NUMERIC(10, 2) NOT NULL,
            status order_status NOT NULL DEFAULT 'pending'
        );
        CREATE VIEW active_orders AS SELECT id, user_id, total FROM orders;
        CREATE FUNCTION calc_tax(amount NUMERIC) RETURNS NUMERIC AS $$
            SELECT amount * 0.1;
        $$ LANGUAGE SQL;
        INSERT INTO users (id, email, meta) VALUES
            (1, 'alice@example.com', '{"tier":"pro","active":true}'::jsonb),
            (2, 'bob@example.com', NULL);
        "#,
    )
    .execute(&dev_pool)
    .await
    .unwrap();

    // Seed Staging with an older users table and one outdated row
    sqlx::query(
        r#"
        CREATE TABLE users (
            id INT PRIMARY KEY,
            email TEXT NOT NULL
        );
        INSERT INTO users (id, email) VALUES (1, 'old-alice@example.com'), (99, 'target-only@example.com');
        "#,
    )
    .execute(&stg_pool)
    .await
    .unwrap();

    // 1. Schema comparison Dev -> Staging
    let dev_snap = introspect_schema(&dev_pool, "public").await.unwrap();
    let stg_snap = introspect_schema(&stg_pool, "public").await.unwrap();
    let schema_diff = compare_schemas(&dev_snap, &stg_snap);

    assert!(schema_diff.summary.new_count >= 3); // order_status, orders, active_orders, calc_tax
    assert!(schema_diff.summary.modified_count >= 1); // users modified

    let mut operations = Vec::new();
    let mut order = 1;
    for item in &schema_diff.items {
        if item.status != DiffStatus::Identical
            && item.selected_by_default
            && !item.migration_sql.is_empty()
        {
            operations.push(DeploymentOperation {
                id: item.id.clone(),
                order,
                category: "schema".to_string(),
                object_type: item.object_type.clone(),
                object_name: item.object_name.clone(),
                sql_statements: item.migration_sql.clone(),
                rollback_sql: item.rollback_sql.clone(),
                rollback_note: item.rollback_note.clone(),
                is_destructive: item.is_destructive,
                cannot_run_in_tx: item.cannot_run_in_tx,
                reversible: item.reversible,
                estimated_affected_rows: None,
                warnings: item.warnings.clone(),
                enabled: true,
            });
            order += 1;
        }
    }

    let mut stg_plan = DeploymentPlan {
        id: "plan-dev-stg-1".to_string(),
        name: "Dev to Staging Release 1".to_string(),
        stage: "dev_to_staging".to_string(),
        promoted_from_plan_id: None,
        source: make_endpoint(
            "dev",
            "Dev DB",
            "app_dev",
            EnvironmentTier::Development,
            pg.port,
        ),
        target: make_endpoint(
            "stg",
            "Staging DB",
            "app_staging",
            EnvironmentTier::Staging,
            pg.port,
        ),
        migration_tracking_schema: "public".to_string(),
        target_fingerprint_at_plan: schema_diff.target_fingerprint.clone(),
        migration_checksum: String::new(),
        sql_checksum: String::new(),
        transaction_strategy: "single_transaction".to_string(),
        lock_timeout_ms: 5000,
        statement_timeout_ms: 30000,
        operations,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    recompute_plan_checksums(&mut stg_plan);

    // 2. Validate & Deploy Dev -> Staging
    let val = validate_deployment_plan(&dev_pool, &stg_pool, &stg_plan)
        .await
        .unwrap();
    assert!(
        val.can_deploy,
        "validation checks should pass: {:?}",
        val.checks
    );
    assert!(!val.is_stale);

    let report = execute_deployment_plan(
        &dev_pool,
        &stg_pool,
        &ExecuteDeploymentRequest {
            plan: stg_plan.clone(),
            confirmed_target_database: "app_staging".to_string(),
            backup_reference: None,
            confirm_destructive: false,
        },
    )
    .await
    .unwrap();
    assert_eq!(report.status, "succeeded");
    assert!(report.verification.verified);
    assert_eq!(report.verification.remaining_diff_count, 0);

    // 3. Duplicate deployment prevention check
    let dup_val = validate_deployment_plan(&dev_pool, &stg_pool, &stg_plan)
        .await
        .unwrap();
    assert!(dup_val.duplicate_detected);
    assert!(!dup_val.can_deploy);

    // 4. Data comparison & sync on users table (NULLs, JSONB, Modified, SourceOnly, TargetOnly)
    let data_cmp = compare_table_data(
        &dev_pool,
        &stg_pool,
        &DataCompareRequest {
            job_id: None,
            source_connection_id: "dev".to_string(),
            target_connection_id: "stg".to_string(),
            source_schema: "public".to_string(),
            target_schema: "public".to_string(),
            tables: vec![TableCompareSpec {
                table_name: "users".to_string(),
                key_columns: vec!["id".to_string()],
                compare_columns: vec![],
            }],
            batch_size: Some(100),
            max_rows_per_table: Some(1000),
            sample_only: Some(false),
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(data_cmp.tables[0].source_only_count, 1); // id=2
    assert_eq!(data_cmp.tables[0].modified_count, 1); // id=1
    assert_eq!(data_cmp.tables[0].target_only_count, 1); // id=99

    let sync_sql = generate_data_sync_sql(
        "public",
        &data_cmp.tables[0],
        DataSyncMode::InsertAndUpdate,
        &[],
        false,
    );
    assert_eq!(sync_sql.len(), 2); // No DELETE generated when allow_delete=false

    // 5. Promote Staging -> Production + Test Production Typed Confirmation & Stale Detection
    let prod_snap = introspect_schema(&prod_pool, "public").await.unwrap();
    let stg_snap_after = introspect_schema(&stg_pool, "public").await.unwrap();
    let prod_diff = compare_schemas(&stg_snap_after, &prod_snap);

    let prod_ops: Vec<DeploymentOperation> = prod_diff
        .items
        .iter()
        .enumerate()
        .filter(|(_, i)| {
            i.status != DiffStatus::Identical
                && i.selected_by_default
                && !i.migration_sql.is_empty()
        })
        .map(|(idx, item)| DeploymentOperation {
            id: item.id.clone(),
            order: idx + 1,
            category: "schema".to_string(),
            object_type: item.object_type.clone(),
            object_name: item.object_name.clone(),
            sql_statements: item.migration_sql.clone(),
            rollback_sql: item.rollback_sql.clone(),
            rollback_note: item.rollback_note.clone(),
            is_destructive: item.is_destructive,
            cannot_run_in_tx: item.cannot_run_in_tx,
            reversible: item.reversible,
            estimated_affected_rows: None,
            warnings: item.warnings.clone(),
            enabled: true,
        })
        .collect();

    let mut prod_plan = DeploymentPlan {
        id: "plan-stg-prod-1".to_string(),
        name: "Promote Release 1 to Production".to_string(),
        stage: "staging_to_prod".to_string(),
        promoted_from_plan_id: Some(stg_plan.id.clone()),
        source: make_endpoint(
            "stg",
            "Staging DB",
            "app_staging",
            EnvironmentTier::Staging,
            pg.port,
        ),
        target: make_endpoint(
            "prod",
            "Prod DB",
            "app_prod",
            EnvironmentTier::Production,
            pg.port,
        ),
        migration_tracking_schema: "public".to_string(),
        target_fingerprint_at_plan: prod_diff.target_fingerprint.clone(),
        migration_checksum: String::new(),
        sql_checksum: String::new(),
        transaction_strategy: "single_transaction".to_string(),
        lock_timeout_ms: 5000,
        statement_timeout_ms: 30000,
        operations: prod_ops,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    recompute_plan_checksums(&mut prod_plan);

    // Wrong typed confirmation must fail
    let wrong_confirm = execute_deployment_plan(
        &stg_pool,
        &prod_pool,
        &ExecuteDeploymentRequest {
            plan: prod_plan.clone(),
            confirmed_target_database: "wrong_db".to_string(),
            backup_reference: None,
            confirm_destructive: false,
        },
    )
    .await;
    assert!(wrong_confirm.is_err());

    // Exact typed confirmation succeeds
    let prod_report = execute_deployment_plan(
        &stg_pool,
        &prod_pool,
        &ExecuteDeploymentRequest {
            plan: prod_plan.clone(),
            confirmed_target_database: "app_prod".to_string(),
            backup_reference: Some("/tmp/prod_pre_deploy.sql".to_string()),
            confirm_destructive: false,
        },
    )
    .await
    .unwrap();
    assert_eq!(prod_report.status, "succeeded");

    // Verify _uds_migrations history in production
    let prod_history = list_migration_history(&prod_pool, "public").await.unwrap();
    assert_eq!(prod_history.len(), 1);
    assert_eq!(
        prod_history[0].deployment_name,
        "Promote Release 1 to Production"
    );

    // Stale plan detection: mutate target directly and check validation marks stale
    sqlx::query("CREATE TABLE drift_test (id INT);")
        .execute(&prod_pool)
        .await
        .unwrap();
    let stale_val = validate_deployment_plan(&stg_pool, &prod_pool, &prod_plan)
        .await
        .unwrap();
    assert!(stale_val.is_stale);
    assert!(!stale_val.can_deploy);
}
