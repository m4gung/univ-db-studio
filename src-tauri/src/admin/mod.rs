use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub pid: i32,
    pub username: String,
    pub database: String,
    pub state: String,
    pub wait_event: Option<String>,
    pub query: String,
    pub duration_secs: f64,
    pub client_addr: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    pub pid: i32,
    pub relation: Option<String>,
    pub mode: String,
    pub granted: bool,
    pub blocking_pids: Vec<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStatsSummary {
    pub database: String,
    pub num_backends: i32,
    pub cache_hit_ratio: f64,
    pub size_bytes: Option<i64>,
    pub xact_commit: i64,
    pub xact_rollback: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableStatInfo {
    pub schema: String,
    pub table: String,
    pub total_bytes: i64,
    pub index_bytes: i64,
    pub live_rows: i64,
    pub seq_scan: i64,
    pub idx_scan: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSettingInfo {
    pub name: String,
    pub setting: String,
    pub unit: Option<String>,
    pub category: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminSnapshot {
    pub server_version: String,
    pub database_stats: Option<DatabaseStatsSummary>,
    pub sessions: Vec<SessionInfo>,
    pub locks: Vec<LockInfo>,
    pub table_stats: Vec<TableStatInfo>,
    pub settings: Vec<ServerSettingInfo>,
}

pub async fn fetch_admin_snapshot(pool: &PgPool) -> Result<AdminSnapshot, AppError> {
    let (server_version,): (String,) = sqlx::query_as("SELECT version()")
        .fetch_one(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to read server version: {e}")))?;

    let db_row = sqlx::query(
        r#"
        SELECT datname AS database,
               numbackends AS num_backends,
               CASE WHEN (blks_hit + blks_read) > 0
                    THEN ROUND((blks_hit::numeric * 100.0) / (blks_hit + blks_read), 2)::float8
                    ELSE 100.0
               END AS cache_hit_ratio,
               pg_database_size(datname) AS size_bytes,
               xact_commit,
               xact_rollback
        FROM pg_stat_database
        WHERE datname = current_database()
        "#,
    )
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let database_stats = db_row.map(|r| DatabaseStatsSummary {
        database: r.get("database"),
        num_backends: r.get("num_backends"),
        cache_hit_ratio: r.get("cache_hit_ratio"),
        size_bytes: r.get("size_bytes"),
        xact_commit: r.get("xact_commit"),
        xact_rollback: r.get("xact_rollback"),
    });

    let sess_rows = sqlx::query(
        r#"
        SELECT pid,
               COALESCE(usename, '') AS username,
               COALESCE(datname, '') AS database,
               COALESCE(state, 'unknown') AS state,
               wait_event,
               COALESCE(query, '') AS query,
               COALESCE(EXTRACT(EPOCH FROM (now() - query_start))::float8, 0.0) AS duration_secs,
               host(client_addr) AS client_addr
        FROM pg_stat_activity
        WHERE pid <> pg_backend_pid()
        ORDER BY query_start DESC NULLS LAST
        LIMIT 100
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let sessions = sess_rows
        .into_iter()
        .map(|r| SessionInfo {
            pid: r.get("pid"),
            username: r.get("username"),
            database: r.get("database"),
            state: r.get("state"),
            wait_event: r.get("wait_event"),
            query: r.get("query"),
            duration_secs: r.get("duration_secs"),
            client_addr: r.get("client_addr"),
        })
        .collect();

    let lock_rows = sqlx::query(
        r#"
        SELECT l.pid,
               l.relation::regclass::text AS relation,
               l.mode,
               l.granted,
               pg_blocking_pids(l.pid) AS blocking_pids
        FROM pg_locks l
        WHERE l.pid <> pg_backend_pid()
        ORDER BY l.granted ASC, l.pid
        LIMIT 100
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let locks = lock_rows
        .into_iter()
        .map(|r| LockInfo {
            pid: r.get("pid"),
            relation: r.get("relation"),
            mode: r.get("mode"),
            granted: r.get("granted"),
            blocking_pids: r.try_get("blocking_pids").unwrap_or_default(),
        })
        .collect();

    let tbl_rows = sqlx::query(
        r#"
        SELECT schemaname AS schema_name,
               relname AS table_name,
               pg_total_relation_size(relid) AS total_bytes,
               pg_indexes_size(relid) AS index_bytes,
               n_live_tup AS live_rows,
               COALESCE(seq_scan, 0) AS seq_scan,
               idx_scan
        FROM pg_stat_user_tables
        ORDER BY pg_total_relation_size(relid) DESC
        LIMIT 50
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let table_stats = tbl_rows
        .into_iter()
        .map(|r| TableStatInfo {
            schema: r.get("schema_name"),
            table: r.get("table_name"),
            total_bytes: r.get("total_bytes"),
            index_bytes: r.get("index_bytes"),
            live_rows: r.get("live_rows"),
            seq_scan: r.get("seq_scan"),
            idx_scan: r.get("idx_scan"),
        })
        .collect();

    let setting_rows = sqlx::query(
        r#"
        SELECT name, setting, unit, category
        FROM pg_settings
        WHERE name IN (
            'max_connections', 'shared_buffers', 'work_mem', 'maintenance_work_mem',
            'effective_cache_size', 'server_version', 'timezone', 'ssl'
        )
        ORDER BY name
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let settings = setting_rows
        .into_iter()
        .map(|r| ServerSettingInfo {
            name: r.get("name"),
            setting: r.get("setting"),
            unit: r.get("unit"),
            category: r.get("category"),
        })
        .collect();

    Ok(AdminSnapshot {
        server_version,
        database_stats,
        sessions,
        locks,
        table_stats,
        settings,
    })
}

pub async fn cancel_backend(pool: &PgPool, pid: i32) -> Result<bool, AppError> {
    let (ok,): (bool,) = sqlx::query_as("SELECT pg_cancel_backend($1)")
        .bind(pid)
        .fetch_one(pool)
        .await
        .map_err(|e| AppError::Security(format!("Failed to cancel query PID {pid}: {e}")))?;
    Ok(ok)
}

pub async fn terminate_backend(pool: &PgPool, pid: i32) -> Result<bool, AppError> {
    let (ok,): (bool,) = sqlx::query_as("SELECT pg_terminate_backend($1)")
        .bind(pid)
        .fetch_one(pool)
        .await
        .map_err(|e| AppError::Security(format!("Failed to terminate session PID {pid}: {e}")))?;
    Ok(ok)
}
