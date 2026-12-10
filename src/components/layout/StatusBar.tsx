import { useStudioStore } from "@/stores/useStudioStore";
import { cn } from "@/utils/cn";

export function StatusBar() {
  const { appInfo, connections, connectionStatuses, activeConnectionId } =
    useStudioStore();

  const activeConn = connections.find((c) => c.id === activeConnectionId);
  const runtime = activeConnectionId ? connectionStatuses[activeConnectionId] : undefined;
  const state = runtime?.state ?? "disconnected";

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between border-t bg-panel px-3 text-[11px] text-muted-foreground">
      <div className="flex items-center gap-3">
        <span className="flex items-center gap-1.5">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              state === "connected"
                ? "bg-status-connected"
                : state === "connecting"
                  ? "bg-status-warning"
                  : state === "error"
                    ? "bg-status-error"
                    : "bg-muted-foreground/50",
            )}
          />
          <span>{activeConn ? `${activeConn.name} (${state})` : "Disconnected"}</span>
        </span>
        <span className="hidden sm:inline">
          Database: {runtime?.activeDatabase || activeConn?.database || "none"}
        </span>
        {activeConn?.readOnly && (
          <span className="rounded border border-status-warning/50 px-1 text-[10px] font-medium text-status-warning">
            READ-ONLY
          </span>
        )}
        <span className="hidden sm:inline">Tx: idle</span>
      </div>
      <div className="flex items-center gap-3 font-mono">
        {appInfo && (
          <span>
            {appInfo.platform}/{appInfo.arch} v{appInfo.version}
          </span>
        )}
      </div>
    </footer>
  );
}
