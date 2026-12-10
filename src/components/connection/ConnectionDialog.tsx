import * as React from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { useStudioStore } from "@/stores/useStudioStore";
import type {
  ConnectionProfile,
  ConnectionTestResult,
  HostKeyPromptInfo,
  SshAuthMethod,
  SshTunnelConfig,
  SslMode,
} from "@/types/studio";

function defaultSshTunnel(): SshTunnelConfig {
  return {
    enabled: false,
    sshHost: "",
    sshPort: 22,
    sshUsername: "",
    authMethod: "password",
    privateKeyPath: null,
    localPort: null,
    keepaliveIntervalSecs: 15,
    connectTimeoutSecs: 15,
    hasSavedPassword: false,
    hasSavedPassphrase: false,
  };
}

function emptyProfile(): ConnectionProfile {
  return {
    id: "",
    name: "Local PostgreSQL",
    engine: "postgresql",
    host: "127.0.0.1",
    port: 5432,
    database: "postgres",
    username: "postgres",
    sslMode: "prefer",
    connectTimeoutSecs: 10,
    applicationName: "Universal DB Studio",
    readOnly: false,
    folder: null,
    color: null,
    isFavorite: false,
    tags: [],
    extraParams: {},
    hasSavedPassword: false,
    sshTunnel: defaultSshTunnel(),
  };
}

function extractHostKeyPrompt(err: unknown): HostKeyPromptInfo | null {
  const raw =
    err && typeof err === "object" && "message" in err
      ? String((err as { message: unknown }).message)
      : String(err);
  const marker = "HOST_KEY_UNKNOWN:";
  const idx = raw.indexOf(marker);
  if (idx === -1) return null;
  try {
    return JSON.parse(raw.slice(idx + marker.length)) as HostKeyPromptInfo;
  } catch {
    return null;
  }
}

