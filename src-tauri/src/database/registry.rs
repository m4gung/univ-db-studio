use std::collections::HashMap;
use std::sync::Arc;

use super::traits::{DatabaseAdapter, EngineCapabilities, EngineType, QueryModel};

/// Central registry of database drivers and their capabilities.
#[derive(Default)]
pub struct DriverRegistry {
    adapters: HashMap<EngineType, Arc<dyn DatabaseAdapter>>,
    planned: Vec<EngineCapabilities>,
}

impl DriverRegistry {
    pub fn new() -> Self {
        let planned = vec![
            EngineCapabilities {
                engine: EngineType::Postgresql,
                display_name: EngineType::Postgresql.display_name().to_string(),
                default_port: EngineType::Postgresql.default_port(),
                query_model: QueryModel::Sql,
                implemented: false,
                supports_databases: true,
                supports_schemas: true,
                supports_transactions: true,
                supports_explain: true,
                supports_ssl: true,
                supports_ssh_tunnel: true,
                supports_native_backup: true,
            },
            EngineCapabilities {
                engine: EngineType::Mysql,
                display_name: EngineType::Mysql.display_name().to_string(),
                default_port: EngineType::Mysql.default_port(),
                query_model: QueryModel::Sql,
                implemented: false,
                supports_databases: true,
                supports_schemas: false,
                supports_transactions: true,
                supports_explain: true,
                supports_ssl: true,
                supports_ssh_tunnel: true,
                supports_native_backup: true,
            },
            EngineCapabilities {
                engine: EngineType::Sqlite,
                display_name: EngineType::Sqlite.display_name().to_string(),
                default_port: EngineType::Sqlite.default_port(),
                query_model: QueryModel::Sql,
                implemented: false,
                supports_databases: false,
                supports_schemas: false,
                supports_transactions: true,
                supports_explain: true,
                supports_ssl: false,
                supports_ssh_tunnel: false,
                supports_native_backup: false,
            },
            EngineCapabilities {
                engine: EngineType::Mongodb,
                display_name: EngineType::Mongodb.display_name().to_string(),
                default_port: EngineType::Mongodb.default_port(),
                query_model: QueryModel::Document,
                implemented: false,
                supports_databases: true,
                supports_schemas: false,
                supports_transactions: true,
                supports_explain: true,
                supports_ssl: true,
                supports_ssh_tunnel: true,
                supports_native_backup: true,
            },
        ];

        Self {
            adapters: HashMap::new(),
            planned,
        }
    }

    pub fn register(&mut self, adapter: Arc<dyn DatabaseAdapter>) {
        let caps = adapter.capabilities();
        self.planned.retain(|item| item.engine != caps.engine);
        self.planned.push(caps.clone());
        self.adapters.insert(caps.engine, adapter);
    }

    pub fn get(&self, engine: EngineType) -> Option<Arc<dyn DatabaseAdapter>> {
        self.adapters.get(&engine).cloned()
    }

    pub fn list_capabilities(&self) -> Vec<EngineCapabilities> {
        let mut items = self.planned.clone();
        items.sort_by_key(|c| !c.implemented);
        items
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_lists_postgresql_and_future_engines() {
        let registry = DriverRegistry::new();
        let list = registry.list_capabilities();
        assert!(list.iter().any(|c| c.engine == EngineType::Postgresql));
        assert!(list
            .iter()
            .any(|c| c.engine == EngineType::Mongodb && c.query_model == QueryModel::Document));
    }
}
