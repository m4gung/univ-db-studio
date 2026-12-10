pub mod history;
pub mod profiles;
pub mod scripts;

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: ThemeMode,
    pub default_page_size: u32,
    pub query_timeout_secs: u64,
    pub confirm_destructive_queries: bool,
    pub save_query_history: bool,
    pub history_retention_days: u32,
    pub editor_font_size: u8,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: ThemeMode::System,
            default_page_size: 200,
            query_timeout_secs: 30,
            confirm_destructive_queries: true,
            save_query_history: true,
            history_retention_days: 30,
            editor_font_size: 13,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLayoutState {
    pub sidebar_width: u32,
    pub sidebar_visible: bool,
    pub bottom_panel_height: u32,
    pub bottom_panel_visible: bool,
    pub right_panel_visible: bool,
    pub window_width: u32,
    pub window_height: u32,
    pub last_active_connection_id: Option<String>,
}

impl Default for WorkspaceLayoutState {
    fn default() -> Self {
        Self {
            sidebar_width: 268,
            sidebar_visible: true,
            bottom_panel_height: 240,
            bottom_panel_visible: true,
            right_panel_visible: false,
            window_width: 1360,
            window_height: 860,
            last_active_connection_id: None,
        }
    }
}

pub struct LocalStorage {
    base_dir: PathBuf,
}

impl LocalStorage {
    pub fn new(base_dir: PathBuf) -> Result<Self, AppError> {
        fs::create_dir_all(&base_dir)?;
        Ok(Self { base_dir })
    }

    fn settings_path(&self) -> PathBuf {
        self.base_dir.join("settings.json")
    }

    fn workspace_path(&self) -> PathBuf {
        self.base_dir.join("workspace.json")
    }

    pub fn load_settings(&self) -> Result<AppSettings, AppError> {
        read_json_or_default(&self.settings_path())
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), AppError> {
        write_json_atomic(&self.settings_path(), settings)
    }

    pub fn load_workspace(&self) -> Result<WorkspaceLayoutState, AppError> {
        read_json_or_default(&self.workspace_path())
    }

    pub fn save_workspace(&self, state: &WorkspaceLayoutState) -> Result<(), AppError> {
        write_json_atomic(&self.workspace_path(), state)
    }
}

fn read_json_or_default<T: for<'de> Deserialize<'de> + Default>(
    path: &Path,
) -> Result<T, AppError> {
    if !path.exists() {
        return Ok(T::default());
    }
    let raw = fs::read_to_string(path)?;
    let parsed = serde_json::from_str(&raw)?;
    Ok(parsed)
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), AppError> {
    let tmp_path = path.with_extension("json.tmp");
    let content = serde_json::to_string_pretty(value)?;
    fs::write(&tmp_path, content)?;
    fs::rename(&tmp_path, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn settings_roundtrip_persists_values() {
        let dir = std::env::temp_dir().join(format!("univ-db-test-{}", Uuid::new_v4()));
        let storage = LocalStorage::new(dir.clone()).expect("create temp storage");

        let mut settings = storage.load_settings().expect("load default");
        assert_eq!(settings.theme, ThemeMode::System);

        settings.theme = ThemeMode::Dark;
        settings.default_page_size = 250;
        storage.save_settings(&settings).expect("save settings");

        let reloaded = storage.load_settings().expect("reload settings");
        assert_eq!(reloaded.theme, ThemeMode::Dark);
        assert_eq!(reloaded.default_page_size, 250);

        let _ = fs::remove_dir_all(&dir);
    }
}
