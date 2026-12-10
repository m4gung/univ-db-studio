use std::collections::HashMap;
use tokio::sync::RwLock;

use super::types::{
    DatabaseInfo, ExtensionInfo, RelationInfo, RoutineInfo, SchemaInfo, SequenceInfo, TableDetails,
    TypeInfo,
};

#[derive(Default)]
struct ConnectionMetadata {
    databases: Option<Vec<DatabaseInfo>>,
    schemas: Option<Vec<SchemaInfo>>,
    relations: HashMap<String, Vec<RelationInfo>>,
    table_details: HashMap<String, TableDetails>,
    routines: HashMap<String, Vec<RoutineInfo>>,
    sequences: HashMap<String, Vec<SequenceInfo>>,
    types: HashMap<String, Vec<TypeInfo>>,
    extensions: Option<Vec<ExtensionInfo>>,
}

/// Thread-safe per-connection metadata cache with explicit invalidation.
#[derive(Default)]
pub struct MetadataCache {
    entries: RwLock<HashMap<String, ConnectionMetadata>>,
}

impl MetadataCache {
    pub async fn invalidate_connection(&self, connection_id: &str) {
        let mut guard = self.entries.write().await;
        guard.remove(connection_id);
    }

    pub async fn get_databases(&self, connection_id: &str) -> Option<Vec<DatabaseInfo>> {
        let guard = self.entries.read().await;
        guard.get(connection_id).and_then(|c| c.databases.clone())
    }

    pub async fn set_databases(&self, connection_id: &str, data: Vec<DatabaseInfo>) {
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .databases = Some(data);
    }

    pub async fn get_schemas(&self, connection_id: &str) -> Option<Vec<SchemaInfo>> {
        let guard = self.entries.read().await;
        guard.get(connection_id).and_then(|c| c.schemas.clone())
    }

    pub async fn set_schemas(&self, connection_id: &str, data: Vec<SchemaInfo>) {
        let mut guard = self.entries.write().await;
        guard.entry(connection_id.to_string()).or_default().schemas = Some(data);
    }

    pub async fn get_relations(
        &self,
        connection_id: &str,
        schema: &str,
    ) -> Option<Vec<RelationInfo>> {
        let guard = self.entries.read().await;
        guard
            .get(connection_id)
            .and_then(|c| c.relations.get(schema).cloned())
    }

    pub async fn set_relations(&self, connection_id: &str, schema: &str, data: Vec<RelationInfo>) {
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .relations
            .insert(schema.to_string(), data);
    }

    pub async fn get_table_details(
        &self,
        connection_id: &str,
        schema: &str,
        table: &str,
    ) -> Option<TableDetails> {
        let key = format!("{schema}.{table}");
        let guard = self.entries.read().await;
        guard
            .get(connection_id)
            .and_then(|c| c.table_details.get(&key).cloned())
    }

    pub async fn set_table_details(&self, connection_id: &str, details: TableDetails) {
        let key = format!("{}.{}", details.schema, details.table);
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .table_details
            .insert(key, details);
    }

    pub async fn get_routines(
        &self,
        connection_id: &str,
        schema: &str,
    ) -> Option<Vec<RoutineInfo>> {
        let guard = self.entries.read().await;
        guard
            .get(connection_id)
            .and_then(|c| c.routines.get(schema).cloned())
    }

    pub async fn set_routines(&self, connection_id: &str, schema: &str, data: Vec<RoutineInfo>) {
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .routines
            .insert(schema.to_string(), data);
    }

    pub async fn get_sequences(
        &self,
        connection_id: &str,
        schema: &str,
    ) -> Option<Vec<SequenceInfo>> {
        let guard = self.entries.read().await;
        guard
            .get(connection_id)
            .and_then(|c| c.sequences.get(schema).cloned())
    }

    pub async fn set_sequences(&self, connection_id: &str, schema: &str, data: Vec<SequenceInfo>) {
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .sequences
            .insert(schema.to_string(), data);
    }

    pub async fn get_types(&self, connection_id: &str, schema: &str) -> Option<Vec<TypeInfo>> {
        let guard = self.entries.read().await;
        guard
            .get(connection_id)
            .and_then(|c| c.types.get(schema).cloned())
    }

    pub async fn set_types(&self, connection_id: &str, schema: &str, data: Vec<TypeInfo>) {
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .types
            .insert(schema.to_string(), data);
    }

    pub async fn get_extensions(&self, connection_id: &str) -> Option<Vec<ExtensionInfo>> {
        let guard = self.entries.read().await;
        guard.get(connection_id).and_then(|c| c.extensions.clone())
    }

    pub async fn set_extensions(&self, connection_id: &str, data: Vec<ExtensionInfo>) {
        let mut guard = self.entries.write().await;
        guard
            .entry(connection_id.to_string())
            .or_default()
            .extensions = Some(data);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cache_stores_and_invalidates_per_connection() {
        let cache = MetadataCache::default();
        cache
            .set_schemas(
                "conn-1",
                vec![SchemaInfo {
                    name: "public".to_string(),
                    owner: "postgres".to_string(),
                }],
            )
            .await;

        assert_eq!(cache.get_schemas("conn-1").await.unwrap().len(), 1);
        cache.invalidate_connection("conn-1").await;
        assert!(cache.get_schemas("conn-1").await.is_none());
    }
}
