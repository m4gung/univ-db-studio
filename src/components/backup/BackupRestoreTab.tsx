import * as React from "react";
import {
  CheckCircle2,
  HardDriveDownload,
  HardDriveUpload,
  Loader2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type {
  BackupFormat,
  BackupProcessResult,
  BackupScope,
  PgToolInfo,
} from "@/types/studio";

export function BackupRestoreTab() {
  const { activeConnectionId, connections, addLog } = useStudioStore();
  const activeConn = connections.find((c) => c.id === activeConnectionId);

  const [tools, setTools] = React.useState<PgToolInfo[]>([]);
  const [mode, setMode] = React.useState<"backup" | "restore">("backup");
  const [outputPath, setOutputPath] = React.useState("");
  const [scope, setScope] = React.useState<BackupScope>("full");
  const [format, setFormat] = React.useState<BackupFormat>("custom");
  const [compression, setCompression] = React.useState(6);
  const [tablesText, setTablesText] = React.useState("");

  const [inputPath, setInputPath] = React.useState("");
  const [cleanBeforeRestore, setCleanBeforeRestore] = React.useState(false);
  const [singleTransaction, setSingleTransaction] = React.useState(true);
  const [confirmRestore, setConfirmRestore] = React.useState(false);

  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<BackupProcessResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    void studioApi.detectPgTools().then(setTools);
  }, []);

  const pickOutput = async () => {
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const ext = format === "custom" ? "dump" : "sql";
      const chosen = await save({
        defaultPath: `${activeConn?.database || "backup"}.${ext}`,
      });
      if (chosen) setOutputPath(chosen);
    } catch {
      // Ignore in browser tests
    }
  };

  const pickInput = async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const chosen = await open({
        multiple: false,
        filters: [{ name: "PostgreSQL Backup", extensions: ["dump", "sql", "bak"] }],
      });
      if (typeof chosen === "string") setInputPath(chosen);
    } catch {
      // Ignore in browser tests
    }
  };

  const handleBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConnectionId) {
      setError("Select an active PostgreSQL connection first.");
      return;
    }
    setError(null);
    setResult(null);
    setRunning(true);
    try {
      const tables = tablesText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await studioApi.runDatabaseBackup(activeConnectionId, {
        outputPath,
        scope,
        format,
        compressionLevel: format === "custom" ? compression : null,
        tables,
      });
      setResult(res);
      addLog("info", res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      addLog("error", `Backup failed: ${msg}`);
    } finally {
      setRunning(false);
    }
  };

  const handleRestore = async () => {
    if (!activeConnectionId) {
      setError("Select an active PostgreSQL connection first.");
      return;
    }
    setError(null);
    setResult(null);
    setRunning(true);
    try {
      const res = await studioApi.runDatabaseRestore(activeConnectionId, {
        inputPath,
        cleanBeforeRestore,
        singleTransaction,
      });
      setResult(res);
      setConfirmRestore(false);
      addLog("info", res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      addLog("error", `Restore failed: ${msg}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 overflow-auto p-6 text-xs">
      <div className="flex items-center justify-between border-b pb-3">
        <div>
          <h2 className="text-base font-semibold">PostgreSQL Backup & Restore</h2>
          <p className="text-muted-foreground">
            Target:{" "}
            {activeConn
              ? `${activeConn.name} (${activeConn.database})`
              : "No connection selected"}
          </p>
        </div>

        <div className="flex gap-1 rounded-md border bg-panel p-0.5">
          <button
            type="button"
            onClick={() => setMode("backup")}
            className={`rounded px-3 py-1 font-medium ${
              mode === "backup" ? "bg-background shadow-sm" : "text-muted-foreground"
            }`}
          >
            Backup (pg_dump)
          </button>
          <button
            type="button"
            onClick={() => setMode("restore")}
            className={`rounded px-3 py-1 font-medium ${
              mode === "restore" ? "bg-background shadow-sm" : "text-muted-foreground"
            }`}
          >
            Restore (pg_restore / psql)
          </button>
        </div>
      </div>

      {/* Native CLI tools detection */}
      <div className="grid grid-cols-3 gap-2">
        {tools.map((tool) => (
          <div key={tool.name} className="rounded border bg-card p-2.5">
            <div className="flex items-center justify-between font-mono font-medium">
              <span>{tool.name}</span>
              <span
                className={tool.available ? "text-status-connected" : "text-status-error"}
              >
                {tool.available ? "READY" : "MISSING"}
              </span>
            </div>
            <div className="mt-1 truncate text-[11px] text-muted-foreground">
              {tool.version ?? "Not found in PATH"}
            </div>
          </div>
        ))}
      </div>

      {mode === "backup" ? (
        <form onSubmit={handleBackup} className="space-y-3 rounded-lg border bg-card p-4">
          <div className="space-y-1">
            <label htmlFor="backup-output" className="block font-medium">
              Output File
            </label>
            <div className="flex gap-2">
              <input
                id="backup-output"
                type="text"
                placeholder="/path/to/backup.dump"
                value={outputPath}
                onChange={(e) => setOutputPath(e.target.value)}
                className="h-8 flex-1 rounded border bg-background px-2.5 font-mono"
              />
              <Button type="button" variant="outline" onClick={() => void pickOutput()}>
                Browse
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="backup-format" className="block font-medium">
                Format
              </label>
              <select
                id="backup-format"
                value={format}
                onChange={(e) => setFormat(e.target.value as BackupFormat)}
                className="h-8 w-full rounded border bg-background px-2"
              >
                <option value="custom">Custom (-Fc)</option>
                <option value="plain_sql">Plain SQL (-Fp)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="backup-scope" className="block font-medium">
                Scope
              </label>
              <select
                id="backup-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value as BackupScope)}
                className="h-8 w-full rounded border bg-background px-2"
              >
                <option value="full">Full Database</option>
                <option value="schema_only">Schema Only</option>
                <option value="data_only">Data Only</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="backup-comp" className="block font-medium">
                Compression (0-9)
              </label>
              <input
                id="backup-comp"
                type="number"
                min={0}
                max={9}
                disabled={format !== "custom"}
                value={compression}
                onChange={(e) => setCompression(Number(e.target.value))}
                className="h-8 w-full rounded border bg-background px-2.5 font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="backup-tables" className="block font-medium">
              Selected Tables (optional, comma-separated, e.g. public.users,
              public.orders)
            </label>
            <input
              id="backup-tables"
              type="text"
              value={tablesText}
              onChange={(e) => setTablesText(e.target.value)}
              className="h-8 w-full rounded border bg-background px-2.5 font-mono"
            />
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" disabled={running}>
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <HardDriveDownload className="h-3.5 w-3.5" />
              )}
              <span>Run Backup</span>
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3 rounded-lg border bg-card p-4">
          <div className="space-y-1">
            <label htmlFor="restore-input" className="block font-medium">
              Backup File (.dump or .sql)
            </label>
            <div className="flex gap-2">
              <input
                id="restore-input"
                type="text"
                placeholder="/path/to/backup.dump"
                value={inputPath}
                onChange={(e) => setInputPath(e.target.value)}
                className="h-8 flex-1 rounded border bg-background px-2.5 font-mono"
              />
              <Button type="button" variant="outline" onClick={() => void pickInput()}>
                Browse
              </Button>
            </div>
          </div>

          <div className="flex gap-4">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cleanBeforeRestore}
                onChange={(e) => setCleanBeforeRestore(e.target.checked)}
              />
              <span>Clean (--clean --if-exists)</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={singleTransaction}
                onChange={(e) => setSingleTransaction(e.target.checked)}
              />
              <span>Single Transaction</span>
            </label>
          </div>

          {confirmRestore ? (
            <div className="flex items-center justify-between rounded border border-status-warning/40 bg-status-warning/10 p-3">
              <span>
                Confirm restore into <strong>{activeConn?.database ?? "database"}</strong>
                ? This may modify or overwrite existing objects.
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setConfirmRestore(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={running}
                  onClick={() => void handleRestore()}
                >
                  Confirm Restore
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end pt-2">
              <Button
                type="button"
                variant="destructive"
                disabled={running || !inputPath.trim()}
                onClick={() => setConfirmRestore(true)}
              >
                <HardDriveUpload className="h-3.5 w-3.5" />
                <span>Restore Database</span>
              </Button>
            </div>
          )}
        </div>
      )}

      {result && (
        <div className="space-y-2 rounded border border-status-connected/40 bg-status-connected/10 p-3">
          <div className="flex items-center gap-2 font-medium text-status-connected">
            <CheckCircle2 className="h-4 w-4" />
            <span>
              {result.message} (exit code {result.exitCode})
            </span>
          </div>
          {result.stderr && (
            <pre className="max-h-36 overflow-auto rounded bg-background p-2 font-mono text-[11px]">
              {result.stderr}
            </pre>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded border border-destructive/40 bg-destructive/10 p-3 text-destructive"
        >
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
