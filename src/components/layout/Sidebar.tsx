import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plug,
  Plus,
  Search,
  Server,
  Star,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { ExplorerTree } from "@/components/explorer/ExplorerTree";
import { useStudioStore } from "@/stores/useStudioStore";
import type { ConnectionProfile } from "@/types/studio";
import { cn } from "@/utils/cn";

const FOLDERS_STORAGE_KEY = "univ-db-studio:connection-folders";

function loadStoredFolders(): string[] {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveStoredFolders(folders: string[]) {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(folders));
  } catch {
    // Ignore storage quota errors
  }
}

interface FolderNode {
  name: string;
  fullPath: string;
  children: Map<string, FolderNode>;
  connections: ConnectionProfile[];
}

function buildFolderTree(
  connections: ConnectionProfile[],
  customFolders: string[],
): { rootConnections: ConnectionProfile[]; rootFolders: FolderNode[] } {
  const rootMap = new Map<string, FolderNode>();
  const rootConnections: ConnectionProfile[] = [];

  const ensurePath = (rawPath: string): FolderNode | null => {
    const parts = rawPath
      .split("/")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;

    let currentMap = rootMap;
    let currentNode: FolderNode | null = null;
    let runningPath = "";

    for (const part of parts) {
      runningPath = runningPath ? `${runningPath}/${part}` : part;
      let existing = currentMap.get(part);
      if (!existing) {
        existing = {
          name: part,
          fullPath: runningPath,
          children: new Map(),
          connections: [],
        };
        currentMap.set(part, existing);
      }
      currentNode = existing;
      currentMap = existing.children;
    }
    return currentNode;
  };

  for (const folder of customFolders) {
    ensurePath(folder);
  }

  for (const conn of connections) {
    const folderPath = conn.folder?.trim() ?? "";
    const target = folderPath ? ensurePath(folderPath) : null;
    if (target) {
      target.connections.push(conn);
    } else {
      rootConnections.push(conn);
    }
  }

  const sortNodes = (map: Map<string, FolderNode>): FolderNode[] =>
    Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));

  return {
    rootConnections,
    rootFolders: sortNodes(rootMap),
  };
}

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
    saveConnection,
    deleteConnection,
    duplicateConnection,
    connectDatabase,
    disconnectDatabase,
    setActiveConnectionId,
    addLog,
  } = useStudioStore();

  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [customFolders, setCustomFolders] = React.useState<string[]>(() => loadStoredFolders());
  const [expandedFolders, setExpandedFolders] = React.useState<Record<string, boolean>>({});
  const [dragOverFolder, setDragOverFolder] = React.useState<string | null>(null);
  const [draggingConnId, setDraggingConnId] = React.useState<string | null>(null);
  const [newFolderParent, setNewFolderParent] = React.useState<string | null>(null);
  const [newFolderDraft, setNewFolderDraft] = React.useState("");
  const [creatingFolder, setCreatingFolder] = React.useState(false);

  React.useEffect(() => {
    const onFocusSearch = () => {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };
    window.addEventListener("uds:focus-explorer-search", onFocusSearch);
    return () => window.removeEventListener("uds:focus-explorer-search", onFocusSearch);
  }, []);

  if (!layout.sidebarVisible) {
    return null;
  }

  const query = searchQuery.toLowerCase();
  // Keep connected connections visible during search so table/object search inside open schemas works seamlessly.
  const filteredConnections = connections.filter((c) => {
    if (!query) return true;
    const isConnected = connectionStatuses[c.id]?.state === "connected";
    if (isConnected) return true;
    return (
      c.name.toLowerCase().includes(query) ||
      c.host.toLowerCase().includes(query) ||
      c.database.toLowerCase().includes(query) ||
      (c.folder ?? "").toLowerCase().includes(query)
    );
  });
  const filteredDrivers = drivers.filter((d) =>
    d.displayName.toLowerCase().includes(query),
  );

  const { rootConnections, rootFolders } = buildFolderTree(filteredConnections, customFolders);

  const handleCreateFolder = () => {
    const clean = newFolderDraft
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (!clean) {
      setCreatingFolder(false);
      setNewFolderDraft("");
      setNewFolderParent(null);
      return;
    }
    const fullPath = newFolderParent ? `${newFolderParent}/${clean}` : clean;
    if (!customFolders.includes(fullPath)) {
      const next = [...customFolders, fullPath];
      setCustomFolders(next);
      saveStoredFolders(next);
    }
    setExpandedFolders((prev) => ({
      ...prev,
      ...(newFolderParent ? { [newFolderParent]: true } : {}),
      [fullPath]: true,
    }));
    setCreatingFolder(false);
    setNewFolderDraft("");
    setNewFolderParent(null);
  };

  const handleDeleteFolder = async (folderPath: string) => {
    const nextFolders = customFolders.filter(
      (f) => f !== folderPath && !f.startsWith(`${folderPath}/`),
    );
    setCustomFolders(nextFolders);
    saveStoredFolders(nextFolders);

    // Move any connections inside this folder (or subfolders) back to root
    const affected = connections.filter(
      (c) => c.folder === folderPath || c.folder?.startsWith(`${folderPath}/`),
    );
    for (const conn of affected) {
      await saveConnection({
        profile: { ...conn, folder: null },
      });
    }
  };

  const handleDropConnection = async (connId: string, targetFolder: string | null) => {
    setDragOverFolder(null);
    setDraggingConnId(null);
    const conn = connections.find((c) => c.id === connId);
    if (!conn) return;
    if ((conn.folder ?? null) === targetFolder) return;

    await saveConnection({
      profile: { ...conn, folder: targetFolder },
    });
    if (targetFolder) {
      setExpandedFolders((prev) => ({ ...prev, [targetFolder]: true }));
    }
    addLog(
      "info",
      `Moved connection '${conn.name}' to ${targetFolder ? `folder '${targetFolder}'` : "root"}.`,
    );
  };

  const renderConnectionItem = (conn: ConnectionProfile) => {
    const status = connectionStatuses[conn.id]?.state ?? "disconnected";
    const isSelected = activeConnectionId === conn.id;
    return (
      <li
        key={conn.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", conn.id);
          e.dataTransfer.effectAllowed = "move";
          setDraggingConnId(conn.id);
        }}
        onDragEnd={() => {
          setDraggingConnId(null);
          setDragOverFolder(null);
        }}
        className={cn(
          "group rounded-md border px-2 py-1.5 text-xs transition-colors cursor-grab active:cursor-grabbing",
          isSelected
            ? "border-primary/40 bg-background"
            : "border-transparent hover:bg-accent/70",
          draggingConnId === conn.id && "opacity-50",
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
  };

  const renderFolderNode = (node: FolderNode, depth = 0): React.ReactNode => {
    const isOpen = expandedFolders[node.fullPath] ?? true;
    const childFolders = Array.from(node.children.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const isDragTarget = dragOverFolder === node.fullPath;

    return (
      <li key={node.fullPath} className="space-y-0.5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (dragOverFolder !== node.fullPath) {
              setDragOverFolder(node.fullPath);
            }
          }}
          onDragLeave={() => {
            if (dragOverFolder === node.fullPath) setDragOverFolder(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            const connId = e.dataTransfer.getData("text/plain") || draggingConnId;
            if (connId) void handleDropConnection(connId, node.fullPath);
          }}
          style={{ paddingLeft: `${depth * 10 + 4}px` }}
          className={cn(
            "group/folder flex items-center justify-between gap-1 rounded px-1.5 py-1 text-xs transition-colors",
            isDragTarget ? "bg-primary/15 ring-1 ring-primary" : "hover:bg-accent/70",
          )}
        >
          <button
            type="button"
            onClick={() =>
              setExpandedFolders((prev) => ({
                ...prev,
                [node.fullPath]: !(prev[node.fullPath] ?? true),
              }))
            }
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
          >
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            {isOpen ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <span className="truncate">{node.name}</span>
            <span className="text-[10px] text-muted-foreground">
              ({node.connections.length})
            </span>
          </button>
          <div className="flex items-center gap-0.5 opacity-0 group-hover/folder:opacity-100">
            <button
              type="button"
              title="Add Subfolder"
              aria-label={`Add Subfolder in ${node.name}`}
              onClick={() => {
                setNewFolderParent(node.fullPath);
                setNewFolderDraft("");
                setCreatingFolder(true);
              }}
              className="rounded p-0.5 hover:bg-accent"
            >
              <FolderPlus className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Delete Folder (connections move to root)"
              aria-label={`Delete Folder ${node.name}`}
              onClick={() => void handleDeleteFolder(node.fullPath)}
              className="rounded p-0.5 text-destructive hover:bg-accent"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {isOpen && (
          <ul className="ml-2.5 space-y-1 border-l border-border/60 pl-1.5">
            {childFolders.map((child) => renderFolderNode(child, depth + 1))}
            {node.connections.map((conn) => renderConnectionItem(conn))}
          </ul>
        )}
      </li>
    );
  };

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
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => {
              setNewFolderParent(null);
              setNewFolderDraft("");
              setCreatingFolder(true);
            }}
            aria-label="New Connection Folder"
            title="New Connection Folder"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={openNewConnectionDialog}
            aria-label="Add Connection"
            title="Add Connection (Cmd+Shift+C)"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="border-b p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tables, objects, connections... (Cmd+F)"
            aria-label="Search tables, objects, or connections"
            className="h-7 w-full rounded-md border bg-background pl-8 pr-7 text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        {creatingFolder && (
          <div className="rounded border bg-background p-2 text-xs space-y-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">
              {newFolderParent ? `New Subfolder in "${newFolderParent}"` : "New Connection Folder"}
            </div>
            <div className="flex items-center gap-1">
              <input
                autoFocus
                type="text"
                value={newFolderDraft}
                onChange={(e) => setNewFolderDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateFolder();
                  if (e.key === "Escape") setCreatingFolder(false);
                }}
                placeholder="e.g. Production/Core"
                className="h-6 flex-1 rounded border bg-panel px-2 text-xs"
              />
              <Button size="sm" onClick={handleCreateFolder}>
                Add
              </Button>
            </div>
          </div>
        )}

        <section>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverFolder("__root__");
            }}
            onDragLeave={() => {
              if (dragOverFolder === "__root__") setDragOverFolder(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const connId = e.dataTransfer.getData("text/plain") || draggingConnId;
              if (connId) void handleDropConnection(connId, null);
            }}
            className={cn(
              "flex items-center justify-between rounded px-2 pb-1 text-[11px] font-medium text-muted-foreground",
              dragOverFolder === "__root__" && "bg-primary/15 text-primary ring-1 ring-primary",
            )}
          >
            <h2>Connections ({filteredConnections.length})</h2>
            {draggingConnId && <span className="text-[10px]">Drop here for root</span>}
          </div>

          {filteredConnections.length === 0 && rootFolders.length === 0 ? (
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
              {rootFolders.map((node) => renderFolderNode(node, 0))}
              {rootConnections.map((conn) => renderConnectionItem(conn))}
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
