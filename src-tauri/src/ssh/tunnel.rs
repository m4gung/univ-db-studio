use russh::client;
use russh::keys::{load_secret_key, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::copy_bidirectional;
use tokio::net::TcpListener;
use tokio::sync::{watch, Mutex, RwLock};
use tokio::task::JoinHandle;

use crate::error::AppError;
use crate::ssh::known_hosts::{HostKeyCheckResult, KnownHostsStore};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SshAuthMethod {
    #[default]
    Password,
    PrivateKey,
    Agent,
}

/// Reserved for future multi-hop jump host / bastion chaining.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshJumpHop {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: SshAuthMethod,
    pub private_key_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTunnelConfig {
    pub enabled: bool,
    pub ssh_host: String,
    pub ssh_port: u16,
    pub ssh_username: String,
    pub auth_method: SshAuthMethod,
    pub private_key_path: Option<String>,
    pub local_port: Option<u16>,
    pub keepalive_interval_secs: u64,
    pub connect_timeout_secs: u64,
    pub has_saved_password: bool,
    pub has_saved_passphrase: bool,
    #[serde(default)]
    pub jump_hosts: Vec<SshJumpHop>,
}

impl Default for SshTunnelConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            ssh_host: String::new(),
            ssh_port: 22,
            ssh_username: String::new(),
            auth_method: SshAuthMethod::Password,
            private_key_path: None,
            local_port: None,
            keepalive_interval_secs: 15,
            connect_timeout_secs: 15,
            has_saved_password: false,
            has_saved_passphrase: false,
            jump_hosts: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TunnelState {
    Disconnected,
    Connecting,
    Connected,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTunnelStatus {
    pub connection_id: String,
    pub state: TunnelState,
    pub local_port: Option<u16>,
    pub ssh_target: String,
    pub remote_target: String,
    pub active_channels: usize,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyPromptInfo {
    pub host_entry: String,
    pub algorithm: String,
    pub fingerprint: String,
    pub openssh_key: String,
}

struct ClientHandler {
    ssh_host: String,
    ssh_port: u16,
    known_hosts: Arc<KnownHostsStore>,
    pending_prompt: Arc<Mutex<Option<HostKeyPromptInfo>>>,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key: std::borrow::Cow<'_, PublicKey> = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key: k, .. } => std::borrow::Cow::Borrowed(k),
            PublicKeyOrCertificate::Certificate(c) => {
                std::borrow::Cow::Owned(PublicKey::from(c.public_key().clone()))
            }
        };
        match self
            .known_hosts
            .verify_host_key(&self.ssh_host, self.ssh_port, key.as_ref())
        {
            Ok(HostKeyCheckResult::Trusted) => Ok(true),
            Ok(HostKeyCheckResult::Unknown {
                host_entry,
                algorithm,
                fingerprint,
                openssh_key,
            }) => {
                let mut guard = self.pending_prompt.lock().await;
                *guard = Some(HostKeyPromptInfo {
                    host_entry,
                    algorithm,
                    fingerprint,
                    openssh_key,
                });
                Ok(false)
            }
            Ok(HostKeyCheckResult::Mismatch {
                host_entry,
                expected_fingerprint,
                actual_fingerprint,
            }) => {
                tracing::error!(
                    "SSH host key mismatch for {host_entry}: expected {expected_fingerprint}, got {actual_fingerprint}"
                );
                Ok(false)
            }
            Err(err) => {
                tracing::error!("SSH known_hosts check error: {err}");
                Ok(false)
            }
        }
    }
}

struct ActiveTunnel {
    status: SshTunnelStatus,
    active_channels: Arc<AtomicUsize>,
    shutdown_tx: watch::Sender<bool>,
    task_handle: JoinHandle<()>,
}

pub struct SshTunnelManager {
    app_data_dir: PathBuf,
    tunnels: RwLock<HashMap<String, ActiveTunnel>>,
}

impl SshTunnelManager {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            app_data_dir,
            tunnels: RwLock::new(HashMap::new()),
        }
    }

    pub fn known_hosts_store(&self) -> KnownHostsStore {
        KnownHostsStore::new(&self.app_data_dir)
    }

    pub fn validate_config(config: &SshTunnelConfig) -> Result<(), AppError> {
        if !config.enabled {
            return Ok(());
        }
        if config.ssh_host.trim().is_empty() {
            return Err(AppError::Validation("SSH hostname is required".to_string()));
        }
        if config.ssh_port == 0 {
            return Err(AppError::Validation(
                "SSH port must be greater than 0".to_string(),
            ));
        }
        if config.ssh_username.trim().is_empty() {
            return Err(AppError::Validation("SSH username is required".to_string()));
        }
        if config.auth_method == SshAuthMethod::PrivateKey
            && config
                .private_key_path
                .as_deref()
                .unwrap_or("")
                .trim()
                .is_empty()
        {
            return Err(AppError::Validation(
                "Private key file path is required for key authentication".to_string(),
            ));
        }
        if !config.jump_hosts.is_empty() {
            return Err(AppError::Unsupported(
                "Chained SSH jump hosts are planned for a future release".to_string(),
            ));
        }
        Ok(())
    }

    pub async fn open_tunnel(
        &self,
        connection_id: &str,
        config: &SshTunnelConfig,
        remote_host: &str,
        remote_port: u16,
        ssh_password: Option<&str>,
        key_passphrase: Option<&str>,
    ) -> Result<u16, AppError> {
        Self::validate_config(config)?;
        self.close_tunnel(connection_id).await;

        let ssh_config = Arc::new(client::Config {
            inactivity_timeout: Some(Duration::from_secs(config.connect_timeout_secs.max(5) * 4)),
            keepalive_interval: Some(Duration::from_secs(config.keepalive_interval_secs.max(5))),
            ..Default::default()
        });

        let known_hosts = Arc::new(self.known_hosts_store());
        let pending_prompt = Arc::new(Mutex::new(None));
        let handler = ClientHandler {
            ssh_host: config.ssh_host.trim().to_string(),
            ssh_port: config.ssh_port,
            known_hosts,
            pending_prompt: Arc::clone(&pending_prompt),
        };

        let connect_fut = client::connect(
            ssh_config,
            (config.ssh_host.trim(), config.ssh_port),
            handler,
        );
        let timeout_dur = Duration::from_secs(config.connect_timeout_secs.max(3));

        let mut session = match tokio::time::timeout(timeout_dur, connect_fut).await {
            Ok(Ok(sess)) => sess,
            Ok(Err(err)) => {
                if let Some(prompt) = pending_prompt.lock().await.take() {
                    let payload = serde_json::to_string(&prompt)
                        .unwrap_or_else(|_| prompt.fingerprint.clone());
                    return Err(AppError::Security(format!("HOST_KEY_UNKNOWN:{payload}")));
                }
                return Err(AppError::Validation(format!(
                    "SSH connection failed: {err}"
                )));
            }
            Err(_) => {
                return Err(AppError::Validation(format!(
                    "SSH connection to {}:{} timed out after {}s",
                    config.ssh_host,
                    config.ssh_port,
                    timeout_dur.as_secs()
                )));
            }
        };

        let auth_ok = match config.auth_method {
            SshAuthMethod::Password => {
                let pwd = ssh_password
                    .ok_or_else(|| AppError::Validation("SSH password is required".to_string()))?;
                session
                    .authenticate_password(config.ssh_username.trim(), pwd)
                    .await
                    .map_err(|e| AppError::Security(format!("SSH password auth failed: {e}")))?
                    .success()
            }
            SshAuthMethod::PrivateKey => {
                let key_path = config
                    .private_key_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|p| !p.is_empty())
                    .ok_or_else(|| {
                        AppError::Validation("Private key path is required".to_string())
                    })?;
                let key = load_secret_key(Path::new(key_path), key_passphrase).map_err(|e| {
                    AppError::Security(format!("Failed to load SSH private key: {e}"))
                })?;
                let best_hash = session
                    .best_supported_rsa_hash()
                    .await
                    .ok()
                    .flatten()
                    .flatten();
                let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key), best_hash);
                session
                    .authenticate_publickey(config.ssh_username.trim(), key_with_alg)
                    .await
                    .map_err(|e| AppError::Security(format!("SSH key auth failed: {e}")))?
                    .success()
            }
            SshAuthMethod::Agent => {
                #[cfg(unix)]
                {
                    let mut agent = russh::keys::agent::client::AgentClient::connect_env()
                        .await
                        .map_err(|e| {
                            AppError::Security(format!("Failed to connect to SSH agent: {e}"))
                        })?;
                    let identities = agent.request_identities().await.map_err(|e| {
                        AppError::Security(format!("Failed to list SSH agent keys: {e}"))
                    })?;
                    let mut authenticated = false;
                    for identity in identities {
                        if let russh::keys::agent::AgentIdentity::PublicKey { key, .. } = identity {
                            if let Ok(res) = session
                                .authenticate_publickey_with(
                                    config.ssh_username.trim(),
                                    key,
                                    None,
                                    &mut agent,
                                )
                                .await
                            {
                                if res.success() {
                                    authenticated = true;
                                    break;
                                }
                            }
                        }
                    }
                    authenticated
                }
                #[cfg(not(unix))]
                {
                    return Err(AppError::Unsupported(
                        "SSH agent authentication is not supported on this platform yet"
                            .to_string(),
                    ));
                }
            }
        };

        if !auth_ok {
            return Err(AppError::Security(
                "SSH authentication was rejected by the remote server".to_string(),
            ));
        }

        let bind_port = config.local_port.unwrap_or(0);
        let listener = TcpListener::bind(("127.0.0.1", bind_port))
            .await
            .map_err(|e| {
                AppError::Storage(format!(
                    "Failed to bind local forwarding port 127.0.0.1:{bind_port}: {e}"
                ))
            })?;
        let bound_port = listener
            .local_addr()
            .map_err(|e| AppError::Internal(e.to_string()))?
            .port();

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let active_channels = Arc::new(AtomicUsize::new(0));
        let channels_counter = Arc::clone(&active_channels);
        let session = Arc::new(Mutex::new(session));
        let r_host = remote_host.trim().to_string();

        let task_handle = tokio::spawn(async move {
            loop {
                tokio::select! {
                    changed = shutdown_rx.changed() => {
                        if changed.is_ok() && *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        let Ok((mut tcp_stream, peer_addr)) = accepted else {
                            break;
                        };
                        let sess_ref = Arc::clone(&session);
                        let target_host = r_host.clone();
                        let counter = Arc::clone(&channels_counter);
                        let mut rx = shutdown_rx.clone();

                        tokio::spawn(async move {
                            counter.fetch_add(1, Ordering::Relaxed);
                            let channel_res = {
                                let guard = sess_ref.lock().await;
                                guard
                                    .channel_open_direct_tcpip(
                                        target_host,
                                        u32::from(remote_port),
                                        "127.0.0.1",
                                        u32::from(peer_addr.port()),
                                    )
                                    .await
                            };
                            if let Ok(channel) = channel_res {
                                let mut ssh_stream = channel.into_stream();
                                tokio::select! {
                                    _ = copy_bidirectional(&mut tcp_stream, &mut ssh_stream) => {}
                                    _ = rx.changed() => {}
                                }
                            }
                            counter.fetch_sub(1, Ordering::Relaxed);
                        });
                    }
                }
            }
            let guard = session.lock().await;
            let _ = guard
                .disconnect(russh::Disconnect::ByApplication, "Closed", "en")
                .await;
        });

        let status = SshTunnelStatus {
            connection_id: connection_id.to_string(),
            state: TunnelState::Connected,
            local_port: Some(bound_port),
            ssh_target: format!("{}:{}", config.ssh_host.trim(), config.ssh_port),
            remote_target: format!("{}:{}", remote_host.trim(), remote_port),
            active_channels: 0,
            error_message: None,
        };

        let mut tunnels = self.tunnels.write().await;
        tunnels.insert(
            connection_id.to_string(),
            ActiveTunnel {
                status,
                active_channels,
                shutdown_tx,
                task_handle,
            },
        );

        Ok(bound_port)
    }

    pub async fn close_tunnel(&self, connection_id: &str) {
        let removed = {
            let mut tunnels = self.tunnels.write().await;
            tunnels.remove(connection_id)
        };
        if let Some(tunnel) = removed {
            let _ = tunnel.shutdown_tx.send(true);
            tunnel.task_handle.abort();
        }
    }

    pub async fn list_statuses(&self) -> Vec<SshTunnelStatus> {
        let tunnels = self.tunnels.read().await;
        tunnels
            .values()
            .map(|t| {
                let mut s = t.status.clone();
                s.active_channels = t.active_channels.load(Ordering::Relaxed);
                s
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ssh_tunnel_config() {
        let mut cfg = SshTunnelConfig {
            enabled: true,
            ssh_host: "".to_string(),
            ssh_port: 22,
            ssh_username: "ubuntu".to_string(),
            ..Default::default()
        };
        assert!(SshTunnelManager::validate_config(&cfg).is_err());

        cfg.ssh_host = "bastion.example.com".to_string();
        cfg.auth_method = SshAuthMethod::PrivateKey;
        cfg.private_key_path = None;
        assert!(SshTunnelManager::validate_config(&cfg).is_err());

        cfg.private_key_path = Some("/Users/test/.ssh/id_ed25519".to_string());
        assert!(SshTunnelManager::validate_config(&cfg).is_ok());
    }
}
