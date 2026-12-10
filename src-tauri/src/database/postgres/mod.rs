use async_trait::async_trait;
use sqlx::postgres::{PgConnectOptions, PgPool, PgPoolOptions, PgSslMode};
use std::time::{Duration, Instant};

use crate::database::traits::{
    ConnectionParams, ConnectionTestResult, DatabaseAdapter, EngineCapabilities, EngineType,
    QueryModel, SslMode,
};
use crate::error::AppError;

pub struct PostgresAdapter;

impl PostgresAdapter {
    pub fn build_connect_options(
        params: &ConnectionParams,
        password: Option<&str>,
    ) -> Result<PgConnectOptions, AppError> {
        if params.host.trim().is_empty() {
            return Err(AppError::Validation("Host is required".to_string()));
        }
        if params.port == 0 {
            return Err(AppError::Validation(
                "Port must be greater than 0".to_string(),
            ));
        }
        if params.username.trim().is_empty() {
            return Err(AppError::Validation("Username is required".to_string()));
        }

        let ssl_mode = match params.ssl_mode {
            SslMode::Disable => PgSslMode::Disable,
            SslMode::Prefer => PgSslMode::Prefer,
            SslMode::Require => PgSslMode::Require,
            SslMode::VerifyCa => PgSslMode::VerifyCa,
            SslMode::VerifyFull => PgSslMode::VerifyFull,
        };

        let mut opts = PgConnectOptions::new()
            .host(params.host.trim())
            .port(params.port)
            .username(params.username.trim())
            .ssl_mode(ssl_mode);

        if !params.database.trim().is_empty() {
            opts = opts.database(params.database.trim());
        }
        if let Some(pwd) = password {
            if !pwd.is_empty() {
                opts = opts.password(pwd);
            }
        }
        if !params.application_name.trim().is_empty() {
            opts = opts.application_name(params.application_name.trim());
        }

        Ok(opts)
    }

    pub async fn connect_pool(
        params: &ConnectionParams,
        password: Option<&str>,
    ) -> Result<PgPool, AppError> {
        let opts = Self::build_connect_options(params, password)?;
        let timeout_secs = params.connect_timeout_secs.max(1);

        PgPoolOptions::new()
            .max_connections(5)
            .acquire_timeout(Duration::from_secs(timeout_secs))
            .connect_with(opts)
            .await
            .map_err(|e| AppError::Validation(format!("PostgreSQL connection failed: {e}")))
    }
}

#[async_trait]
impl DatabaseAdapter for PostgresAdapter {
    fn capabilities(&self) -> EngineCapabilities {
        EngineCapabilities {
            engine: EngineType::Postgresql,
            display_name: EngineType::Postgresql.display_name().to_string(),
            default_port: EngineType::Postgresql.default_port(),
            query_model: QueryModel::Sql,
            implemented: true,
            supports_databases: true,
            supports_schemas: true,
            supports_transactions: true,
            supports_explain: true,
            supports_ssl: true,
            supports_ssh_tunnel: true,
            supports_native_backup: true,
        }
    }

    async fn test_connection(
        &self,
        params: &ConnectionParams,
        password: Option<&str>,
    ) -> Result<ConnectionTestResult, AppError> {
        let started = Instant::now();
        let pool = Self::connect_pool(params, password).await?;
        let row: (String,) = sqlx::query_as("SELECT version()")
            .fetch_one(&pool)
            .await
            .map_err(|e| AppError::Validation(format!("Version probe failed: {e}")))?;
        pool.close().await;

        let latency_ms = started.elapsed().as_millis() as u64;
        Ok(ConnectionTestResult {
            success: true,
            latency_ms,
            server_version: Some(row.0),
            message: format!("Connected successfully in {latency_ms} ms"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn sample_params() -> ConnectionParams {
        ConnectionParams {
            id: "pg-1".to_string(),
            name: "Local PG".to_string(),
            engine: EngineType::Postgresql,
            host: "127.0.0.1".to_string(),
            port: 5432,
            database: "postgres".to_string(),
            username: "postgres".to_string(),
            ssl_mode: SslMode::Prefer,
            connect_timeout_secs: 10,
            application_name: "Universal DB Studio".to_string(),
            read_only: false,
            extra_params: HashMap::new(),
        }
    }

    #[test]
    fn validates_empty_host_and_port() {
        let mut params = sample_params();
        params.host = "   ".to_string();
        assert!(PostgresAdapter::build_connect_options(&params, None).is_err());

        let mut params = sample_params();
        params.port = 0;
        assert!(PostgresAdapter::build_connect_options(&params, None).is_err());
    }

    #[test]
    fn builds_valid_connect_options() {
        let params = sample_params();
        let opts = PostgresAdapter::build_connect_options(&params, Some("pw"));
        assert!(opts.is_ok());
    }
}
