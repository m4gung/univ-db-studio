use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::postgres::{PgPool, PgRow};
use sqlx::{Column, Either, Row, TypeInfo};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryColumn {
    pub name: String,
    pub type_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryExecutionResult {
    pub query_id: String,
    pub columns: Vec<QueryColumn>,
    pub rows: Vec<Vec<Value>>,
    pub row_count: usize,
    pub rows_affected: u64,
    pub truncated: bool,
    pub duration_ms: u64,
    pub message: String,
}

#[derive(Default)]
pub struct QueryEngine {
    /// Maps active query_id -> (connection_id, PostgreSQL backend PID)
    active_pids: RwLock<HashMap<String, (String, i32)>>,
}

pub struct QueryExecutionRequest<'a> {
    pub pool: &'a PgPool,
    pub connection_id: &'a str,
    pub query_id: &'a str,
    pub sql: &'a str,
    pub max_rows: usize,
    pub timeout_secs: u64,
    pub read_only: bool,
}

impl QueryEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn execute_postgres(
        &self,
        req: QueryExecutionRequest<'_>,
    ) -> Result<QueryExecutionResult, AppError> {
        let trimmed = req.sql.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("SQL query is empty".to_string()));
        }

        if req.read_only && is_mutating_sql(trimmed) {
            return Err(AppError::Validation(
                "Session is read-only. Mutating queries are blocked.".to_string(),
            ));
        }

        let mut conn = req
            .pool
            .acquire()
            .await
            .map_err(|e| AppError::Storage(format!("Failed to acquire connection: {e}")))?;

        let pid_row: (i32,) = sqlx::query_as("SELECT pg_backend_pid()")
            .fetch_one(&mut *conn)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to read backend PID: {e}")))?;

        {
            let mut guard = self.active_pids.write().await;
            guard.insert(
                req.query_id.to_string(),
                (req.connection_id.to_string(), pid_row.0),
            );
        }

        let started = Instant::now();
        let cap = req.max_rows.clamp(1, 10_000);
        let timeout_dur = Duration::from_secs(req.timeout_secs.max(1));

        let exec_result = tokio::time::timeout(timeout_dur, async {
            let mut columns: Vec<QueryColumn> = Vec::new();
            let mut rows: Vec<Vec<Value>> = Vec::new();
            let mut rows_affected: u64 = 0;
            let mut truncated = false;

            let mut stream = sqlx::raw_sql(trimmed).fetch_many(&mut *conn);
            while let Some(item) = stream.next().await {
                match item {
                    Ok(Either::Left(done)) => {
                        rows_affected = rows_affected.saturating_add(done.rows_affected());
                    }
                    Ok(Either::Right(pg_row)) => {
                        if columns.is_empty() {
                            columns = pg_row
                                .columns()
                                .iter()
                                .map(|c| QueryColumn {
                                    name: c.name().to_string(),
                                    type_name: c.type_info().name().to_string(),
                                })
                                .collect();
                        }
                        if rows.len() < cap {
                            rows.push(pg_row_to_json_vec(&pg_row));
                        } else {
                            truncated = true;
                            break;
                        }
                    }
                    Err(e) => {
                        return Err(AppError::Validation(format!("SQL error: {e}")));
                    }
                }
            }

            Ok((columns, rows, rows_affected, truncated))
        })
        .await;

        {
            let mut guard = self.active_pids.write().await;
            guard.remove(req.query_id);
        }

        let (columns, rows, rows_affected, truncated) = match exec_result {
            Ok(inner) => inner?,
            Err(_) => {
                let _ = sqlx::query("SELECT pg_cancel_backend($1)")
                    .bind(pid_row.0)
                    .execute(req.pool)
                    .await;
                return Err(AppError::Validation(format!(
                    "Query timed out after {}s and was cancelled",
                    timeout_dur.as_secs()
                )));
            }
        };

        let duration_ms = started.elapsed().as_millis() as u64;
        let row_count = rows.len();
        let message = if !columns.is_empty() {
            if truncated {
                format!("Returned {row_count} rows (truncated at {cap}) in {duration_ms} ms")
            } else {
                format!("Returned {row_count} rows in {duration_ms} ms")
            }
        } else {
            format!("Query OK, {rows_affected} rows affected in {duration_ms} ms")
        };

        Ok(QueryExecutionResult {
            query_id: req.query_id.to_string(),
            columns,
            rows,
            row_count,
            rows_affected,
            truncated,
            duration_ms,
            message,
        })
    }

    pub async fn cancel_query(&self, pool: &PgPool, query_id: &str) -> Result<bool, AppError> {
        let pid = {
            let guard = self.active_pids.read().await;
            guard.get(query_id).map(|(_, pid)| *pid)
        };
        let Some(pid) = pid else {
            return Ok(false);
        };

        let cancelled: (bool,) = sqlx::query_as("SELECT pg_cancel_backend($1)")
            .bind(pid)
            .fetch_one(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to cancel query: {e}")))?;

        Ok(cancelled.0)
    }
}

