use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use sqlx::Row;
use std::path::Path;
use std::str::FromStr;

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSqlScript {
    pub id: String,
    pub connection_id: String,
    pub title: String,
    pub sql_text: String,
    pub updated_at: String,
}

pub struct SavedScriptsRepository {
    pool: SqlitePool,
}

impl SavedScriptsRepository {
    pub async fn connect(db_path: &Path) -> Result<Self, AppError> {
        let url = format!("sqlite://{}", db_path.display());
        let opts = SqliteConnectOptions::from_str(&url)
            .map_err(|e| AppError::Storage(e.to_string()))?
            .create_if_missing(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(2)
            .connect_with(opts)
            .await
            .map_err(|e| AppError::Storage(format!("Scripts SQLite init failed: {e}")))?;

        let repo = Self { pool };
        repo.migrate().await?;
        Ok(repo)
    }

    async fn migrate(&self) -> Result<(), AppError> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS saved_sql_scripts (
                id TEXT PRIMARY KEY,
                connection_id TEXT NOT NULL,
                title TEXT NOT NULL,
                sql_text TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            "#,
        )
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Scripts migration failed: {e}")))?;
        Ok(())
    }

    pub async fn list_for_connection(
        &self,
        connection_id: &str,
    ) -> Result<Vec<SavedSqlScript>, AppError> {
        let rows = sqlx::query(
            r#"
            SELECT id, connection_id, title, sql_text, updated_at
            FROM saved_sql_scripts
            WHERE connection_id = ?
            ORDER BY updated_at DESC, title ASC
            "#,
        )
        .bind(connection_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to list saved scripts: {e}")))?;

        Ok(rows
            .into_iter()
            .map(|r| SavedSqlScript {
                id: r.get("id"),
                connection_id: r.get("connection_id"),
                title: r.get("title"),
                sql_text: r.get("sql_text"),
                updated_at: r.get("updated_at"),
            })
            .collect())
    }

    pub async fn upsert(&self, script: &SavedSqlScript) -> Result<(), AppError> {
        sqlx::query(
            r#"
            INSERT INTO saved_sql_scripts (id, connection_id, title, sql_text, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                sql_text = excluded.sql_text,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(&script.id)
        .bind(&script.connection_id)
        .bind(&script.title)
        .bind(&script.sql_text)
        .bind(&script.updated_at)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to save script: {e}")))?;

        Ok(())
    }

    pub async fn rename(&self, id: &str, new_title: &str) -> Result<(), AppError> {
        let trimmed = new_title.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation(
                "Script title cannot be empty".to_string(),
            ));
        }
        sqlx::query(
            "UPDATE saved_sql_scripts SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        )
        .bind(trimmed)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to rename script: {e}")))?;
        Ok(())
    }

    pub async fn delete(&self, id: &str) -> Result<(), AppError> {
        sqlx::query("DELETE FROM saved_sql_scripts WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to delete script: {e}")))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    #[tokio::test]
    async fn saved_scripts_crud_and_rename() {
        let dir = std::env::temp_dir().join(format!("univ-db-scripts-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let repo = SavedScriptsRepository::connect(&dir.join("metadata.db"))
            .await
            .unwrap();

        repo.upsert(&SavedSqlScript {
            id: "s-1".to_string(),
            connection_id: "c-1".to_string(),
            title: "Active Users".to_string(),
            sql_text: "SELECT * FROM users;".to_string(),
            updated_at: "2026-12-10T13:00:00Z".to_string(),
        })
        .await
        .unwrap();

        repo.rename("s-1", "All Users").await.unwrap();
        let list = repo.list_for_connection("c-1").await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "All Users");

        repo.delete("s-1").await.unwrap();
        assert!(repo.list_for_connection("c-1").await.unwrap().is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
