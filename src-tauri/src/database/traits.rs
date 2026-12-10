use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::error::AppError;

/// Supported and planned database engines.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineType {
    Postgresql,
    Mysql,
    Mariadb,
    Sqlite,
    SqlServer,
    Oracle,
    Cockroachdb,
    Tidb,
    Mongodb,
    Redis,
    Elasticsearch,
}

impl EngineType {
    pub fn display_name(&self) -> &'static str {
        match self {
            Self::Postgresql => "PostgreSQL",
            Self::Mysql => "MySQL",
            Self::Mariadb => "MariaDB",
            Self::Sqlite => "SQLite",
            Self::SqlServer => "SQL Server",
            Self::Oracle => "Oracle",
            Self::Cockroachdb => "CockroachDB",
            Self::Tidb => "TiDB",
            Self::Mongodb => "MongoDB",
            Self::Redis => "Redis",
            Self::Elasticsearch => "Elasticsearch",
        }
    }

    pub fn default_port(&self) -> u16 {
        match self {
            Self::Postgresql | Self::Cockroachdb => 5432,
            Self::Mysql | Self::Mariadb => 3306,
            Self::Tidb => 4000,
            Self::Sqlite => 0,
            Self::SqlServer => 1433,
            Self::Oracle => 1521,
            Self::Mongodb => 27017,
            Self::Redis => 6379,
            Self::Elasticsearch => 9200,
        }
    }
}

/// Distinguishes SQL engines from document/key-value engines so UI never forces
/// non-relational databases into a SQL-only workflow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueryModel {
    Sql,
    Document,
    KeyValue,
    Search,
}

/// Capability flags exposed by each database adapter.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineCapabilities {
    pub engine: EngineType,
    pub display_name: String,
    pub default_port: u16,
    pub query_model: QueryModel,
    pub implemented: bool,
    pub supports_databases: bool,
    pub supports_schemas: bool,
    pub supports_transactions: bool,
    pub supports_explain: bool,
    pub supports_ssl: bool,
    pub supports_ssh_tunnel: bool,
    pub supports_native_backup: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SslMode {
    Disable,
    #[default]
    Prefer,
    Require,
    VerifyCa,
    VerifyFull,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionParams {
    pub id: String,
    pub name: String,
    pub engine: EngineType,
    pub host: String,
    pub port: u16,
    pub database: String,
    pub username: String,
    pub ssl_mode: SslMode,
    pub connect_timeout_secs: u64,
    pub application_name: String,
    pub read_only: bool,
    pub extra_params: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub success: bool,
    pub latency_ms: u64,
    pub server_version: Option<String>,
    pub message: String,
}

/// Core contract every database engine adapter must implement.
#[async_trait]
pub trait DatabaseAdapter: Send + Sync {
    fn capabilities(&self) -> EngineCapabilities;

    async fn test_connection(
        &self,
        params: &ConnectionParams,
        password: Option<&str>,
    ) -> Result<ConnectionTestResult, AppError>;
}
