use std::collections::HashMap;
use std::sync::RwLock;

use crate::error::AppError;

/// Platform-abstracted credential store interface.
pub trait CredentialStore: Send + Sync {
    fn set_secret(&self, connection_id: &str, kind: &str, secret: &str) -> Result<(), AppError>;
    fn get_secret(&self, connection_id: &str, kind: &str) -> Result<Option<String>, AppError>;
    fn delete_secret(&self, connection_id: &str, kind: &str) -> Result<(), AppError>;
}

const KEYCHAIN_SERVICE: &str = "com.universaldbstudio.app";

/// OS-native Keychain / Credential Manager backed by `keyring`.
#[derive(Default)]
pub struct OsKeychainStore;

impl OsKeychainStore {
    fn account_key(connection_id: &str, kind: &str) -> String {
        format!("{connection_id}:{kind}")
    }
}

impl CredentialStore for OsKeychainStore {
    fn set_secret(&self, connection_id: &str, kind: &str, secret: &str) -> Result<(), AppError> {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &Self::account_key(connection_id, kind))
            .map_err(|e| AppError::Security(format!("Keychain entry error: {e}")))?;
        entry
            .set_password(secret)
            .map_err(|e| AppError::Security(format!("Failed to store secret in keychain: {e}")))
    }

    fn get_secret(&self, connection_id: &str, kind: &str) -> Result<Option<String>, AppError> {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &Self::account_key(connection_id, kind))
            .map_err(|e| AppError::Security(format!("Keychain entry error: {e}")))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(AppError::Security(format!(
                "Failed to read secret from keychain: {e}"
            ))),
        }
    }

    fn delete_secret(&self, connection_id: &str, kind: &str) -> Result<(), AppError> {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &Self::account_key(connection_id, kind))
            .map_err(|e| AppError::Security(format!("Keychain entry error: {e}")))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(AppError::Security(format!(
                "Failed to delete secret from keychain: {e}"
            ))),
        }
    }
}

/// Ephemeral in-memory credential store for automated tests.
#[derive(Default)]
pub struct InMemoryCredentialStore {
    secrets: RwLock<HashMap<String, String>>,
}

impl CredentialStore for InMemoryCredentialStore {
    fn set_secret(&self, connection_id: &str, kind: &str, secret: &str) -> Result<(), AppError> {
        let mut guard = self
            .secrets
            .write()
            .map_err(|_| AppError::Security("Credential lock poisoned".to_string()))?;
        guard.insert(format!("{connection_id}:{kind}"), secret.to_string());
        Ok(())
    }

    fn get_secret(&self, connection_id: &str, kind: &str) -> Result<Option<String>, AppError> {
        let guard = self
            .secrets
            .read()
            .map_err(|_| AppError::Security("Credential lock poisoned".to_string()))?;
        Ok(guard.get(&format!("{connection_id}:{kind}")).cloned())
    }

    fn delete_secret(&self, connection_id: &str, kind: &str) -> Result<(), AppError> {
        let mut guard = self
            .secrets
            .write()
            .map_err(|_| AppError::Security("Credential lock poisoned".to_string()))?;
        guard.remove(&format!("{connection_id}:{kind}"));
        Ok(())
    }
}

/// Redacts sensitive values from diagnostic strings before logging or returning to UI.
pub fn redact_connection_uri(input: &str) -> String {
    if let Some(scheme_end) = input.find("://") {
        let after_scheme = &input[scheme_end + 3..];
        if let Some(at_pos) = after_scheme.find('@') {
            let user_info = &after_scheme[..at_pos];
            if let Some(colon_pos) = user_info.find(':') {
                let prefix = &input[..scheme_end + 3 + colon_pos + 1];
                let suffix = &after_scheme[at_pos..];
                return format!("{prefix}***{suffix}");
            }
        }
    }
    input.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_password_in_postgres_uri() {
        let uri = "postgres://admin:super_secret_123@localhost:5432/prod";
        assert_eq!(
            redact_connection_uri(uri),
            "postgres://admin:***@localhost:5432/prod"
        );
    }

    #[test]
    fn leaves_uri_without_password_unchanged() {
        let uri = "postgres://admin@localhost:5432/prod";
        assert_eq!(redact_connection_uri(uri), uri);
    }

    #[test]
    fn in_memory_store_roundtrip() {
        let store = InMemoryCredentialStore::default();
        store.set_secret("conn-1", "password", "s3cr3t").unwrap();
        assert_eq!(
            store.get_secret("conn-1", "password").unwrap().as_deref(),
            Some("s3cr3t")
        );
        store.delete_secret("conn-1", "password").unwrap();
        assert_eq!(store.get_secret("conn-1", "password").unwrap(), None);
    }
}
