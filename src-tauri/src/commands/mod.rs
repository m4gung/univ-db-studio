use serde::{Deserialize, Serialize};
use std::sync::{Arc, RwLock};
use tauri::State;
use uuid::Uuid;

use crate::admin::{self, AdminSnapshot};
use crate::backup::{self, BackupProcessResult, BackupRequest, PgToolInfo, RestoreRequest};
use crate::compare::data_diff::{
    self, CompareCancelRegistry, DataCompareRequest, DataComparisonResult, DataSyncMode,
    TableDataDiffResult,
};
use crate::compare::deploy::{
    self, DeploymentOperation, DeploymentPlan, DeploymentReport, ExecuteDeploymentRequest,
    MigrationHistoryRecord, PreDeploymentValidationResult,
};
use crate::compare::introspect;
use crate::compare::schema_diff::{self, SchemaComparisonResult, SchemaDiffItem};
use crate::compare::{
    detect_environment_tier, CompareEndpoint, CompareProfile, CompareRepository,
    SavedDeploymentPlanRecord,
};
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
    DatabaseInfo, ExtensionInfo, RelationInfo, RoutineInfo, SchemaErdGraph, SchemaInfo,
    SequenceInfo, TableDetails, TypeInfo,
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
    pub compare_repo: CompareRepository,
    pub compare_cancel: CompareCancelRegistry,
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

async fn resolve_endpoint(
    state: &AppState,
    connection_id: &str,
    schema: &str,
) -> Result<CompareEndpoint, AppError> {
    let profile = state
        .profiles
        .get(connection_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} not found")))?;
    let statuses = state.connections.list_statuses().await;
    let runtime = statuses
        .into_iter()
        .find(|s| s.connection_id == connection_id);
    let active_db = runtime
        .as_ref()
        .map(|s| s.active_database.clone())
        .unwrap_or_else(|| profile.database.clone());
    let server_version = runtime.and_then(|s| s.server_version);
    let environment = detect_environment_tier(
        &profile.name,
        &profile.host,
        &profile.tags,
        profile.read_only,
    );

    Ok(CompareEndpoint {
        connection_id: profile.id,
        connection_name: profile.name,
        database: active_db,
        schema: schema.to_string(),
        environment,
        server_version,
        host: profile.host,
        port: profile.port,
        read_only: profile.read_only,
    })
}

#[tauri::command]
pub async fn compare_schemas_cmd(
    state: State<'_, AppState>,
    source_connection_id: String,
    source_schema: String,
    target_connection_id: String,
    target_schema: String,
) -> Result<(CompareEndpoint, CompareEndpoint, SchemaComparisonResult), AppError> {
    let source_pool = state.connections.get_pool(&source_connection_id).await?;
    let target_pool = state.connections.get_pool(&target_connection_id).await?;
    let src_endpoint = resolve_endpoint(&state, &source_connection_id, &source_schema).await?;
    let tgt_endpoint = resolve_endpoint(&state, &target_connection_id, &target_schema).await?;

    let src_snap = introspect::introspect_schema(&source_pool, &source_schema).await?;
    let tgt_snap = introspect::introspect_schema(&target_pool, &target_schema).await?;
    let result = schema_diff::compare_schemas(&src_snap, &tgt_snap);

    Ok((src_endpoint, tgt_endpoint, result))
}

#[tauri::command]
pub async fn compare_data_cmd(
    state: State<'_, AppState>,
    request: DataCompareRequest,
) -> Result<DataComparisonResult, AppError> {
    let source_pool = state
        .connections
        .get_pool(&request.source_connection_id)
        .await?;
    let target_pool = state
        .connections
        .get_pool(&request.target_connection_id)
        .await?;
    let job_id = request
        .job_id
        .clone()
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let flag = state.compare_cancel.register(&job_id).await;
    let res =
        data_diff::compare_table_data(&source_pool, &target_pool, &request, Some(&flag)).await;
    state.compare_cancel.finish(&job_id).await;
    res
}

#[tauri::command]
pub async fn cancel_data_compare_cmd(
    state: State<'_, AppState>,
    job_id: String,
) -> Result<bool, AppError> {
    Ok(state.compare_cancel.cancel(&job_id).await)
}

