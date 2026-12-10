import { ResultGrid } from "@/components/data-grid/ResultGrid";
import { Button } from "@/components/common/Button";
import { useStudioStore } from "@/stores/useStudioStore";
import type { BottomPanelTab } from "@/types/studio";
import { cn } from "@/utils/cn";

const BOTTOM_TABS: { id: BottomPanelTab; label: string }[] = [
  { id: "results", label: "Results" },
  { id: "messages", label: "Messages" },
  { id: "history", label: "History" },
  { id: "logs", label: "Logs" },
];

export function BottomPanel() {
  const {
    layout,
    bottomTab,
    setBottomTab,
    logs,
    lastQueryResult,
    lastQueryMessage,
    lastQueryError,
    queryHistory,
    clearQueryHistory,
    openSqlTab,
  } = useStudioStore();

  if (!layout.bottomPanelVisible) {
    return null;
  }

  return (
    <section
      style={{ height: layout.bottomPanelHeight }}
      className="flex shrink-0 flex-col border-t bg-panel"
      aria-label="Workspace Output Panel"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b px-2">
        <div className="flex items-center gap-1">
          {BOTTOM_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setBottomTab(tab.id)}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                bottomTab === tab.id
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
              {tab.id === "logs" && logs.length > 0 && (
                <span className="ml-1.5 rounded bg-secondary px-1 text-[10px]">
                  {logs.length}
                </span>
              )}
              {tab.id === "history" && queryHistory.length > 0 && (
                <span className="ml-1.5 rounded bg-secondary px-1 text-[10px]">
                  {queryHistory.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {bottomTab === "history" && queryHistory.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-[11px]"
            onClick={() => void clearQueryHistory()}
          >
            Clear History
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-background text-xs">
        {bottomTab === "results" &&
          (lastQueryResult && lastQueryResult.columns.length > 0 ? (
            <ResultGrid result={lastQueryResult} />
          ) : (
            <p className="p-3 text-muted-foreground">
              {lastQueryMessage ??
                "Execute a SELECT or EXPLAIN query to view results here."}
            </p>
          ))}

        {bottomTab === "messages" && (
          <div className="p-3 font-mono text-xs space-y-2">
            {lastQueryError && (
              <div className="rounded border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
                {lastQueryError}
              </div>
            )}
            {lastQueryMessage && !lastQueryError && (
              <div className="rounded border border-status-connected/40 bg-status-connected/10 p-2.5 text-foreground">
                {lastQueryMessage}
              </div>
            )}
            {!lastQueryError && !lastQueryMessage && (
              <p className="font-sans text-muted-foreground">
                No database server messages yet.
              </p>
            )}
          </div>
        )}

        {bottomTab === "history" &&
          (queryHistory.length === 0 ? (
            <p className="p-3 text-muted-foreground">Query history is empty.</p>
          ) : (
            <ul className="divide-y">
              {queryHistory.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 px-3 py-2 hover:bg-accent/50"
                >
                  <button
                    type="button"
                    onClick={() => openSqlTab("History Query", item.sqlText)}
                    className="min-w-0 flex-1 text-left"
                    title="Click to open in new SQL tab"
                  >
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <span
                        className={
                          item.status === "success"
                            ? "text-status-connected font-medium"
                            : "text-status-error font-medium"
                        }
                      >
                        {item.status.toUpperCase()}
                      </span>
                      <span>{item.connectionName}</span>
                      <span>{item.durationMs} ms</span>
                      <span>{item.rowCount} rows</span>
                    </div>
                    <pre className="mt-1 truncate font-mono text-xs text-foreground">
                      {item.sqlText}
                    </pre>
                  </button>
                </li>
              ))}
            </ul>
          ))}

        {bottomTab === "logs" && (
          <ul className="space-y-1 p-3 font-mono text-[11px]">
            {logs.length === 0 ? (
              <li className="text-muted-foreground">No diagnostic logs recorded.</li>
            ) : (
              logs.map((entry) => (
                <li key={entry.id} className="flex items-start gap-2">
                  <span className="shrink-0 text-muted-foreground">
                    [{entry.timestamp}]
                  </span>
                  <span
                    className={cn(
                      "shrink-0 uppercase",
                      entry.level === "error"
                        ? "text-status-error"
                        : entry.level === "warn"
                          ? "text-status-warning"
                          : "text-primary",
                    )}
                  >
                    {entry.level}
                  </span>
                  <span className="text-foreground">{entry.message}</span>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </section>
  );
}