pub fn pg_row_to_json_vec(row: &PgRow) -> Vec<Value> {
    (0..row.len())
        .map(|idx| pg_cell_to_json(row, idx))
        .collect()
}

fn pg_cell_to_json(row: &PgRow, idx: usize) -> Value {
    let type_name = row.column(idx).type_info().name();
    match type_name {
        "BOOL" => row
            .try_get::<Option<bool>, _>(idx)
            .ok()
            .flatten()
            .map(Value::Bool)
            .unwrap_or(Value::Null),
        "INT2" => row
            .try_get::<Option<i16>, _>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        "INT4" => row
            .try_get::<Option<i32>, _>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        "INT8" => row
            .try_get::<Option<i64>, _>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        "FLOAT4" => row
            .try_get::<Option<f32>, _>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        "FLOAT8" => row
            .try_get::<Option<f64>, _>(idx)
            .ok()
            .flatten()
            .map(|v| json!(v))
            .unwrap_or(Value::Null),
        "JSON" | "JSONB" => row
            .try_get::<Option<Value>, _>(idx)
            .ok()
            .flatten()
            .unwrap_or(Value::Null),
        "BYTEA" => row
            .try_get::<Option<Vec<u8>>, _>(idx)
            .ok()
            .flatten()
            .map(|bytes| {
                Value::String(format!(
                    "\\x{} ({} bytes)",
                    hex_preview(&bytes),
                    bytes.len()
                ))
            })
            .unwrap_or(Value::Null),
        _ => {
            if let Ok(opt_str) = row.try_get::<Option<String>, _>(idx) {
                return opt_str.map(Value::String).unwrap_or(Value::Null);
            }
            if let Ok(opt_dt) = row.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>(idx) {
                return opt_dt
                    .map(|d| Value::String(d.to_rfc3339()))
                    .unwrap_or(Value::Null);
            }
            if let Ok(opt_naive_dt) = row.try_get::<Option<chrono::NaiveDateTime>, _>(idx) {
                return opt_naive_dt
                    .map(|d| Value::String(d.to_string()))
                    .unwrap_or(Value::Null);
            }
            if let Ok(opt_date) = row.try_get::<Option<chrono::NaiveDate>, _>(idx) {
                return opt_date
                    .map(|d| Value::String(d.to_string()))
                    .unwrap_or(Value::Null);
            }
            Value::Null
        }
    }
}

fn hex_preview(bytes: &[u8]) -> String {
    bytes
        .iter()
        .take(16)
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
}

/// Detects mutating SQL statements to protect read-only sessions.
pub fn is_mutating_sql(sql: &str) -> bool {
    let upper = sql.trim_start().to_uppercase();
    let blocked_prefixes = [
        "INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "TRUNCATE", "GRANT", "REVOKE",
        "VACUUM", "REINDEX", "CLUSTER",
    ];
    blocked_prefixes.iter().any(|kw| {
        upper.starts_with(kw) && upper[kw.len()..].starts_with(|c: char| !c.is_alphanumeric())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_mutating_statements_for_readonly_sessions() {
        assert!(is_mutating_sql("DELETE FROM users;"));
        assert!(is_mutating_sql("  insert into logs values (1);"));
        assert!(is_mutating_sql("DROP TABLE foo;"));
        assert!(!is_mutating_sql("SELECT * FROM users;"));
        assert!(!is_mutating_sql("EXPLAIN SELECT 1;"));
    }
}
