import * as React from "react";
import { Ban, Loader2, RefreshCw, Skull } from "lucide-react";
import { Button } from "@/components/common/Button";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { AdminSnapshot } from "@/types/studio";

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AdminMonitorTab() {
  const { activeConnectionId, addLog } = useStudioStore();
  const [snapshot, setSnapshot] = React.useState<AdminSnapshot | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmTerminatePid, setConfirmTerminatePid] = React.useState<number | null>(
    null,
  );
  const [section, setSection] = React.useState<
    "sessions" | "locks" | "tables" | "settings"
  >("sessions");

  const loadSnapshot = React.useCallback(async () => {
    if (!activeConnectionId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await studioApi.getAdminSnapshot(activeConnectionId);
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeConnectionId]);

  React.useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleCancel = async (pid: number) => {
    if (!activeConnectionId) return;
    try {
      await studioApi.adminCancelBackend(activeConnectionId, pid);
      addLog("warn", `Sent query cancel to PID ${pid}`);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTerminate = async (pid: number) => {
    if (!activeConnectionId) return;
    try {
      await studioApi.adminTerminateBackend(activeConnectionId, pid);
      addLog("warn", `Terminated session PID ${pid}`);
      setConfirmTerminatePid(null);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!activeConnectionId) {
    return (
      <div className="p-6 text-xs text-muted-foreground">
        Select and connect to a PostgreSQL database to view server sessions, locks, and
        statistics.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-auto p-4 text-xs space-y-4">
      <div className="flex items-center justify-between border-b pb-3">
        <div>
          <h2 className="text-base font-semibold">PostgreSQL Server Monitor</h2>
          {snapshot && (
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              {snapshot.serverVersion}
            </p>
          )}
        </div>

        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void loadSnapshot()}
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span>Refresh</span>
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-destructive/40 bg-destructive/10 p-2.5 text-destructive"
        >
          {error}
        </div>
      )}

      {snapshot?.databaseStats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Database" value={snapshot.databaseStats.database} />
          <StatCard
            label="Active Backends"
            value={String(snapshot.databaseStats.numBackends)}
          />
          <StatCard
            label="Cache Hit Ratio"
            value={`${snapshot.databaseStats.cacheHitRatio.toFixed(2)}%`}
          />
          <StatCard
            label="Database Size"
            value={formatBytes(snapshot.databaseStats.sizeBytes)}
          />
        </div>
      )}

      <div className="flex gap-1 border-b pb-2">
        {(["sessions", "locks", "tables", "settings"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setSection(tab)}
            className={`rounded px-3 py-1 capitalize font-medium ${
              section === tab
                ? "bg-secondary text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {confirmTerminatePid !== null && (
        <div className="flex items-center justify-between rounded border border-destructive/40 bg-destructive/10 p-2.5">
          <span>
            Confirm terminating backend session <strong>PID {confirmTerminatePid}</strong>
            ?
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirmTerminatePid(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => void handleTerminate(confirmTerminatePid)}
            >
              Terminate Session
            </Button>
          </div>
        </div>
      )}

      {snapshot && section === "sessions" && (
        <div className="overflow-auto rounded border">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            <thead className="bg-panel">
              <tr>
                <th className="border-b px-2 py-1.5">PID</th>
                <th className="border-b px-2 py-1.5">User</th>
                <th className="border-b px-2 py-1.5">State</th>
                <th className="border-b px-2 py-1.5">Duration</th>
                <th className="border-b px-2 py-1.5">Query</th>
                <th className="border-b px-2 py-1.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {snapshot.sessions.map((s) => (
                <tr key={s.pid} className="hover:bg-accent/40">
                  <td className="px-2 py-1.5">{s.pid}</td>
                  <td className="px-2 py-1.5">{s.username}</td>
                  <td className="px-2 py-1.5">{s.state}</td>
                  <td className="px-2 py-1.5">{s.durationSecs.toFixed(1)}s</td>
                  <td className="max-w-xs truncate px-2 py-1.5">{s.query}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => void handleCancel(s.pid)}
                        title="Cancel Query (pg_cancel_backend)"
                        className="rounded p-1 hover:bg-accent"
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmTerminatePid(s.pid)}
                        title="Terminate Session (pg_terminate_backend)"
                        className="rounded p-1 text-destructive hover:bg-accent"
                      >
                        <Skull className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {snapshot && section === "locks" && (
        <div className="overflow-auto rounded border">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            <thead className="bg-panel">
              <tr>
                <th className="border-b px-2 py-1.5">PID</th>
                <th className="border-b px-2 py-1.5">Relation</th>
                <th className="border-b px-2 py-1.5">Mode</th>
                <th className="border-b px-2 py-1.5">Granted</th>
                <th className="border-b px-2 py-1.5">Blocking PIDs</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {snapshot.locks.map((l, idx) => (
                <tr key={`${l.pid}-${idx}`}>
                  <td className="px-2 py-1.5">{l.pid}</td>
                  <td className="px-2 py-1.5">{l.relation ?? "-"}</td>
                  <td className="px-2 py-1.5">{l.mode}</td>
                  <td className="px-2 py-1.5">{l.granted ? "YES" : "NO"}</td>
                  <td className="px-2 py-1.5">
                    {l.blockingPids.length > 0 ? l.blockingPids.join(", ") : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {snapshot && section === "tables" && (
        <div className="overflow-auto rounded border">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            <thead className="bg-panel">
              <tr>
                <th className="border-b px-2 py-1.5">Table</th>
                <th className="border-b px-2 py-1.5">Total Size</th>
                <th className="border-b px-2 py-1.5">Index Size</th>
                <th className="border-b px-2 py-1.5">Live Rows</th>
                <th className="border-b px-2 py-1.5">Seq / Idx Scans</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {snapshot.tableStats.map((t) => (
                <tr key={`${t.schema}.${t.table}`}>
                  <td className="px-2 py-1.5">
                    {t.schema}.{t.table}
                  </td>
                  <td className="px-2 py-1.5">{formatBytes(t.totalBytes)}</td>
                  <td className="px-2 py-1.5">{formatBytes(t.indexBytes)}</td>
                  <td className="px-2 py-1.5">{t.liveRows}</td>
                  <td className="px-2 py-1.5">
                    {t.seqScan} / {t.idxScan ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {snapshot && section === "settings" && (
        <div className="overflow-auto rounded border">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            <thead className="bg-panel">
              <tr>
                <th className="border-b px-2 py-1.5">Setting</th>
                <th className="border-b px-2 py-1.5">Value</th>
                <th className="border-b px-2 py-1.5">Category</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {snapshot.settings.map((st) => (
                <tr key={st.name}>
                  <td className="px-2 py-1.5">{st.name}</td>
                  <td className="px-2 py-1.5">
                    {st.setting} {st.unit ?? ""}
                  </td>
                  <td className="px-2 py-1.5 text-muted-foreground">{st.category}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border bg-card p-3">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-1 truncate font-mono text-sm font-semibold">{value}</div>
    </div>
  );
}
