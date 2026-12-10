use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use tokio::process::Command;

use crate::database::traits::ConnectionParams;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PgToolInfo {
    pub name: String,
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupScope {
    Full,
    SchemaOnly,
    DataOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupFormat {
    Custom,
    PlainSql,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRequest {
    pub output_path: String,
    pub scope: BackupScope,
    pub format: BackupFormat,
    pub compression_level: Option<u8>,
    pub tables: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreRequest {
    pub input_path: String,
    pub clean_before_restore: bool,
    pub single_transaction: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProcessResult {
    pub success: bool,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub message: String,
}

pub fn resolve_pg_binary(name: &str) -> Option<PathBuf> {
    let candidates = [
        PathBuf::from(format!("/opt/homebrew/bin/{name}")),
        PathBuf::from(format!("/usr/local/bin/{name}")),
        PathBuf::from(format!("/usr/bin/{name}")),
    ];
    for c in candidates {
        if c.exists() {
            return Some(c);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let full = dir.join(name);
            if full.exists() {
                return Some(full);
            }
        }
    }
    None
}

pub async fn detect_pg_tools() -> Vec<PgToolInfo> {
    let mut results = Vec::new();
    for name in ["pg_dump", "pg_restore", "psql"] {
        if let Some(path) = resolve_pg_binary(name) {
            let output = Command::new(&path).arg("--version").output().await.ok();
            let version = output
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
            results.push(PgToolInfo {
                name: name.to_string(),
                available: true,
                path: Some(path.to_string_lossy().to_string()),
                version,
            });
        } else {
            results.push(PgToolInfo {
                name: name.to_string(),
                available: false,
                path: None,
                version: None,
            });
        }
    }
    results
}

pub fn build_pg_dump_args(params: &ConnectionParams, req: &BackupRequest) -> Vec<String> {
    let mut args = vec![
        "-h".to_string(),
        params.host.clone(),
        "-p".to_string(),
        params.port.to_string(),
        "-U".to_string(),
        params.username.clone(),
        "-d".to_string(),
        params.database.clone(),
        "-f".to_string(),
        req.output_path.clone(),
    ];

    match req.format {
        BackupFormat::Custom => args.push("-Fc".to_string()),
        BackupFormat::PlainSql => args.push("-Fp".to_string()),
    }

    match req.scope {
        BackupScope::Full => {}
        BackupScope::SchemaOnly => args.push("--schema-only".to_string()),
        BackupScope::DataOnly => args.push("--data-only".to_string()),
    }

    if let Some(level) = req.compression_level {
        args.push("-Z".to_string());
        args.push(level.min(9).to_string());
    }

    for tbl in &req.tables {
        let trimmed = tbl.trim();
        if !trimmed.is_empty() {
            args.push("-t".to_string());
            args.push(trimmed.to_string());
        }
    }

    args
}

pub async fn run_backup(
    params: &ConnectionParams,
    password: Option<&str>,
    req: &BackupRequest,
) -> Result<BackupProcessResult, AppError> {
    if req.output_path.trim().is_empty() {
        return Err(AppError::Validation(
            "Backup output path is required".to_string(),
        ));
    }
    let bin = resolve_pg_binary("pg_dump").ok_or_else(|| {
        AppError::NotFound("pg_dump binary was not found on this system".to_string())
    })?;

    let args = build_pg_dump_args(params, req);
    let mut cmd = Command::new(&bin);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(pw) = password {
        cmd.env("PGPASSWORD", pw);
    }

    let output = cmd
        .output()
        .await
        .map_err(|e| AppError::Internal(format!("Failed to spawn pg_dump: {e}")))?;

    let exit_code = output.status.code().unwrap_or(-1);
    let success = output.status.success();
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if !success {
        return Err(AppError::Storage(format!(
            "pg_dump failed (exit {exit_code}): {}",
            stderr.trim()
        )));
    }

    Ok(BackupProcessResult {
        success,
        exit_code,
        stdout,
        stderr,
        message: format!("Backup completed successfully to {}", req.output_path),
    })
}

pub async fn run_restore(
    params: &ConnectionParams,
    password: Option<&str>,
    req: &RestoreRequest,
) -> Result<BackupProcessResult, AppError> {
    if params.read_only {
        return Err(AppError::Validation(
            "Session is read-only. Restore is disabled.".to_string(),
        ));
    }
    if req.input_path.trim().is_empty() {
        return Err(AppError::Validation(
            "Restore input path is required".to_string(),
        ));
    }

    let is_plain_sql = req.input_path.to_lowercase().ends_with(".sql");
    let tool_name = if is_plain_sql { "psql" } else { "pg_restore" };
    let bin = resolve_pg_binary(tool_name).ok_or_else(|| {
        AppError::NotFound(format!("{tool_name} binary was not found on this system"))
    })?;

    let mut args = vec![
        "-h".to_string(),
        params.host.clone(),
        "-p".to_string(),
        params.port.to_string(),
        "-U".to_string(),
        params.username.clone(),
        "-d".to_string(),
        params.database.clone(),
    ];

    if is_plain_sql {
        args.push("-v".to_string());
        args.push("ON_ERROR_STOP=1".to_string());
        if req.single_transaction {
            args.push("--single-transaction".to_string());
        }
        args.push("-f".to_string());
        args.push(req.input_path.clone());
    } else {
        if req.clean_before_restore {
            args.push("--clean".to_string());
            args.push("--if-exists".to_string());
        }
        if req.single_transaction {
            args.push("--single-transaction".to_string());
        }
        args.push(req.input_path.clone());
    }

    let mut cmd = Command::new(&bin);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(pw) = password {
        cmd.env("PGPASSWORD", pw);
    }

    let output = cmd
        .output()
        .await
        .map_err(|e| AppError::Internal(format!("Failed to spawn {tool_name}: {e}")))?;

    let exit_code = output.status.code().unwrap_or(-1);
    let success = output.status.success();
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if !success {
        return Err(AppError::Storage(format!(
            "{tool_name} failed (exit {exit_code}): {}",
            stderr.trim()
        )));
    }

    Ok(BackupProcessResult {
        success,
        exit_code,
        stdout,
        stderr,
        message: format!("Restore completed successfully from {}", req.input_path),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::traits::{EngineType, SslMode};
    use std::collections::HashMap;

    #[test]
    fn builds_pg_dump_arguments_without_passwords() {
        let params = ConnectionParams {
            id: "1".to_string(),
            name: "Local".to_string(),
            engine: EngineType::Postgresql,
            host: "127.0.0.1".to_string(),
            port: 5432,
            database: "appdb".to_string(),
            username: "postgres".to_string(),
            ssl_mode: SslMode::Prefer,
            connect_timeout_secs: 10,
            application_name: "Universal DB Studio".to_string(),
            read_only: false,
            extra_params: HashMap::new(),
        };
        let req = BackupRequest {
            output_path: "/tmp/backup.dump".to_string(),
            scope: BackupScope::SchemaOnly,
            format: BackupFormat::Custom,
            compression_level: Some(6),
            tables: vec!["public.users".to_string()],
        };

        let args = build_pg_dump_args(&params, &req);
        assert!(args.contains(&"-Fc".to_string()));
        assert!(args.contains(&"--schema-only".to_string()));
        assert!(args.contains(&"-Z".to_string()));
        assert!(args.contains(&"6".to_string()));
        assert!(args.contains(&"public.users".to_string()));
    }
}
