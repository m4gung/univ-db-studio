use serde::{Deserialize, Serialize};
use sqlx::postgres::PgPool;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::database::postgres::PostgresAdapter;
use crate::database::traits::{ConnectionParams, ConnectionTestResult, DatabaseAdapter};
use crate::error::AppError;
use crate::ssh::tunnel::{SshTunnelConfig, SshTunnelManager};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionState {
    Disconnected,
    Connecting,
    Connected,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionRuntimeStatus {
    pub connection_id: String,
    pub state: ConnectionState,
    pub server_version: Option<String>,
    pub active_database: String,
    pub read_only: bool,
    pub ssh_local_port: Option<u16>,
    pub error_message: Option<String>,
}

struct ActiveConnection {
    pool: PgPool,
    status: ConnectionRuntimeStatus,
}

/// Manages multiple simultaneous database connections and binds SSH tunnel lifecycles.
pub struct ConnectionManager {
    active: RwLock<HashMap<String, ActiveConnection>>,
    pub tunnels: Arc<SshTunnelManager>,
}

impl ConnectionManager {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            active: RwLock::new(HashMap::new()),
            tunnels: Arc::new(SshTunnelManager::new(app_data_dir)),
        }
    }

    pub async fn connect(
        &self,
        params: &ConnectionParams,
        password: Option<&str>,
        ssh_tunnel: Option<&SshTunnelConfig>,
        ssh_password: Option<&str>,
        ssh_passphrase: Option<&str>,
    ) -> Result<ConnectionRuntimeStatus, AppError> {
        let mut effective_params = params.clone();
        let mut ssh_local_port = None;

        if let Some(tunnel_cfg) = ssh_tunnel.filter(|t| t.enabled) {
            let local_port = self
                .tunnels
                .open_tunnel(
                    &params.id,
                    tunnel_cfg,
                    &params.host,
                    params.port,
                    ssh_password,
                    ssh_passphrase,
                )
                .await?;
            effective_params.host = "127.0.0.1".to_string();
            effective_params.port = local_port;
            ssh_local_port = Some(local_port);
        }

        let pool = match PostgresAdapter::connect_pool(&effective_params, password).await {
            Ok(pool) => pool,
            Err(err) => {
                if ssh_local_port.is_some() {
                    self.tunnels.close_tunnel(&params.id).await;
                }
                return Err(err);
            }
        };

        let row: (String,) = match sqlx::query_as("SELECT version()").fetch_one(&pool).await {
            Ok(row) => row,
            Err(err) => {
                pool.close().await;
                if ssh_local_port.is_some() {
                    self.tunnels.close_tunnel(&params.id).await;
                }
                return Err(AppError::Validation(format!(
                    "Handshake query failed: {err}"
                )));
            }
        };

        let status = ConnectionRuntimeStatus {
            connection_id: params.id.clone(),
            state: ConnectionState::Connected,
            server_version: Some(row.0),
            active_database: params.database.clone(),
            read_only: params.read_only,
            ssh_local_port,
            error_message: None,
        };

        let mut guard = self.active.write().await;
        if let Some(previous) = guard.remove(&params.id) {
            previous.pool.close().await;
        }
        guard.insert(
            params.id.clone(),
            ActiveConnection {
                pool,
                status: status.clone(),
            },
        );

        Ok(status)
    }

    pub async fn disconnect(&self, connection_id: &str) -> Result<(), AppError> {
        let removed = {
            let mut guard = self.active.write().await;
            guard.remove(connection_id)
        };
        if let Some(conn) = removed {
            conn.pool.close().await;
        }
        self.tunnels.close_tunnel(connection_id).await;
        Ok(())
    }

    pub async fn get_pool(&self, connection_id: &str) -> Result<PgPool, AppError> {
        let guard = self.active.read().await;
        guard
            .get(connection_id)
            .map(|c| c.pool.clone())
            .ok_or_else(|| AppError::NotFound(format!("Connection {connection_id} is not active")))
    }

    pub async fn list_statuses(&self) -> Vec<ConnectionRuntimeStatus> {
        let guard = self.active.read().await;
        guard.values().map(|c| c.status.clone()).collect()
    }

    pub async fn get_ssh_local_port(&self, connection_id: &str) -> Option<u16> {
        let guard = self.active.read().await;
        guard
            .get(connection_id)
            .and_then(|c| c.status.ssh_local_port)
    }

    pub async fn switch_database(
        &self,
        params: &ConnectionParams,
        password: Option<&str>,
        target_database: &str,
    ) -> Result<ConnectionRuntimeStatus, AppError> {
        let mut effective = params.clone();
        effective.database = target_database.trim().to_string();

        let ssh_local_port = self.get_ssh_local_port(&params.id).await;
        if let Some(local_port) = ssh_local_port {
            effective.host = "127.0.0.1".to_string();
            effective.port = local_port;
        }

        let pool = PostgresAdapter::connect_pool(&effective, password).await?;
        let row: (String,) = sqlx::query_as("SELECT version()")
            .fetch_one(&pool)
            .await
            .map_err(|e| AppError::Validation(format!("Handshake query failed: {e}")))?;

        let status = ConnectionRuntimeStatus {
            connection_id: params.id.clone(),
            state: ConnectionState::Connected,
            server_version: Some(row.0),
            active_database: effective.database.clone(),
            read_only: params.read_only,
            ssh_local_port,
            error_message: None,
        };

        let previous = {
            let mut guard = self.active.write().await;
            guard.insert(
                params.id.clone(),
                ActiveConnection {
                    pool,
                    status: status.clone(),
                },
            )
        };
        if let Some(prev) = previous {
            prev.pool.close().await;
        }

        Ok(status)
    }

    pub async fn test_connection(
        &self,
        params: &ConnectionParams,
        password: Option<&str>,
        ssh_tunnel: Option<&SshTunnelConfig>,
        ssh_password: Option<&str>,
        ssh_passphrase: Option<&str>,
    ) -> Result<ConnectionTestResult, AppError> {
        let mut effective_params = params.clone();
        let temp_tunnel_id = format!("test-{}", Uuid::new_v4());
        let mut opened_tunnel = false;

        if let Some(tunnel_cfg) = ssh_tunnel.filter(|t| t.enabled) {
            let local_port = self
                .tunnels
                .open_tunnel(
                    &temp_tunnel_id,
                    tunnel_cfg,
                    &params.host,
                    params.port,
                    ssh_password,
                    ssh_passphrase,
                )
                .await?;
            effective_params.host = "127.0.0.1".to_string();
            effective_params.port = local_port;
            opened_tunnel = true;
        }

        let adapter = PostgresAdapter;
        let result = adapter.test_connection(&effective_params, password).await;

        if opened_tunnel {
            self.tunnels.close_tunnel(&temp_tunnel_id).await;
        }

        result
    }
}
