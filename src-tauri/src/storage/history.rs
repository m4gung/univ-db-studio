use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use sqlx::Row;
use std::path::Path;
use std::str::FromStr;

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryHistoryEntry {
    pub id: String,
    pub connection_id: String,
    pub connection_name: String,
    pub sql_text: String,
    pub status: String,
    pub duration_ms: i64,
    pub row_count: i64,
    pub error_message: Option<String>,
    pub executed_at: String,
}

pub struct QueryHistoryRepository {
    pool: SqlitePool,
}

impl QueryHistoryRepository {
    pub async fn connect(db_path: &Path) -> Result<Self, AppError> {
        let url = format!("sqlite://{}", db_path.display());
        let opts = SqliteConnectOptions::from_str(&url)
            .map_err(|e| AppError::Storage(e.to_string()))?
            .create_if_missing(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(2)
            .connect_with(opts)
            .await
            .map_err(|e| AppError::Storage(format!("History SQLite init failed: {e}")))?;

        let repo = Self { pool };
        repo.migrate().await?;
        Ok(repo)
    }

    async fn migrate(&self) -> Result<(), AppError> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS query_history (
                id TEXT PRIMARY KEY,
                connection_id TEXT NOT NULL,
                connection_name TEXT NOT NULL,
                sql_text TEXT NOT NULL,
                status TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                row_count INTEGER NOT NULL,
                error_message TEXT,
                executed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            "#,
        )
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("History migration failed: {e}")))?;
        Ok(())
    }

    pub async fn record(&self, entry: &QueryHistoryEntry) -> Result<(), AppError> {
        sqlx::query(
            r#"
            INSERT INTO query_history (
                id, connection_id, connection_name, sql_text, status,
                duration_ms, row_count, error_message, executed_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&entry.id)
        .bind(&entry.connection_id)
        .bind(&entry.connection_name)
        .bind(&entry.sql_text)
        .bind(&entry.status)
        .bind(entry.duration_ms)
        .bind(entry.row_count)
        .bind(&entry.error_message)
        .bind(&entry.executed_at)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to record query history: {e}")))?;

        Ok(())
    }

    pub async fn list(&self, limit: i64) -> Result<Vec<QueryHistoryEntry>, AppError> {
        let rows = sqlx::query(
            r#"
            SELECT id, connection_id, connection_name, sql_text, status,
                   duration_ms, row_count, error_message, executed_at
            FROM query_history
            ORDER BY executed_at DESC
            LIMIT ?
            "#,
        )
        .bind(limit.clamp(1, 500))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to list query history: {e}")))?;

        Ok(rows
            .into_iter()
            .map(|r| QueryHistoryEntry {
                id: r.get("id"),
                connection_id: r.get("connection_id"),
                connection_name: r.get("connection_name"),
                sql_text: r.get("sql_text"),
                status: r.get("status"),
                duration_ms: r.get("duration_ms"),
                row_count: r.get("row_count"),
                error_message: r.get("error_message"),
                executed_at: r.get("executed_at"),
            })
            .collect())
    }

    pub async fn clear(&self) -> Result<(), AppError> {
        sqlx::query("DELETE FROM query_history")
            .execute(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to clear history: {e}")))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    #[tokio::test]
    async fn history_record_list_and_clear() {
        let dir = std::env::temp_dir().join(format!("univ-db-hist-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let repo = QueryHistoryRepository::connect(&dir.join("metadata.db"))
            .await
            .unwrap();

        repo.record(&QueryHistoryEntry {
            id: "q-1".to_string(),
            connection_id: "c-1".to_string(),
            connection_name: "Local".to_string(),
            sql_text: "SELECT 1;".to_string(),
            status: "success".to_string(),
            duration_ms: 4,
            row_count: 1,
            error_message: None,
            executed_at: "2026-12-10T12:00:00Z".to_string(),
        })
        .await
        .unwrap();

        let items = repo.list(50).await.unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].sql_text, "SELECT 1;");

        repo.clear().await.unwrap();
        assert!(repo.list(50).await.unwrap().is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
