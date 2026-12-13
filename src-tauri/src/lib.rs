pub mod admin;
pub mod backup;
pub mod commands;
pub mod compare;
pub mod connection;
pub mod data;
pub mod database;
pub mod error;
pub mod export;
pub mod metadata;
pub mod query;
pub mod schema;
pub mod security;
pub mod ssh;
pub mod storage;

use std::sync::{Arc, RwLock};
use tauri::Manager;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

use commands::AppState;
use compare::data_diff::CompareCancelRegistry;
use compare::CompareRepository;
use connection::ConnectionManager;
use database::postgres::PostgresAdapter;
use database::registry::DriverRegistry;
use metadata::cache::MetadataCache;
use query::QueryEngine;
use security::OsKeychainStore;
use storage::history::QueryHistoryRepository;
use storage::profiles::ProfileRepository;
use storage::scripts::SavedScriptsRepository;
use storage::LocalStorage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::registry()
        .with(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("universal_db_studio=info")),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("resolve Tauri app data directory");
            let storage = LocalStorage::new(data_dir.clone()).expect("initialize local storage");
            let profiles = tauri::async_runtime::block_on(ProfileRepository::connect(
                &data_dir.join("metadata.db"),
            ))
            .expect("initialize SQLite metadata repository");
            let history = tauri::async_runtime::block_on(QueryHistoryRepository::connect(
                &data_dir.join("metadata.db"),
            ))
            .expect("initialize SQLite query history repository");
            let scripts = tauri::async_runtime::block_on(SavedScriptsRepository::connect(
                &data_dir.join("metadata.db"),
            ))
            .expect("initialize SQLite saved scripts repository");
            let compare_repo = tauri::async_runtime::block_on(CompareRepository::connect(
                &data_dir.join("metadata.db"),
            ))
            .expect("initialize SQLite compare repository");

            let mut registry = DriverRegistry::new();
            registry.register(Arc::new(PostgresAdapter));

            app.manage(AppState {
                registry: RwLock::new(registry),
                storage,
                profiles,
                history,
                scripts,
                compare_repo,
                compare_cancel: CompareCancelRegistry::default(),
                connections: ConnectionManager::new(data_dir),
                query_engine: QueryEngine::new(),
                metadata_cache: MetadataCache::default(),
                credentials: Arc::new(OsKeychainStore),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::get_supported_drivers,
            commands::load_settings,
            commands::save_settings,
            commands::load_workspace_state,
            commands::save_workspace_state,
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::duplicate_connection,
            commands::test_connection,
            commands::connect_database,
            commands::disconnect_database,
            commands::list_connection_statuses,
            commands::trust_ssh_host_key,
            commands::list_ssh_tunnels,
            commands::list_databases,
            commands::list_schemas,
            commands::list_relations,
            commands::get_table_details,
            commands::list_routines,
            commands::list_sequences,
            commands::list_types,
            commands::list_extensions,
            commands::refresh_metadata,
            commands::execute_query,
            commands::cancel_query,
            commands::list_query_history,
            commands::clear_query_history,
            commands::browse_table_data,
            commands::commit_table_changes,
            commands::preview_create_table_ddl,
            commands::preview_alter_table_ddl,
            commands::execute_schema_ddl,
            commands::export_query_results,
            commands::preview_import_csv,
            commands::import_csv_into_table,
            commands::detect_pg_tools,
            commands::run_database_backup,
            commands::run_database_restore,
            commands::get_admin_snapshot,
            commands::admin_cancel_backend,
            commands::admin_terminate_backend,
            commands::list_saved_scripts,
            commands::save_sql_script,
            commands::rename_sql_script,
            commands::delete_sql_script,
            commands::switch_database,
            commands::compare_schemas_cmd,
            commands::compare_data_cmd,
            commands::cancel_data_compare_cmd,
            commands::generate_data_sync_sql_cmd,
            commands::build_deployment_plan_cmd,
            commands::validate_deployment_plan_cmd,
            commands::execute_deployment_plan_cmd,
            commands::list_migration_history_cmd,
            commands::list_compare_profiles_cmd,
            commands::save_compare_profile_cmd,
            commands::delete_compare_profile_cmd,
            commands::list_deployment_plans_cmd,
            commands::save_deployment_plan_cmd,
            commands::delete_deployment_plan_cmd,
            commands::export_deployment_report_cmd,
            commands::export_deployment_package_cmd,
            commands::get_schema_erd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Universal DB Studio");
}
