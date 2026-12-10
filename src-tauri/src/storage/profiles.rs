use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use sqlx::Row;
use std::collections::HashMap;
use std::path::Path;
use std::str::FromStr;

use crate::database::traits::{ConnectionParams, EngineType, SslMode};
use crate::error::AppError;
use crate::ssh::tunnel::SshTunnelConfig;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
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
    pub folder: Option<String>,
    pub color: Option<String>,
    pub is_favorite: bool,
    pub tags: Vec<String>,
    pub extra_params: HashMap<String, String>,
    pub has_saved_password: bool,
    pub ssh_tunnel: Option<SshTunnelConfig>,
}

impl ConnectionProfile {
    pub fn to_params(&self) -> ConnectionParams {
        ConnectionParams {
            id: self.id.clone(),
            name: self.name.clone(),
            engine: self.engine,
            host: self.host.clone(),
            port: self.port,
            database: self.database.clone(),
            username: self.username.clone(),
            ssl_mode: self.ssl_mode,
            connect_timeout_secs: self.connect_timeout_secs,
            application_name: self.application_name.clone(),
            read_only: self.read_only,
            extra_params: self.extra_params.clone(),
        }
    }
}

pub struct ProfileRepository {
    pool: SqlitePool,
}

impl ProfileRepository {
    pub async fn connect(db_path: &Path) -> Result<Self, AppError> {
        let url = format!("sqlite://{}", db_path.display());
        let opts = SqliteConnectOptions::from_str(&url)
            .map_err(|e| AppError::Storage(e.to_string()))?
            .create_if_missing(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(3)
            .connect_with(opts)
            .await
            .map_err(|e| AppError::Storage(format!("SQLite init failed: {e}")))?;

        let repo = Self { pool };
        repo.migrate().await?;
        Ok(repo)
    }

    async fn migrate(&self) -> Result<(), AppError> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS connection_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                engine TEXT NOT NULL,
                host TEXT NOT NULL,
                port INTEGER NOT NULL,
                database_name TEXT NOT NULL,
                username TEXT NOT NULL,
                ssl_mode TEXT NOT NULL,
                connect_timeout_secs INTEGER NOT NULL,
                application_name TEXT NOT NULL,
                read_only INTEGER NOT NULL DEFAULT 0,
                folder TEXT,
                color TEXT,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                tags_json TEXT NOT NULL DEFAULT '[]',
                extra_params_json TEXT NOT NULL DEFAULT '{}',
                has_saved_password INTEGER NOT NULL DEFAULT 0,
                ssh_config_json TEXT,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            "#,
        )
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Migration failed: {e}")))?;

        // Ensure ssh_config_json exists on databases created in Phase 2
        let _ = sqlx::query("ALTER TABLE connection_profiles ADD COLUMN ssh_config_json TEXT")
            .execute(&self.pool)
            .await;

        Ok(())
    }

    pub async fn list(&self) -> Result<Vec<ConnectionProfile>, AppError> {
        let rows = sqlx::query(
            r#"
            SELECT id, name, engine, host, port, database_name, username, ssl_mode,
                   connect_timeout_secs, application_name, read_only, folder, color,
                   is_favorite, tags_json, extra_params_json, has_saved_password, ssh_config_json
            FROM connection_profiles
            ORDER BY is_favorite DESC, name ASC
            "#,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to list profiles: {e}")))?;

        rows.into_iter().map(row_to_profile).collect()
    }

    pub async fn get(&self, id: &str) -> Result<Option<ConnectionProfile>, AppError> {
        let row = sqlx::query(
            r#"
            SELECT id, name, engine, host, port, database_name, username, ssl_mode,
                   connect_timeout_secs, application_name, read_only, folder, color,
                   is_favorite, tags_json, extra_params_json, has_saved_password, ssh_config_json
            FROM connection_profiles
            WHERE id = ?
            "#,
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to fetch profile: {e}")))?;

        row.map(row_to_profile).transpose()
    }

    pub async fn upsert(&self, profile: &ConnectionProfile) -> Result<(), AppError> {
        let engine_json = serde_json::to_string(&profile.engine)?;
        let ssl_json = serde_json::to_string(&profile.ssl_mode)?;
        let tags_json = serde_json::to_string(&profile.tags)?;
        let extra_json = serde_json::to_string(&profile.extra_params)?;
        let ssh_json = profile
            .ssh_tunnel
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        sqlx::query(
            r#"
            INSERT INTO connection_profiles (
                id, name, engine, host, port, database_name, username, ssl_mode,
                connect_timeout_secs, application_name, read_only, folder, color,
                is_favorite, tags_json, extra_params_json, has_saved_password, ssh_config_json, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                engine = excluded.engine,
                host = excluded.host,
                port = excluded.port,
                database_name = excluded.database_name,
                username = excluded.username,
                ssl_mode = excluded.ssl_mode,
                connect_timeout_secs = excluded.connect_timeout_secs,
                application_name = excluded.application_name,
                read_only = excluded.read_only,
                folder = excluded.folder,
                color = excluded.color,
                is_favorite = excluded.is_favorite,
                tags_json = excluded.tags_json,
                extra_params_json = excluded.extra_params_json,
                has_saved_password = excluded.has_saved_password,
                ssh_config_json = excluded.ssh_config_json,
                updated_at = CURRENT_TIMESTAMP
            "#,
        )
        .bind(&profile.id)
        .bind(&profile.name)
        .bind(engine_json.trim_matches('"'))
        .bind(&profile.host)
        .bind(i64::from(profile.port))
        .bind(&profile.database)
        .bind(&profile.username)
        .bind(ssl_json.trim_matches('"'))
        .bind(profile.connect_timeout_secs as i64)
        .bind(&profile.application_name)
        .bind(i64::from(profile.read_only))
        .bind(&profile.folder)
        .bind(&profile.color)
        .bind(i64::from(profile.is_favorite))
        .bind(tags_json)
        .bind(extra_json)
        .bind(i64::from(profile.has_saved_password))
        .bind(ssh_json)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to save profile: {e}")))?;

        Ok(())
    }

    pub async fn delete(&self, id: &str) -> Result<(), AppError> {
        sqlx::query("DELETE FROM connection_profiles WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to delete profile: {e}")))?;
        Ok(())
    }
}

