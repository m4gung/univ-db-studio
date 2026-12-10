use russh::keys::{HashAlg, PublicKey};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::error::AppError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKeyCheckResult {
    Trusted,
    Unknown {
        host_entry: String,
        algorithm: String,
        fingerprint: String,
        openssh_key: String,
    },
    Mismatch {
        host_entry: String,
        expected_fingerprint: String,
        actual_fingerprint: String,
    },
}

pub struct KnownHostsStore {
    app_known_hosts: PathBuf,
}

impl KnownHostsStore {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            app_known_hosts: app_data_dir.join("known_hosts"),
        }
    }

    pub fn format_host_entry(host: &str, port: u16) -> String {
        if port == 22 {
            host.trim().to_string()
        } else {
            format!("[{}]:{}", host.trim(), port)
        }
    }

    pub fn verify_host_key(
        &self,
        host: &str,
        port: u16,
        server_key: &PublicKey,
    ) -> Result<HostKeyCheckResult, AppError> {
        let host_entry = Self::format_host_entry(host, port);
        let actual_fp = server_key.fingerprint(HashAlg::Sha256).to_string();
        let actual_openssh = server_key
            .to_openssh()
            .map_err(|e| AppError::Security(format!("Failed to encode SSH host key: {e}")))?;
        let algorithm = server_key.algorithm().as_str().to_string();

        let mut candidate_files = vec![self.app_known_hosts.clone()];
        if let Some(home) = std::env::var_os("HOME") {
            candidate_files.push(PathBuf::from(home).join(".ssh").join("known_hosts"));
        }

        let mut found_for_host: Option<String> = None;

        for file_path in candidate_files {
            if !file_path.exists() {
                continue;
            }
            let content = fs::read_to_string(&file_path)?;
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                let mut parts = trimmed.split_whitespace();
                let Some(hosts_col) = parts.next() else {
                    continue;
                };
                let Some(key_type) = parts.next() else {
                    continue;
                };
                let Some(key_b64) = parts.next() else {
                    continue;
                };

                let hosts_match = hosts_col
                    .split(',')
                    .any(|h| h == host_entry || (port == 22 && h == host.trim()));
                if !hosts_match {
                    continue;
                }

                let line_key_str = format!("{key_type} {key_b64}");
                if let Ok(known_key) = PublicKey::from_openssh(&line_key_str) {
                    let known_fp = known_key.fingerprint(HashAlg::Sha256).to_string();
                    if known_fp == actual_fp {
                        return Ok(HostKeyCheckResult::Trusted);
                    }
                    found_for_host = Some(known_fp);
                }
            }
        }

        if let Some(expected_fingerprint) = found_for_host {
            return Ok(HostKeyCheckResult::Mismatch {
                host_entry,
                expected_fingerprint,
                actual_fingerprint: actual_fp,
            });
        }

        Ok(HostKeyCheckResult::Unknown {
            host_entry,
            algorithm,
            fingerprint: actual_fp,
            openssh_key: actual_openssh,
        })
    }

    pub fn trust_host_key(&self, host: &str, port: u16, openssh_key: &str) -> Result<(), AppError> {
        // Validate key format before writing
        PublicKey::from_openssh(openssh_key.trim())
            .map_err(|e| AppError::Validation(format!("Invalid SSH public key: {e}")))?;

        if let Some(parent) = self.app_known_hosts.parent() {
            fs::create_dir_all(parent)?;
        }

        let host_entry = Self::format_host_entry(host, port);
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.app_known_hosts)?;
        writeln!(file, "{host_entry} {}", openssh_key.trim())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn rejects_unknown_host_until_explicitly_trusted() {
        let dir = std::env::temp_dir().join(format!("univ-db-ssh-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let store = KnownHostsStore::new(&dir);

        let pub_key = PublicKey::from_openssh(
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl",
        )
        .expect("parse ed25519 key 1");

        let first = store
            .verify_host_key("db.example.com", 2222, &pub_key)
            .unwrap();
        let openssh = match first {
            HostKeyCheckResult::Unknown {
                host_entry,
                openssh_key,
                ..
            } => {
                assert_eq!(host_entry, "[db.example.com]:2222");
                openssh_key
            }
            other => panic!("Expected Unknown, got {other:?}"),
        };

        store
            .trust_host_key("db.example.com", 2222, &openssh)
            .unwrap();

        let second = store
            .verify_host_key("db.example.com", 2222, &pub_key)
            .unwrap();
        assert_eq!(second, HostKeyCheckResult::Trusted);

        // Different key for same host must report Mismatch
        let other_key = PublicKey::from_openssh(
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB9n8h2lX9V3x5P7Z8M3qJ6wK4L2N1R8S5T6U7V8W9X0",
        )
        .expect("parse ed25519 key 2");
        let third = store
            .verify_host_key("db.example.com", 2222, &other_key)
            .unwrap();
        assert!(matches!(third, HostKeyCheckResult::Mismatch { .. }));

        let _ = fs::remove_dir_all(&dir);
    }
}
