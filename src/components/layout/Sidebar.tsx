import {
  ChevronRight,
  Copy,
  Database,
  Pencil,
  Plug,
  Plus,
  Search,
  Server,
  Star,
  Trash2,
  Unplug,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { ExplorerTree } from "@/components/explorer/ExplorerTree";
import { useStudioStore } from "@/stores/useStudioStore";
import { cn } from "@/utils/cn";

export function Sidebar() {
  const {
    layout,
    connections,
    connectionStatuses,
    activeConnectionId,
    drivers,
    searchQuery,
    setSearchQuery,
    openNewConnectionDialog,
    openEditConnectionDialog,
    deleteConnection,
    duplicateConnection,
    connectDatabase,
    disconnectDatabase,
    setActiveConnectionId,
  } = useStudioStore();

  if (!layout.sidebarVisible) {
    return null;
  }

  const query = searchQuery.toLowerCase();
  const filteredConnections = connections.filter(
    (c) =>
      c.name.toLowerCase().includes(query) ||
      c.host.toLowerCase().includes(query) ||
      c.database.toLowerCase().includes(query),
  );
  const filteredDrivers = drivers.filter((d) =>
    d.displayName.toLowerCase().includes(query),
  );

  return (
    <aside
      style={{ width: layout.sidebarWidth }}
      className="flex h-full max-w-[85vw] shrink-0 flex-col border-r bg-panel select-none sm:max-w-none"
      aria-label="Database Explorer"
    >
      <div className="flex h-9 items-center justify-between border-b px-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Database Explorer
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          onClick={openNewConnectionDialog}
          aria-label="Add Connection"
          title="Add Connection"
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="border-b p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search connections or drivers..."
            aria-label="Search connections or drivers"
            className="h-7 w-full rounded-md border bg-background pl-8 pr-2 text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        <section>
          <h2 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
            Connections ({filteredConnections.length})
          </h2>

          {filteredConnections.length === 0 ? (
            <div className="rounded-md border border-dashed bg-background/60 p-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <Database className="h-3.5 w-3.5 text-primary" />
                <span>No connections saved</span>
              </div>
              <p className="mt-1 leading-relaxed">
                Create a PostgreSQL connection profile to browse schemas and run queries.
              </p>
              <Button
                size="sm"
                variant="secondary"
                className="mt-2.5 w-full"
                onClick={openNewConnectionDialog}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New PostgreSQL Connection</span>
              </Button>
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredConnections.map((conn) => {
                const status = connectionStatuses[conn.id]?.state ?? "disconnected";
                const isSelected = activeConnectionId === conn.id;
                return (
                  <li
                    key={conn.id}
                    className={cn(
                      "group rounded-md border px-2 py-1.5 text-xs transition-colors",
                      isSelected
                        ? "border-primary/40 bg-background"
                        : "border-transparent hover:bg-accent/70",
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => void setActiveConnectionId(conn.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left focus:outline-none"
                      >
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            status === "connected"
                              ? "bg-status-connected"
                              : status === "connecting"
                                ? "bg-status-warning"
                                : status === "error"
                                  ? "bg-status-error"
                                  : "bg-muted-foreground/40",
                          )}
                          title={`Status: ${status}`}
                        />
                        <span className="truncate font-medium">{conn.name}</span>
                        {conn.isFavorite && (
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                        )}
                      </button>

                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {status === "connected" ? (
                          <button
                            type="button"
                            onClick={() => void disconnectDatabase(conn.id)}
                            title="Disconnect"
                            aria-label={`Disconnect ${conn.name}`}
                            className="rounded p-1 hover:bg-accent"
                          >
                            <Unplug className="h-3 w-3" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void connectDatabase(conn.id)}
                            title="Connect"
                            aria-label={`Connect ${conn.name}`}
                            className="rounded p-1 hover:bg-accent"
                          >
                            <Plug className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditConnectionDialog(conn)}
                          title="Edit"
                          aria-label={`Edit ${conn.name}`}
                          className="rounded p-1 hover:bg-accent"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void duplicateConnection(conn.id)}
                          title="Duplicate"
                          aria-label={`Duplicate ${conn.name}`}
                          className="rounded p-1 hover:bg-accent"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteConnection(conn.id)}
                          title="Delete"
                          aria-label={`Delete ${conn.name}`}
                          className="rounded p-1 text-destructive hover:bg-accent"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between pl-4 text-[11px] text-muted-foreground">
                      <span className="truncate font-mono">
                        {conn.host}:{conn.port}/{conn.database}
                      </span>
                      {conn.readOnly && (
                        <span className="ml-1 shrink-0 rounded border px-1 text-[9px] uppercase">
                          RO
                        </span>
                      )}
                    </div>
                    {status === "connected" && (
                      <ExplorerTree connectionId={conn.id} searchQuery={searchQuery} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section>
          <h2 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
            Registered Engine Capabilities
          </h2>
          <ul className="space-y-0.5">
            {filteredDrivers.map((driver) => (
              <li
                key={driver.engine}
                className="flex items-center justify-between rounded-md px-2 py-1.5 text-xs hover:bg-accent"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{driver.displayName}</span>
                </div>
                <span className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                  {driver.implemented ? "READY" : "PLANNED"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </aside>
  );
}
