pub mod data_diff;
pub mod deploy;
pub mod introspect;
pub mod schema_diff;

use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use sqlx::Row;
use std::path::Path;
use std::str::FromStr;

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EnvironmentTier {
    Development,
    Staging,
    Production,
    Custom,
}

impl EnvironmentTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Staging => "staging",
            Self::Production => "production",
            Self::Custom => "custom",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareEndpoint {
    pub connection_id: String,
    pub connection_name: String,
    pub database: String,
    pub schema: String,
    pub environment: EnvironmentTier,
    pub server_version: Option<String>,
    pub host: String,
    pub port: u16,
    pub read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareProfile {
    pub id: String,
    pub name: String,
    pub pipeline_mode: String,
    pub source_connection_id: String,
    pub source_database: String,
    pub source_schema: String,
    pub target_connection_id: String,
    pub target_database: String,
    pub target_schema: String,
    pub staging_connection_id: Option<String>,
    pub staging_database: Option<String>,
    pub staging_schema: Option<String>,
    pub migration_tracking_schema: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDeploymentPlanRecord {
    pub id: String,
    pub name: String,
    pub stage: String,
    pub source_connection_id: String,
    pub target_connection_id: String,
    pub plan_json: String,
    pub promoted_from_plan_id: Option<String>,
    pub status: String,
    pub updated_at: String,
}

pub fn detect_environment_tier(
    name: &str,
    host: &str,
    tags: &[String],
    read_only: bool,
) -> EnvironmentTier {
    let combined = format!(
        "{} {} {}",
        name.to_lowercase(),
        host.to_lowercase(),
        tags.join(" ").to_lowercase()
    );

    if combined.contains("prod") || combined.contains("prd") || combined.contains("live") {
        return EnvironmentTier::Production;
    }
    if combined.contains("stag") || combined.contains("stg") || combined.contains("uat") {
        return EnvironmentTier::Staging;
    }
    if combined.contains("dev")
        || combined.contains("local")
        || host == "localhost"
        || host == "127.0.0.1"
    {
        return EnvironmentTier::Development;
    }
    if read_only {
        return EnvironmentTier::Production;
    }
    EnvironmentTier::Custom
}

pub fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

pub fn qualify_name(schema: &str, object_name: &str) -> String {
    format!("{}.{}", quote_ident(schema), quote_ident(object_name))
}

/// Pure-Rust SHA-256 hex digest for deterministic migration and plan checksums.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

pub struct CompareRepository {
    pool: SqlitePool,
}

impl CompareRepository {
    pub async fn connect(db_path: &Path) -> Result<Self, AppError> {
        let url = format!("sqlite://{}", db_path.display());
        let opts = SqliteConnectOptions::from_str(&url)
            .map_err(|e| AppError::Storage(e.to_string()))?
            .create_if_missing(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(2)
            .connect_with(opts)
            .await
            .map_err(|e| AppError::Storage(format!("Compare SQLite init failed: {e}")))?;

        let repo = Self { pool };
        repo.migrate().await?;
        Ok(repo)
    }

    async fn migrate(&self) -> Result<(), AppError> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS compare_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                pipeline_mode TEXT NOT NULL DEFAULT 'dev_to_prod',
                source_connection_id TEXT NOT NULL,
                source_database TEXT NOT NULL,
                source_schema TEXT NOT NULL,
                target_connection_id TEXT NOT NULL,
                target_database TEXT NOT NULL,
                target_schema TEXT NOT NULL,
                staging_connection_id TEXT,
                staging_database TEXT,
                staging_schema TEXT,
                migration_tracking_schema TEXT NOT NULL DEFAULT 'public',
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            "#,
        )
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Compare profiles migration failed: {e}")))?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS deployment_plans (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                stage TEXT NOT NULL DEFAULT 'dev_to_prod',
                source_connection_id TEXT NOT NULL,
                target_connection_id TEXT NOT NULL,
                plan_json TEXT NOT NULL,
                promoted_from_plan_id TEXT,
                status TEXT NOT NULL DEFAULT 'draft',
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            "#,
        )
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Deployment plans migration failed: {e}")))?;
        Ok(())
    }

    pub async fn list_profiles(&self) -> Result<Vec<CompareProfile>, AppError> {
        let rows = sqlx::query(
            r#"
            SELECT id, name, pipeline_mode, source_connection_id, source_database, source_schema,
                   target_connection_id, target_database, target_schema,
                   staging_connection_id, staging_database, staging_schema,
                   migration_tracking_schema, updated_at
            FROM compare_profiles
            ORDER BY updated_at DESC
            "#,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to list compare profiles: {e}")))?;

        Ok(rows
            .into_iter()
            .map(|r| CompareProfile {
                id: r.get("id"),
                name: r.get("name"),
                pipeline_mode: r.get("pipeline_mode"),
                source_connection_id: r.get("source_connection_id"),
                source_database: r.get("source_database"),
                source_schema: r.get("source_schema"),
                target_connection_id: r.get("target_connection_id"),
                target_database: r.get("target_database"),
                target_schema: r.get("target_schema"),
                staging_connection_id: r.get("staging_connection_id"),
                staging_database: r.get("staging_database"),
                staging_schema: r.get("staging_schema"),
                migration_tracking_schema: r.get("migration_tracking_schema"),
                updated_at: r.get("updated_at"),
            })
            .collect())
    }

    pub async fn save_profile(&self, profile: &CompareProfile) -> Result<CompareProfile, AppError> {
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO compare_profiles (
                id, name, pipeline_mode, source_connection_id, source_database, source_schema,
                target_connection_id, target_database, target_schema,
                staging_connection_id, staging_database, staging_schema,
                migration_tracking_schema, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                pipeline_mode = excluded.pipeline_mode,
                source_connection_id = excluded.source_connection_id,
                source_database = excluded.source_database,
                source_schema = excluded.source_schema,
                target_connection_id = excluded.target_connection_id,
                target_database = excluded.target_database,
                target_schema = excluded.target_schema,
                staging_connection_id = excluded.staging_connection_id,
                staging_database = excluded.staging_database,
                staging_schema = excluded.staging_schema,
                migration_tracking_schema = excluded.migration_tracking_schema,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(&profile.id)
        .bind(&profile.name)
        .bind(&profile.pipeline_mode)
        .bind(&profile.source_connection_id)
        .bind(&profile.source_database)
        .bind(&profile.source_schema)
        .bind(&profile.target_connection_id)
        .bind(&profile.target_database)
        .bind(&profile.target_schema)
        .bind(&profile.staging_connection_id)
        .bind(&profile.staging_database)
        .bind(&profile.staging_schema)
        .bind(&profile.migration_tracking_schema)
        .bind(&now)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to save compare profile: {e}")))?;

        let mut saved = profile.clone();
        saved.updated_at = now;
        Ok(saved)
    }

    pub async fn delete_profile(&self, id: &str) -> Result<(), AppError> {
        sqlx::query("DELETE FROM compare_profiles WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to delete compare profile: {e}")))?;
        Ok(())
    }

    pub async fn list_plans(&self) -> Result<Vec<SavedDeploymentPlanRecord>, AppError> {
        let rows = sqlx::query(
            r#"
            SELECT id, name, stage, source_connection_id, target_connection_id,
                   plan_json, promoted_from_plan_id, status, updated_at
            FROM deployment_plans
            ORDER BY updated_at DESC
            "#,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to list deployment plans: {e}")))?;

        Ok(rows
            .into_iter()
            .map(|r| SavedDeploymentPlanRecord {
                id: r.get("id"),
                name: r.get("name"),
                stage: r.get("stage"),
                source_connection_id: r.get("source_connection_id"),
                target_connection_id: r.get("target_connection_id"),
                plan_json: r.get("plan_json"),
                promoted_from_plan_id: r.get("promoted_from_plan_id"),
                status: r.get("status"),
                updated_at: r.get("updated_at"),
            })
            .collect())
    }

    pub async fn save_plan(
        &self,
        record: &SavedDeploymentPlanRecord,
    ) -> Result<SavedDeploymentPlanRecord, AppError> {
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO deployment_plans (
                id, name, stage, source_connection_id, target_connection_id,
                plan_json, promoted_from_plan_id, status, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                stage = excluded.stage,
                source_connection_id = excluded.source_connection_id,
                target_connection_id = excluded.target_connection_id,
                plan_json = excluded.plan_json,
                promoted_from_plan_id = excluded.promoted_from_plan_id,
                status = excluded.status,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(&record.id)
        .bind(&record.name)
        .bind(&record.stage)
        .bind(&record.source_connection_id)
        .bind(&record.target_connection_id)
        .bind(&record.plan_json)
        .bind(&record.promoted_from_plan_id)
        .bind(&record.status)
        .bind(&now)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to save deployment plan: {e}")))?;

        let mut saved = record.clone();
        saved.updated_at = now;
        Ok(saved)
    }

    pub async fn delete_plan(&self, id: &str) -> Result<(), AppError> {
        sqlx::query("DELETE FROM deployment_plans WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to delete deployment plan: {e}")))?;
        Ok(())
    }
}
