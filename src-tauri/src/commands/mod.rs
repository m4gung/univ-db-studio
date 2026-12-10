use serde::{Deserialize, Serialize};
use std::sync::{Arc, RwLock};
use tauri::State;
use uuid::Uuid;

use crate::admin::{self, AdminSnapshot};
use crate::backup::{self, BackupProcessResult, BackupRequest, PgToolInfo, RestoreRequest};
use crate::connection::{ConnectionManager, ConnectionRuntimeStatus};
use crate::data::{
    self, BrowseTableParams, CommitChangesResult, TableBrowseResult, TableRowChange,
};
use crate::database::registry::DriverRegistry;
use crate::database::traits::{ConnectionTestResult, EngineCapabilities};
use crate::error::AppError;
use crate::export::{self, ExportOptions, ExportResult, ImportPreview, ImportResult};
use crate::metadata::cache::MetadataCache;
use crate::metadata::postgres as pg_meta;
use crate::metadata::types::{
    DatabaseInfo, ExtensionInfo, RelationInfo, RoutineInfo, SchemaInfo, SequenceInfo, TableDetails,
    TypeInfo,
};
use crate::query::{QueryColumn, QueryEngine, QueryExecutionRequest, QueryExecutionResult};
use crate::schema::{self, AlterTableOp, TableDesignSpec};
use crate::security::CredentialStore;
use crate::ssh::tunnel::SshTunnelStatus;
use crate::storage::history::{QueryHistoryEntry, QueryHistoryRepository};
use crate::storage::profiles::{ConnectionProfile, ProfileRepository};
use crate::storage::scripts::{SavedScriptsRepository, SavedSqlScript};
use crate::storage::{AppSettings, LocalStorage, WorkspaceLayoutState};