export function ConnectionDialog() {
  const {
    connectionDialogOpen,
    editingConnection,
    closeConnectionDialog,
    saveConnection,
    testConnection,
    connectDatabase,
    trustSshHostKey,
  } = useStudioStore();

  const [draft, setDraft] = React.useState<ConnectionProfile>(emptyProfile);
  const [password, setPassword] = React.useState("");
  const [sshPassword, setSshPassword] = React.useState("");
  const [sshPassphrase, setSshPassphrase] = React.useState("");
  const [clearSavedPassword, setClearSavedPassword] = React.useState(false);
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, connectionDialogOpen);
  const [testResult, setTestResult] = React.useState<ConnectionTestResult | null>(null);
  const [hostKeyPrompt, setHostKeyPrompt] = React.useState<HostKeyPromptInfo | null>(
    null,
  );
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (connectionDialogOpen) {
      const base = editingConnection ? { ...editingConnection } : emptyProfile();
      if (!base.sshTunnel) {
        base.sshTunnel = defaultSshTunnel();
      }
      setDraft(base);
      setPassword("");
      setSshPassword("");
      setSshPassphrase("");
      setClearSavedPassword(false);
      setShowAdvanced(false);
      setTestResult(null);
      setHostKeyPrompt(null);
      setError(null);
    }
  }, [connectionDialogOpen, editingConnection]);

  if (!connectionDialogOpen) {
    return null;
  }

  const ssh = draft.sshTunnel ?? defaultSshTunnel();

  const updateSsh = (partial: Partial<SshTunnelConfig>) => {
    setDraft((prev) => ({
      ...prev,
      sshTunnel: { ...(prev.sshTunnel ?? defaultSshTunnel()), ...partial },
    }));
  };

  const validate = (): string | null => {
    if (!draft.name.trim()) return "Connection name is required.";
    if (!draft.host.trim()) return "Host is required.";
    if (draft.port < 1 || draft.port > 65535) return "Port must be between 1 and 65535.";
    if (!draft.username.trim()) return "Username is required.";
    if (ssh.enabled) {
      if (!ssh.sshHost.trim()) return "SSH hostname is required.";
      if (ssh.sshPort < 1 || ssh.sshPort > 65535)
        return "SSH port must be between 1 and 65535.";
      if (!ssh.sshUsername.trim()) return "SSH username is required.";
      if (ssh.authMethod === "private_key" && !ssh.privateKeyPath?.trim()) {
        return "Private key file path is required for key authentication.";
      }
    }
    return null;
  };

  const handleTest = async () => {
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setHostKeyPrompt(null);
    setTestResult(null);
    setTesting(true);
    try {
      const result = await testConnection(
        draft,
        password || undefined,
        sshPassword || undefined,
        sshPassphrase || undefined,
      );
      setTestResult(result);
    } catch (err) {
      const prompt = extractHostKeyPrompt(err);
      if (prompt) {
        setHostKeyPrompt(prompt);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setTesting(false);
    }
  };

  const handleTrustAndRetry = async () => {
    if (!hostKeyPrompt) return;
    setError(null);
    try {
      await trustSshHostKey(ssh.sshHost, ssh.sshPort, hostKeyPrompt.opensshKey);
      setHostKeyPrompt(null);
      await handleTest();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async (connectAfter: boolean) => {
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setHostKeyPrompt(null);
    setSaving(true);
    try {
      const saved = await saveConnection({
        profile: draft,
        password: password || undefined,
        clearSavedPassword,
        sshPassword: sshPassword || undefined,
        sshPassphrase: sshPassphrase || undefined,
      });
      if (connectAfter) {
        await connectDatabase(saved.id, password || undefined);
      }
      closeConnectionDialog();
    } catch (err) {
      const prompt = extractHostKeyPrompt(err);
      if (prompt) {
        setHostKeyPrompt(prompt);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="connection-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-xl rounded-lg border bg-card text-card-foreground shadow-xl"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="connection-dialog-title" className="text-sm font-semibold">
            {editingConnection
              ? "Edit PostgreSQL Connection"
              : "New PostgreSQL Connection"}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={closeConnectionDialog}
            aria-label="Close Connection Dialog"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave(false);
          }}
          className="max-h-[75vh] space-y-3 overflow-y-auto p-4 text-xs"
        >
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1">
              <label htmlFor="conn-name" className="block font-medium">
                Connection Name
              </label>
              <input
                id="conn-name"
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="conn-folder" className="block font-medium">
                Folder
              </label>
              <input
                id="conn-folder"
                type="text"
                placeholder="e.g. Local"
                value={draft.folder ?? ""}
                onChange={(e) => setDraft({ ...draft, folder: e.target.value || null })}
                className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1">
              <label htmlFor="conn-host" className="block font-medium">
                Host
              </label>
              <input
                id="conn-host"
                type="text"
                value={draft.host}
                onChange={(e) => setDraft({ ...draft, host: e.target.value })}
                className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="conn-port" className="block font-medium">
                Port
              </label>
              <input
                id="conn-port"
                type="number"
                min={1}
                max={65535}
                value={draft.port}
                onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
                className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="conn-db" className="block font-medium">
                Database
              </label>
              <input
                id="conn-db"
                type="text"
                value={draft.database}
                onChange={(e) => setDraft({ ...draft, database: e.target.value })}
                className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="conn-user" className="block font-medium">
                Username
              </label>
              <input
                id="conn-user"
                type="text"
                value={draft.username}
                onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="conn-password" className="block font-medium">
                Password (stored in macOS Keychain)
              </label>
              {draft.hasSavedPassword && !clearSavedPassword && (
                <button
                  type="button"
                  onClick={() => setClearSavedPassword(true)}
                  className="text-[11px] text-destructive hover:underline"
                >
                  Clear saved password
                </button>
              )}
            </div>
            <input
              id="conn-password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (e.target.value) setClearSavedPassword(false);
              }}
              placeholder={
                draft.hasSavedPassword && !clearSavedPassword
                  ? "Saved in Keychain (leave blank to keep)"
                  : "Enter password"
              }
              className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div className="flex items-center gap-4 pt-1">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.isFavorite}
                onChange={(e) => setDraft({ ...draft, isFavorite: e.target.checked })}
              />
              <span>Favorite</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.readOnly}
                onChange={(e) => setDraft({ ...draft, readOnly: e.target.checked })}
              />
              <span>Read-only session</span>
            </label>
          </div>

          {/* SSH Tunnel Configuration */}
          <div className="rounded-md border bg-panel/50">
            <div className="flex items-center justify-between px-3 py-2">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={ssh.enabled}
                  onChange={(e) => updateSsh({ enabled: e.target.checked })}
                />
                <span>Use SSH Tunnel (Local Port Forwarding)</span>
              </label>
            </div>

            {ssh.enabled && (
              <div className="space-y-3 border-t p-3">
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2 space-y-1">
                    <label htmlFor="ssh-host" className="block font-medium">
                      SSH Hostname
                    </label>
                    <input
                      id="ssh-host"
                      type="text"
                      placeholder="bastion.example.com"
                      value={ssh.sshHost}
                      onChange={(e) => updateSsh({ sshHost: e.target.value })}
                      className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ssh-port" className="block font-medium">
                      SSH Port
                    </label>
                    <input
                      id="ssh-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={ssh.sshPort}
                      onChange={(e) => updateSsh({ sshPort: Number(e.target.value) })}
                      className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="ssh-user" className="block font-medium">
                      SSH Username
                    </label>
                    <input
                      id="ssh-user"
                      type="text"
                      value={ssh.sshUsername}
                      onChange={(e) => updateSsh({ sshUsername: e.target.value })}
                      className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ssh-auth" className="block font-medium">
                      Authentication
                    </label>
                    <select
                      id="ssh-auth"
                      value={ssh.authMethod}
                      onChange={(e) =>
                        updateSsh({
                          authMethod: e.target.value as SshAuthMethod,
                        })
                      }
                      className="h-8 w-full rounded-md border bg-background px-2 focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="password">Password</option>
                      <option value="private_key">Private Key</option>
                      <option value="agent">SSH Agent</option>
                    </select>
                  </div>
                </div>

                {ssh.authMethod === "password" && (
                  <div className="space-y-1">
                    <label htmlFor="ssh-password" className="block font-medium">
                      SSH Password
                    </label>
                    <input
                      id="ssh-password"
                      type="password"
                      value={sshPassword}
                      onChange={(e) => setSshPassword(e.target.value)}
                      placeholder={
                        ssh.hasSavedPassword
                          ? "Saved in Keychain (leave blank to keep)"
                          : "Enter SSH password"
                      }
                      className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                )}

                {ssh.authMethod === "private_key" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="ssh-key-path" className="block font-medium">
                        Private Key Path
                      </label>
                      <input
                        id="ssh-key-path"
                        type="text"
                        placeholder="~/.ssh/id_ed25519"
                        value={ssh.privateKeyPath ?? ""}
                        onChange={(e) =>
                          updateSsh({ privateKeyPath: e.target.value || null })
                        }
                        className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ssh-passphrase" className="block font-medium">
                        Key Passphrase (optional)
                      </label>
                      <input
                        id="ssh-passphrase"
                        type="password"
                        value={sshPassphrase}
                        onChange={(e) => setSshPassphrase(e.target.value)}
                        placeholder={
                          ssh.hasSavedPassphrase
                            ? "Saved in Keychain"
                            : "Leave blank if unencrypted"
                        }
                        className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="ssh-local-port" className="block font-medium">
                      Local Port (blank = auto)
                    </label>
                    <input
                      id="ssh-local-port"
                      type="number"
                      min={1024}
                      max={65535}
                      placeholder="Auto"
                      value={ssh.localPort ?? ""}
                      onChange={(e) =>
                        updateSsh({
                          localPort: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ssh-keepalive" className="block font-medium">
                      Keep-alive (sec)
                    </label>
                    <input
                      id="ssh-keepalive"
                      type="number"
                      min={5}
                      max={300}
                      value={ssh.keepaliveIntervalSecs}
                      onChange={(e) =>
                        updateSsh({
                          keepaliveIntervalSecs: Number(e.target.value),
                        })
                      }
                      className="h-8 w-full rounded-md border bg-background px-2.5 font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Progressive Disclosure: Advanced SSL & Timeout Options */}
          <div className="rounded-md border bg-panel/50">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-left font-medium hover:bg-accent/50"
            >
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>Advanced SSL & Timeout Options</span>
            </button>

            {showAdvanced && (
              <div className="grid grid-cols-2 gap-3 border-t p-3">
                <div className="space-y-1">
                  <label htmlFor="conn-ssl" className="block font-medium">
                    SSL Mode
                  </label>
                  <select
                    id="conn-ssl"
                    value={draft.sslMode}
                    onChange={(e) =>
                      setDraft({ ...draft, sslMode: e.target.value as SslMode })
                    }
                    className="h-8 w-full rounded-md border bg-background px-2 focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="disable">Disable</option>
                    <option value="prefer">Prefer</option>
                    <option value="require">Require</option>
                    <option value="verify_ca">Verify CA</option>
                    <option value="verify_full">Verify Full</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="conn-timeout" className="block font-medium">
                    Timeout (sec)
                  </label>
                  <input
                    id="conn-timeout"
                    type="number"
                    min={1}
                    max={300}
                    value={draft.connectTimeoutSecs}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        connectTimeoutSecs: Number(e.target.value),
                      })
                    }
                    className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>

                <div className="col-span-2 space-y-1">
                  <label htmlFor="conn-appname" className="block font-medium">
                    Application Name
                  </label>
                  <input
                    id="conn-appname"
                    type="text"
                    value={draft.applicationName}
                    onChange={(e) =>
                      setDraft({ ...draft, applicationName: e.target.value })
                    }
                    className="h-8 w-full rounded-md border bg-background px-2.5 focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>
            )}
          </div>

          {hostKeyPrompt && (
            <div className="space-y-2 rounded-md border border-status-warning/50 bg-status-warning/10 p-3 text-xs">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" />
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold">
                    Unknown SSH Host Key for {hostKeyPrompt.hostEntry}
                  </div>
                  <div className="font-mono text-[11px] break-all text-muted-foreground">
                    {hostKeyPrompt.algorithm} {hostKeyPrompt.fingerprint}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Verify this fingerprint before trusting. Unknown hosts are never
                    trusted automatically.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setHostKeyPrompt(null)}
                >
                  Reject
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleTrustAndRetry()}
                >
                  Trust Host Key & Retry
                </Button>
              </div>
            </div>
          )}

          {testResult && (
            <div className="flex items-start gap-2 rounded-md border border-status-connected/40 bg-status-connected/10 p-2.5 text-xs">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-status-connected" />
              <div className="min-w-0">
                <div className="font-medium">{testResult.message}</div>
                {testResult.serverVersion && (
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    {testResult.serverVersion}
                  </div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
            >
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-between border-t pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleTest()}
              disabled={testing || saving}
            >
              {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Test Connection</span>
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={closeConnectionDialog}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" variant="secondary" disabled={saving}>
                Save
              </Button>
              <Button
                type="button"
                onClick={() => void handleSave(true)}
                disabled={saving}
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Save & Connect</span>
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