#[tauri::command]
pub fn generate_data_sync_sql_cmd(
    target_schema: String,
    table_result: TableDataDiffResult,
    mode: DataSyncMode,
    selected_diff_ids: Vec<String>,
    allow_delete: bool,
) -> Vec<String> {
    data_diff::generate_data_sync_sql(
        &target_schema,
        &table_result,
        mode,
        &selected_diff_ids,
        allow_delete,
    )
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn build_deployment_plan_cmd(
    state: State<'_, AppState>,
    name: String,
    stage: String,
    promoted_from_plan_id: Option<String>,
    source_connection_id: String,
    source_schema: String,
    target_connection_id: String,
    target_schema: String,
    migration_tracking_schema: String,
    target_fingerprint_at_plan: String,
    selected_schema_items: Vec<SchemaDiffItem>,
    data_operations: Vec<DeploymentOperation>,
) -> Result<DeploymentPlan, AppError> {
    let source = resolve_endpoint(&state, &source_connection_id, &source_schema).await?;
    let target = resolve_endpoint(&state, &target_connection_id, &target_schema).await?;

    let mut operations = Vec::new();
    let mut order = 1usize;
    for item in selected_schema_items {
        if item.migration_sql.is_empty() {
            continue;
        }
        operations.push(DeploymentOperation {
            id: item.id,
            order,
            category: "schema".to_string(),
            object_type: item.object_type,
            object_name: item.object_name,
            sql_statements: item.migration_sql,
            rollback_sql: item.rollback_sql,
            rollback_note: item.rollback_note,
            is_destructive: item.is_destructive,
            cannot_run_in_tx: item.cannot_run_in_tx,
            reversible: item.reversible,
            estimated_affected_rows: None,
            warnings: item.warnings,
            enabled: true,
        });
        order += 1;
    }

    for mut dop in data_operations {
        dop.order = order;
        operations.push(dop);
        order += 1;
    }

    let mut plan = DeploymentPlan {
        id: Uuid::new_v4().to_string(),
        name: if name.trim().is_empty() {
            format!("Migration {} -> {}", source.database, target.database)
        } else {
            name.trim().to_string()
        },
        stage,
        promoted_from_plan_id,
        source,
        target,
        migration_tracking_schema: if migration_tracking_schema.trim().is_empty() {
            "public".to_string()
        } else {
            migration_tracking_schema
        },
        target_fingerprint_at_plan,
        migration_checksum: String::new(),
        sql_checksum: String::new(),
        transaction_strategy: "single_transaction".to_string(),
        lock_timeout_ms: 5000,
        statement_timeout_ms: 30000,
        operations,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    deploy::recompute_plan_checksums(&mut plan);
    Ok(plan)
}

#[tauri::command]
pub async fn validate_deployment_plan_cmd(
    state: State<'_, AppState>,
    mut plan: DeploymentPlan,
) -> Result<PreDeploymentValidationResult, AppError> {
    deploy::recompute_plan_checksums(&mut plan);
    let source_pool = state
        .connections
        .get_pool(&plan.source.connection_id)
        .await?;
    let target_pool = state
        .connections
        .get_pool(&plan.target.connection_id)
        .await?;
    deploy::validate_deployment_plan(&source_pool, &target_pool, &plan).await
}

#[tauri::command]
pub async fn execute_deployment_plan_cmd(
    state: State<'_, AppState>,
    mut request: ExecuteDeploymentRequest,
) -> Result<DeploymentReport, AppError> {
    deploy::recompute_plan_checksums(&mut request.plan);
    let source_pool = state
        .connections
        .get_pool(&request.plan.source.connection_id)
        .await?;
    let target_pool = state
        .connections
        .get_pool(&request.plan.target.connection_id)
        .await?;
    deploy::execute_deployment_plan(&source_pool, &target_pool, &request).await
}

#[tauri::command]
pub async fn list_migration_history_cmd(
    state: State<'_, AppState>,
    connection_id: String,
    tracking_schema: String,
) -> Result<Vec<MigrationHistoryRecord>, AppError> {
    let pool = state.connections.get_pool(&connection_id).await?;
    deploy::list_migration_history(&pool, &tracking_schema).await
}

#[tauri::command]
pub async fn list_compare_profiles_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<CompareProfile>, AppError> {
    state.compare_repo.list_profiles().await
}

#[tauri::command]
pub async fn save_compare_profile_cmd(
    state: State<'_, AppState>,
    profile: CompareProfile,
) -> Result<CompareProfile, AppError> {
    state.compare_repo.save_profile(&profile).await
}

#[tauri::command]
pub async fn delete_compare_profile_cmd(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    state.compare_repo.delete_profile(&id).await
}

#[tauri::command]
pub async fn list_deployment_plans_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<SavedDeploymentPlanRecord>, AppError> {
    state.compare_repo.list_plans().await
}

#[tauri::command]
pub async fn save_deployment_plan_cmd(
    state: State<'_, AppState>,
    record: SavedDeploymentPlanRecord,
) -> Result<SavedDeploymentPlanRecord, AppError> {
    state.compare_repo.save_plan(&record).await
}

#[tauri::command]
pub async fn delete_deployment_plan_cmd(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    state.compare_repo.delete_plan(&id).await
}

#[tauri::command]
pub async fn export_deployment_report_cmd(
    output_path: String,
    format: String,
    report: DeploymentReport,
) -> Result<(), AppError> {
    let content = match format.as_str() {
        "html" => deploy::render_report_html(&report),
        "json" => serde_json::to_string_pretty(&report)
            .map_err(|e| AppError::Internal(format!("Serialize report failed: {e}")))?,
        "sql" => format!(
            "-- Deployment Report: {} ({})\n-- Status: {}\n-- Rollback SQL:\n{}\n",
            report.deployment_name, report.deployment_id, report.status, report.rollback_sql_script
        ),
        _ => {
            return Err(AppError::Validation(format!(
                "Unsupported report format: {format}"
            )))
        }
    };
    tokio::fs::write(&output_path, content)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to write report: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn get_schema_erd(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> Result<SchemaErdGraph, AppError> {
    let pool = state.connections.get_pool(&connection_id).await?;
    pg_meta::fetch_schema_erd(&pool, &schema).await
}

#[tauri::command]
pub async fn export_deployment_package_cmd(
    output_dir: String,
    plan: DeploymentPlan,
    validation: Option<PreDeploymentValidationResult>,
) -> Result<Vec<String>, AppError> {
    let dir = std::path::PathBuf::from(&output_dir);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to create package directory: {e}")))?;

    let migration_sql: String = plan
        .operations
        .iter()
        .filter(|o| o.enabled)
        .flat_map(|o| {
            let mut block = vec![format!(
                "-- [{}] {} ({})",
                o.order, o.object_name, o.object_type
            )];
            block.extend(o.sql_statements.clone());
            block
        })
        .collect::<Vec<_>>()
        .join("\n");

    let rollback_sql: String = plan
        .operations
        .iter()
        .rev()
        .filter(|o| o.enabled && !o.rollback_sql.is_empty())
        .flat_map(|o| o.rollback_sql.clone())
        .collect::<Vec<_>>()
        .join("\n");

    // Sanitized manifest without credentials
    let manifest = serde_json::json!({
        "planId": plan.id,
        "name": plan.name,
        "stage": plan.stage,
        "promotedFromPlanId": plan.promoted_from_plan_id,
        "sourceDatabase": plan.source.database,
        "sourceSchema": plan.source.schema,
        "sourceEnvironment": plan.source.environment,
        "targetDatabase": plan.target.database,
        "targetSchema": plan.target.schema,
        "targetEnvironment": plan.target.environment,
        "migrationChecksum": plan.migration_checksum,
        "sqlChecksum": plan.sql_checksum,
        "transactionStrategy": plan.transaction_strategy,
        "createdAt": plan.created_at,
        "operationCount": plan.operations.iter().filter(|o| o.enabled).count(),
    });

    let instructions = format!(
        "# Deployment Package: {}\n\nStage: {}\nSource: {}.{}\nTarget: {}.{} ({})\nMigration Checksum: {}\n\n## Execution\n1. Take a pg_dump backup of target database '{}' before applying.\n2. Review 01_migration.sql.\n3. Apply in a maintenance window or via Universal DB Studio.\n",
        plan.name,
        plan.stage,
        plan.source.database,
        plan.source.schema,
        plan.target.database,
        plan.target.schema,
        plan.target.environment.as_str(),
        plan.migration_checksum,
        plan.target.database
    );

    let files = vec![
        ("01_migration.sql", migration_sql),
        ("02_rollback.sql", rollback_sql),
        (
            "manifest.json",
            serde_json::to_string_pretty(&manifest).unwrap_or_default(),
        ),
        (
            "validation.json",
            serde_json::to_string_pretty(&validation).unwrap_or_else(|_| "null".to_string()),
        ),
        ("README.md", instructions),
    ];

    let mut written = Vec::new();
    for (fname, body) in files {
        let path = dir.join(fname);
        tokio::fs::write(&path, body)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to write {fname}: {e}")))?;
        written.push(path.to_string_lossy().to_string());
    }
    Ok(written)
}