pub struct AppState {
    pub registry: RwLock<DriverRegistry>,
    pub storage: LocalStorage,
    pub profiles: ProfileRepository,
    pub history: QueryHistoryRepository,
    pub scripts: SavedScriptsRepository,
    pub connections: ConnectionManager,
    pub query_engine: QueryEngine,
    pub metadata_cache: MetadataCache,
    pub credentials: Arc<dyn CredentialStore>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
    pub arch: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveConnectionRequest {
    pub profile: ConnectionProfile,
    pub password: Option<String>,
    pub clear_saved_password: Option<bool>,
    pub ssh_password: Option<String>,
    pub ssh_passphrase: Option<String>,
}

#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Universal DB Studio".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[tauri::command]
pub fn get_supported_drivers(
    state: State<'_, AppState>,
) -> Result<Vec<EngineCapabilities>, AppError> {
    let registry = state
        .registry
        .read()
        .map_err(|_| AppError::Internal("Driver registry lock poisoned".to_string()))?;
    Ok(registry.list_capabilities())
}

#[tauri::command]
pub fn load_settings(state: State<'_, AppState>) -> Result<AppSettings, AppError> {
    state.storage.load_settings()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<(), AppError> {
    if settings.default_page_size == 0 || settings.default_page_size > 10_000 {
        return Err(AppError::Validation(
            "Default page size must be between 1 and 10,000".to_string(),
        ));
    }
    if settings.query_timeout_secs == 0 {
        return Err(AppError::Validation(
            "Query timeout must be at least 1 second".to_string(),
        ));
    }
    state.storage.save_settings(&settings)
}

#[tauri::command]
pub fn load_workspace_state(state: State<'_, AppState>) -> Result<WorkspaceLayoutState, AppError> {
    state.storage.load_workspace()
}

#[tauri::command]
pub fn save_workspace_state(
    state: State<'_, AppState>,
    workspace: WorkspaceLayoutState,
) -> Result<(), AppError> {
    state.storage.save_workspace(&workspace)
}

#[tauri::command]
pub async fn list_connections(
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionProfile>, AppError> {
    state.profiles.list().await
}

#[tauri::command]
pub async fn save_connection(
    state: State<'_, AppState>,
    request: SaveConnectionRequest,
) -> Result<ConnectionProfile, AppError> {
    let mut profile = request.profile;
    if profile.name.trim().is_empty() {
        return Err(AppError::Validation(
            "Connection name is required".to_string(),
        ));
    }
    if profile.id.trim().is_empty() {
        profile.id = Uuid::new_v4().to_string();
    }

    if request.clear_saved_password.unwrap_or(false) {
        state.credentials.delete_secret(&profile.id, "password")?;
        profile.has_saved_password = false;
    } else if let Some(password) = request.password.as_deref() {
        if !password.is_empty() {
            state
                .credentials
                .set_secret(&profile.id, "password", password)?;
            profile.has_saved_password = true;
        }
    }

    if let Some(ssh) = profile.ssh_tunnel.as_mut() {
        if let Some(ssh_pw) = request.ssh_password.as_deref() {
            if !ssh_pw.is_empty() {
                state
                    .credentials
                    .set_secret(&profile.id, "ssh_password", ssh_pw)?;
                ssh.has_saved_password = true;
            }
        }
        if let Some(passphrase) = request.ssh_passphrase.as_deref() {
            if !passphrase.is_empty() {
                state
                    .credentials
                    .set_secret(&profile.id, "ssh_passphrase", passphrase)?;
                ssh.has_saved_passphrase = true;
            }
        }
    }

    state.profiles.upsert(&profile).await?;
    Ok(profile)
}

#[tauri::command]
pub async fn delete_connection(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), AppError> {
    state.connections.disconnect(&connection_id).await?;
    state
        .credentials
        .delete_secret(&connection_id, "password")?;
    state
        .credentials
        .delete_secret(&connection_id, "ssh_password")?;
    state
        .credentials
        .delete_secret(&connection_id, "ssh_passphrase")?;
    state.profiles.delete(&connection_id).await
}

#[tauri::command]
pub async fn duplicate_connection(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<ConnectionProfile, AppError> {
    let mut profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;

    profile.id = Uuid::new_v4().to_string();
    profile.name = format!("{} (Copy)", profile.name);
    profile.has_saved_password = false;
    if let Some(ssh) = profile.ssh_tunnel.as_mut() {
        ssh.has_saved_password = false;
        ssh.has_saved_passphrase = false;
    }
    state.profiles.upsert(&profile).await?;
    Ok(profile)
}

#[tauri::command]
pub async fn test_connection(
    state: State<'_, AppState>,
    profile: ConnectionProfile,
    password: Option<String>,
    ssh_password: Option<String>,
    ssh_passphrase: Option<String>,
) -> Result<ConnectionTestResult, AppError> {
    let resolved_password = match password {
        Some(p) if !p.is_empty() => Some(p),
        _ if !profile.id.is_empty() && profile.has_saved_password => {
            state.credentials.get_secret(&profile.id, "password")?
        }
        _ => None,
    };

    let resolved_ssh_password = match ssh_password {
        Some(p) if !p.is_empty() => Some(p),
        _ if !profile.id.is_empty()
            && profile
                .ssh_tunnel
                .as_ref()
                .is_some_and(|s| s.has_saved_password) =>
        {
            state.credentials.get_secret(&profile.id, "ssh_password")?
        }
        _ => None,
    };

    let resolved_ssh_passphrase = match ssh_passphrase {
        Some(p) if !p.is_empty() => Some(p),
        _ if !profile.id.is_empty()
            && profile
                .ssh_tunnel
                .as_ref()
                .is_some_and(|s| s.has_saved_passphrase) =>
        {
            state
                .credentials
                .get_secret(&profile.id, "ssh_passphrase")?
        }
        _ => None,
    };

    state
        .connections
        .test_connection(
            &profile.to_params(),
            resolved_password.as_deref(),
            profile.ssh_tunnel.as_ref(),
            resolved_ssh_password.as_deref(),
            resolved_ssh_passphrase.as_deref(),
        )
        .await
}

#[tauri::command]
pub async fn connect_database(
    state: State<'_, AppState>,
    connection_id: String,
    password_override: Option<String>,
) -> Result<ConnectionRuntimeStatus, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;

    let password = match password_override {
        Some(p) if !p.is_empty() => Some(p),
        _ => state.credentials.get_secret(&connection_id, "password")?,
    };
    let ssh_password = state
        .credentials
        .get_secret(&connection_id, "ssh_password")?;
    let ssh_passphrase = state
        .credentials
        .get_secret(&connection_id, "ssh_passphrase")?;

    state
        .connections
        .connect(
            &profile.to_params(),
            password.as_deref(),
            profile.ssh_tunnel.as_ref(),
            ssh_password.as_deref(),
            ssh_passphrase.as_deref(),
        )
        .await
}

#[tauri::command]
pub async fn disconnect_database(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), AppError> {
    state.connections.disconnect(&connection_id).await?;
    state
        .metadata_cache
        .invalidate_connection(&connection_id)
        .await;
    Ok(())
}

#[tauri::command]
pub async fn list_connection_statuses(
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionRuntimeStatus>, AppError> {
    Ok(state.connections.list_statuses().await)
}

#[tauri::command]
pub fn trust_ssh_host_key(
    state: State<'_, AppState>,
    host: String,
    port: u16,
    openssh_key: String,
) -> Result<(), AppError> {
    state
        .connections
        .tunnels
        .known_hosts_store()
        .trust_host_key(&host, port, &openssh_key)
}

#[tauri::command]
pub async fn list_ssh_tunnels(
    state: State<'_, AppState>,
) -> Result<Vec<SshTunnelStatus>, AppError> {
    Ok(state.connections.tunnels.list_statuses().await)
}

#[tauri::command]
pub async fn list_databases(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<DatabaseInfo>, AppError> {
    if let Some(cached) = state.metadata_cache.get_databases(&connection_id).await {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_databases(&pool).await?;
    state
        .metadata_cache
        .set_databases(&connection_id, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn list_schemas(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<SchemaInfo>, AppError> {
    if let Some(cached) = state.metadata_cache.get_schemas(&connection_id).await {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_schemas(&pool).await?;
    state
        .metadata_cache
        .set_schemas(&connection_id, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn list_relations(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> Result<Vec<RelationInfo>, AppError> {
    if let Some(cached) = state
        .metadata_cache
        .get_relations(&connection_id, &schema)
        .await
    {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_relations(&pool, &schema).await?;
    state
        .metadata_cache
        .set_relations(&connection_id, &schema, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn get_table_details(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
) -> Result<TableDetails, AppError> {
    if let Some(cached) = state
        .metadata_cache
        .get_table_details(&connection_id, &schema, &table)
        .await
    {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_table_details(&pool, &schema, &table).await?;
    state
        .metadata_cache
        .set_table_details(&connection_id, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn list_routines(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> Result<Vec<RoutineInfo>, AppError> {
    if let Some(cached) = state
        .metadata_cache
        .get_routines(&connection_id, &schema)
        .await
    {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_routines(&pool, &schema).await?;
    state
        .metadata_cache
        .set_routines(&connection_id, &schema, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn list_sequences(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> Result<Vec<SequenceInfo>, AppError> {
    if let Some(cached) = state
        .metadata_cache
        .get_sequences(&connection_id, &schema)
        .await
    {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_sequences(&pool, &schema).await?;
    state
        .metadata_cache
        .set_sequences(&connection_id, &schema, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn list_types(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> Result<Vec<TypeInfo>, AppError> {
    if let Some(cached) = state
        .metadata_cache
        .get_types(&connection_id, &schema)
        .await
    {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_types(&pool, &schema).await?;
    state
        .metadata_cache
        .set_types(&connection_id, &schema, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn list_extensions(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<ExtensionInfo>, AppError> {
    if let Some(cached) = state.metadata_cache.get_extensions(&connection_id).await {
        return Ok(cached);
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    let data = pg_meta::fetch_extensions(&pool).await?;
    state
        .metadata_cache
        .set_extensions(&connection_id, data.clone())
        .await;
    Ok(data)
}

#[tauri::command]
pub async fn refresh_metadata(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), AppError> {
    state
        .metadata_cache
        .invalidate_connection(&connection_id)
        .await;
    Ok(())
}

#[tauri::command]
pub async fn execute_query(
    state: State<'_, AppState>,
    connection_id: String,
    query_id: String,
    sql: String,
    max_rows: Option<usize>,
) -> Result<QueryExecutionResult, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let settings = state.storage.load_settings()?;
    let pool = state.connections.get_pool(&connection_id).await?;
    let cap = max_rows
        .unwrap_or(settings.default_page_size as usize)
        .max(1);

    let res = state
        .query_engine
        .execute_postgres(QueryExecutionRequest {
            pool: &pool,
            connection_id: &connection_id,
            query_id: &query_id,
            sql: &sql,
            max_rows: cap,
            timeout_secs: settings.query_timeout_secs,
            read_only: profile.read_only,
        })
        .await;

    if settings.save_query_history {
        let now = chrono::Utc::now().to_rfc3339();
        let entry = match &res {
            Ok(ok) => QueryHistoryEntry {
                id: Uuid::new_v4().to_string(),
                connection_id: connection_id.clone(),
                connection_name: profile.name.clone(),
                sql_text: sql.clone(),
                status: "success".to_string(),
                duration_ms: ok.duration_ms as i64,
                row_count: ok.row_count as i64,
                error_message: None,
                executed_at: now,
            },
            Err(err) => QueryHistoryEntry {
                id: Uuid::new_v4().to_string(),
                connection_id: connection_id.clone(),
                connection_name: profile.name.clone(),
                sql_text: sql.clone(),
                status: "error".to_string(),
                duration_ms: 0,
                row_count: 0,
                error_message: Some(err.to_string()),
                executed_at: now,
            },
        };
        let _ = state.history.record(&entry).await;
    }

    res
}

#[tauri::command]
pub async fn cancel_query(
    state: State<'_, AppState>,
    connection_id: String,
    query_id: String,
) -> Result<bool, AppError> {
    let pool = state.connections.get_pool(&connection_id).await?;
    state.query_engine.cancel_query(&pool, &query_id).await
}

#[tauri::command]
pub async fn list_query_history(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<QueryHistoryEntry>, AppError> {
    state.history.list(limit.unwrap_or(100)).await
}

#[tauri::command]
pub async fn clear_query_history(state: State<'_, AppState>) -> Result<(), AppError> {
    state.history.clear().await
}

#[tauri::command]
pub async fn browse_table_data(
    state: State<'_, AppState>,
    connection_id: String,
    params: BrowseTableParams,
) -> Result<TableBrowseResult, AppError> {
    let pool = state.connections.get_pool(&connection_id).await?;
    data::browse_table(&pool, &params).await
}

#[tauri::command]
pub async fn commit_table_changes(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
    changes: Vec<TableRowChange>,
) -> Result<CommitChangesResult, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let pool = state.connections.get_pool(&connection_id).await?;
    data::commit_table_changes(&pool, &schema, &table, &changes, profile.read_only).await
}

#[tauri::command]
pub fn preview_create_table_ddl(spec: TableDesignSpec) -> Result<String, AppError> {
    schema::generate_create_table_ddl(&spec)
}

#[tauri::command]
pub fn preview_alter_table_ddl(
    schema_name: String,
    table_name: String,
    ops: Vec<AlterTableOp>,
) -> Result<String, AppError> {
    schema::generate_alter_table_ddl(&schema_name, &table_name, &ops)
}

#[tauri::command]
pub async fn execute_schema_ddl(
    state: State<'_, AppState>,
    connection_id: String,
    ddl: String,
) -> Result<(), AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let pool = state.connections.get_pool(&connection_id).await?;
    schema::execute_ddl(&pool, &ddl, profile.read_only).await?;
    state
        .metadata_cache
        .invalidate_connection(&connection_id)
        .await;
    Ok(())
}

#[tauri::command]
pub fn export_query_results(
    columns: Vec<QueryColumn>,
    rows: Vec<Vec<serde_json::Value>>,
    options: ExportOptions,
) -> Result<ExportResult, AppError> {
    export::export_rows(&columns, &rows, &options)
}

#[tauri::command]
pub fn preview_import_csv(
    file_path: String,
    delimiter: Option<String>,
) -> Result<ImportPreview, AppError> {
    let delim = delimiter
        .as_deref()
        .and_then(|s| s.bytes().next())
        .unwrap_or(b',');
    export::preview_import_csv(&file_path, delim)
}

#[tauri::command]
pub async fn import_csv_into_table(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
    file_path: String,
    delimiter: Option<String>,
    column_mapping: std::collections::HashMap<String, String>,
) -> Result<ImportResult, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let pool = state.connections.get_pool(&connection_id).await?;
    let delim = delimiter
        .as_deref()
        .and_then(|s| s.bytes().next())
        .unwrap_or(b',');
    export::import_csv_into_table(
        &pool,
        &schema,
        &table,
        &file_path,
        delim,
        &column_mapping,
        profile.read_only,
    )
    .await
}

#[tauri::command]
pub async fn detect_pg_tools() -> Vec<PgToolInfo> {
    backup::detect_pg_tools().await
}

#[tauri::command]
pub async fn run_database_backup(
    state: State<'_, AppState>,
    connection_id: String,
    request: BackupRequest,
) -> Result<BackupProcessResult, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let password = state.credentials.get_secret(&connection_id, "password")?;
    let mut params = profile.to_params();
    if let Some(local_port) = state.connections.get_ssh_local_port(&connection_id).await {
        params.host = "127.0.0.1".to_string();
        params.port = local_port;
    }
    backup::run_backup(&params, password.as_deref(), &request).await
}

#[tauri::command]
pub async fn run_database_restore(
    state: State<'_, AppState>,
    connection_id: String,
    request: RestoreRequest,
) -> Result<BackupProcessResult, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let password = state.credentials.get_secret(&connection_id, "password")?;
    let mut params = profile.to_params();
    if let Some(local_port) = state.connections.get_ssh_local_port(&connection_id).await {
        params.host = "127.0.0.1".to_string();
        params.port = local_port;
    }
    backup::run_restore(&params, password.as_deref(), &request).await
}

#[tauri::command]
pub async fn get_admin_snapshot(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<AdminSnapshot, AppError> {
    let pool = state.connections.get_pool(&connection_id).await?;
    admin::fetch_admin_snapshot(&pool).await
}

#[tauri::command]
pub async fn admin_cancel_backend(
    state: State<'_, AppState>,
    connection_id: String,
    pid: i32,
) -> Result<bool, AppError> {
    let pool = state.connections.get_pool(&connection_id).await?;
    admin::cancel_backend(&pool, pid).await
}

#[tauri::command]
pub async fn admin_terminate_backend(
    state: State<'_, AppState>,
    connection_id: String,
    pid: i32,
) -> Result<bool, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    if profile.read_only {
        return Err(AppError::Validation(
            "Session is read-only. Terminating sessions is disabled.".to_string(),
        ));
    }
    let pool = state.connections.get_pool(&connection_id).await?;
    admin::terminate_backend(&pool, pid).await
}

#[tauri::command]
pub async fn list_saved_scripts(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<SavedSqlScript>, AppError> {
    state.scripts.list_for_connection(&connection_id).await
}

#[tauri::command]
pub async fn save_sql_script(
    state: State<'_, AppState>,
    id: Option<String>,
    connection_id: String,
    title: String,
    sql_text: String,
) -> Result<SavedSqlScript, AppError> {
    if title.trim().is_empty() {
        return Err(AppError::Validation("Script title is required".to_string()));
    }
    let script = SavedSqlScript {
        id: id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        connection_id,
        title: title.trim().to_string(),
        sql_text,
        updated_at: chrono::Utc::now().to_rfc3339(),
    };
    state.scripts.upsert(&script).await?;
    Ok(script)
}

#[tauri::command]
pub async fn rename_sql_script(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<(), AppError> {
    state.scripts.rename(&id, &title).await
}

#[tauri::command]
pub async fn delete_sql_script(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.scripts.delete(&id).await
}

#[tauri::command]
pub async fn switch_database(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
) -> Result<ConnectionRuntimeStatus, AppError> {
    let profile = state
        .profiles
        .get(&connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let password = state.credentials.get_secret(&connection_id, "password")?;
    let status = state
        .connections
        .switch_database(&profile.to_params(), password.as_deref(), &database)
        .await?;
    state
        .metadata_cache
        .invalidate_connection(&connection_id)
        .await;
    Ok(status)
}
