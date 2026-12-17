//! ENT-05 F771: Hybrid `LiveStore` trait bridging local-first `FsStore`, multi-tenant PostgreSQL
//! `PgStore`, and in-memory test state under a single typed JSON collection contract (ADR 0013).

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use serde_json::Value;
use spekin_core::StoreError;
use spekin_store_fs::{DocStore, FsStore};
use spekin_store_pg::PgStore;

#[async_trait]
pub trait LiveStore: Send + Sync {
    async fn put_doc(&self, collection: &str, key: &str, doc: &Value) -> Result<(), StoreError>;
    async fn get_doc(&self, collection: &str, key: &str) -> Result<Option<Value>, StoreError>;
    async fn list_docs(&self, collection: &str) -> Result<Vec<Value>, StoreError>;
    async fn delete_doc(&self, collection: &str, key: &str) -> Result<bool, StoreError>;
}

fn safe_collection_dir(fs: &FsStore, collection: &str) -> Result<DocStore, StoreError> {
    let valid = !collection.is_empty()
        && collection
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !valid {
        return Err(StoreError::Backend(format!(
            "invalid collection name: {collection}"
        )));
    }
    DocStore::open(fs.root().join("enterprise").join(collection))
}

#[async_trait]
impl LiveStore for FsStore {
    async fn put_doc(&self, collection: &str, key: &str, doc: &Value) -> Result<(), StoreError> {
        let store = safe_collection_dir(self, collection)?;
        if !store.put(key, doc)? {
            let _ = store.create(key, doc)?;
        }
        Ok(())
    }

    async fn get_doc(&self, collection: &str, key: &str) -> Result<Option<Value>, StoreError> {
        let store = safe_collection_dir(self, collection)?;
        store.get::<Value>(key)
    }

    async fn list_docs(&self, collection: &str) -> Result<Vec<Value>, StoreError> {
        let store = safe_collection_dir(self, collection)?;
        store.list::<Value>()
    }

    async fn delete_doc(&self, collection: &str, key: &str) -> Result<bool, StoreError> {
        let store = safe_collection_dir(self, collection)?;
        store.remove(key)
    }
}

#[async_trait]
impl LiveStore for PgStore {
    async fn put_doc(&self, collection: &str, key: &str, doc: &Value) -> Result<(), StoreError> {
        let raw = serde_json::to_string(doc).map_err(|e| StoreError::Backend(e.to_string()))?;
        self.put_enterprise_doc(collection, key, &raw).await
    }

    async fn get_doc(&self, collection: &str, key: &str) -> Result<Option<Value>, StoreError> {
        match self.get_enterprise_doc(collection, key).await? {
            Some(raw) => serde_json::from_str(&raw)
                .map(Some)
                .map_err(|e| StoreError::Backend(e.to_string())),
            None => Ok(None),
        }
    }

    async fn list_docs(&self, collection: &str) -> Result<Vec<Value>, StoreError> {
        let rows = self.list_enterprise_docs(collection).await?;
        let mut out = Vec::with_capacity(rows.len());
        for raw in rows {
            out.push(
                serde_json::from_str(&raw).map_err(|e| StoreError::Backend(e.to_string()))?,
            );
        }
        Ok(out)
    }

    async fn delete_doc(&self, collection: &str, key: &str) -> Result<bool, StoreError> {
        self.delete_enterprise_doc(collection, key).await
    }
}

#[derive(Clone, Default)]
pub struct MemoryLiveStore {
    docs: Arc<Mutex<BTreeMap<(String, String), Value>>>,
}

#[async_trait]
impl LiveStore for MemoryLiveStore {
    async fn put_doc(&self, collection: &str, key: &str, doc: &Value) -> Result<(), StoreError> {
        self.docs
            .lock()
            .expect("mem live store")
            .insert((collection.to_owned(), key.to_owned()), doc.clone());
        Ok(())
    }

    async fn get_doc(&self, collection: &str, key: &str) -> Result<Option<Value>, StoreError> {
        Ok(self
            .docs
            .lock()
            .expect("mem live store")
            .get(&(collection.to_owned(), key.to_owned()))
            .cloned())
    }

    async fn list_docs(&self, collection: &str) -> Result<Vec<Value>, StoreError> {
        Ok(self
            .docs
            .lock()
            .expect("mem live store")
            .iter()
            .filter(|((c, _), _)| c == collection)
            .map(|(_, v)| v.clone())
            .collect())
    }

    async fn delete_doc(&self, collection: &str, key: &str) -> Result<bool, StoreError> {
        Ok(self
            .docs
            .lock()
            .expect("mem live store")
            .remove(&(collection.to_owned(), key.to_owned()))
            .is_some())
    }
}