fn row_to_profile(row: sqlx::sqlite::SqliteRow) -> Result<ConnectionProfile, AppError> {
    let engine_str: String = row
        .try_get("engine")
        .map_err(|e| AppError::Storage(e.to_string()))?;
    let ssl_str: String = row
        .try_get("ssl_mode")
        .map_err(|e| AppError::Storage(e.to_string()))?;
    let tags_str: String = row
        .try_get("tags_json")
        .map_err(|e| AppError::Storage(e.to_string()))?;
    let extra_str: String = row
        .try_get("extra_params_json")
        .map_err(|e| AppError::Storage(e.to_string()))?;

    let engine: EngineType = serde_json::from_str(&format!("\"{engine_str}\""))?;
    let ssl_mode: SslMode = serde_json::from_str(&format!("\"{ssl_str}\""))?;
    let tags: Vec<String> = serde_json::from_str(&tags_str)?;
    let extra_params: HashMap<String, String> = serde_json::from_str(&extra_str)?;
    let ssh_str: Option<String> = row
        .try_get("ssh_config_json")
        .map_err(|e| AppError::Storage(e.to_string()))?;
    let ssh_tunnel: Option<SshTunnelConfig> =
        ssh_str.map(|raw| serde_json::from_str(&raw)).transpose()?;

    Ok(ConnectionProfile {
        id: row
            .try_get("id")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        name: row
            .try_get("name")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        engine,
        host: row
            .try_get("host")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        port: row
            .try_get::<i64, _>("port")
            .map_err(|e| AppError::Storage(e.to_string()))? as u16,
        database: row
            .try_get("database_name")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        username: row
            .try_get("username")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        ssl_mode,
        connect_timeout_secs: row
            .try_get::<i64, _>("connect_timeout_secs")
            .map_err(|e| AppError::Storage(e.to_string()))? as u64,
        application_name: row
            .try_get("application_name")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        read_only: row
            .try_get::<i64, _>("read_only")
            .map_err(|e| AppError::Storage(e.to_string()))?
            != 0,
        folder: row
            .try_get("folder")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        color: row
            .try_get("color")
            .map_err(|e| AppError::Storage(e.to_string()))?,
        is_favorite: row
            .try_get::<i64, _>("is_favorite")
            .map_err(|e| AppError::Storage(e.to_string()))?
            != 0,
        tags,
        extra_params,
        has_saved_password: row
            .try_get::<i64, _>("has_saved_password")
            .map_err(|e| AppError::Storage(e.to_string()))?
            != 0,
        ssh_tunnel,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    #[tokio::test]
    async fn sqlite_profile_crud_roundtrip() {
        let dir = std::env::temp_dir().join(format!("univ-db-sqlite-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let repo = ProfileRepository::connect(&dir.join("metadata.db"))
            .await
            .expect("connect sqlite");

        let profile = ConnectionProfile {
            id: "conn-pg-1".to_string(),
            name: "Local Postgres".to_string(),
            engine: EngineType::Postgresql,
            host: "127.0.0.1".to_string(),
            port: 5432,
            database: "postgres".to_string(),
            username: "postgres".to_string(),
            ssl_mode: SslMode::Prefer,
            connect_timeout_secs: 10,
            application_name: "Universal DB Studio".to_string(),
            read_only: false,
            folder: Some("Local".to_string()),
            color: Some("#2563eb".to_string()),
            is_favorite: true,
            tags: vec!["dev".to_string()],
            extra_params: HashMap::new(),
            has_saved_password: true,
            ssh_tunnel: None,
        };

        repo.upsert(&profile).await.expect("upsert");
        let list = repo.list().await.expect("list");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Local Postgres");
        assert!(list[0].is_favorite);

        repo.delete("conn-pg-1").await.expect("delete");
        assert!(repo.list().await.expect("list after delete").is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
