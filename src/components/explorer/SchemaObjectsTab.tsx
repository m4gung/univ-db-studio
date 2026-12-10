import * as React from "react";
import { Eye, FileCode2, Layers, Loader2, Plus, RefreshCw, Table2 } from "lucide-react";
import { Button } from "@/components/common/Button";
import { ContextMenu } from "@/components/common/ContextMenu";
import { useObjectContextMenu } from "@/hooks/useObjectContextMenu";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { RelationInfo, RelationKind } from "@/types/studio";

interface SchemaObjectsTabProps {
  connectionId: string;
  schema: string;
  initialFilter?: RelationKind | "all";
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SchemaObjectsTab({
  connectionId,
  schema,
  initialFilter = "all",
}: SchemaObjectsTabProps) {
  const { openTableTab, openSqlTab, openDesignerTab, selectExplorerObject, addLog } =
    useStudioStore();
  const objectMenu = useObjectContextMenu();
  const [relations, setRelations] = React.useState<RelationInfo[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [filterKind, setFilterKind] = React.useState<RelationKind | "all">(initialFilter);
  const [search, setSearch] = React.useState("");

  const loadRelations = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await studioApi.listRelations(connectionId, schema);
      setRelations(data);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      addLog("error", `Failed to load objects for ${schema}: ${msg}`);
    } finally {
      setLoading(false);
    }
  }, [connectionId, schema, addLog]);

  React.useEffect(() => {
    void loadRelations();
  }, [loadRelations]);

  const filtered = relations.filter((r) => {
    if (filterKind !== "all" && r.kind !== filterKind) return false;
    if (search.trim() && !r.name.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h2 className="text-base font-semibold font-mono">{schema}</h2>
          <p className="text-muted-foreground">{filtered.length} object(s) in schema</p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter objects..."
            className="h-7 w-44 rounded border bg-card px-2.5 text-xs"
          />

          <select
            aria-label="Object type filter"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as RelationKind | "all")}
            className="h-7 rounded border bg-card px-2 text-xs"
          >
            <option value="all">All Objects</option>
            <option value="table">Tables</option>
            <option value="view">Views</option>
            <option value="materialized_view">Materialized Views</option>
          </select>

          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadRelations()}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Refresh</span>
          </Button>

          <Button size="sm" onClick={() => openDesignerTab(schema)}>
            <Plus className="h-3.5 w-3.5" />
            <span>New Table</span>
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded border">
        <table className="w-full border-collapse text-left font-mono text-xs">
          <thead className="sticky top-0 bg-panel">
            <tr>
              <th className="border-b px-3 py-2">Name</th>
              <th className="border-b px-3 py-2">Type</th>
              <th className="border-b px-3 py-2 text-right">Est. Rows</th>
              <th className="border-b px-3 py-2 text-right">Total Size</th>
              <th className="border-b px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3 py-6 text-center font-sans text-muted-foreground"
                >
                  {loading
                    ? "Loading objects..."
                    : "No tables or views found in this schema."}
                </td>
              </tr>
            ) : (
              filtered.map((rel) => {
                const Icon =
                  rel.kind === "view"
                    ? Eye
                    : rel.kind === "materialized_view"
                      ? Layers
                      : Table2;
                return (
                  <tr
                    key={`${rel.kind}-${rel.name}`}
                    onDoubleClick={() => openTableTab(connectionId, schema, rel.name)}
                    onContextMenu={(e) =>
                      objectMenu.openMenu(e, connectionId, schema, rel.name, rel.kind)
                    }
                    className="cursor-pointer hover:bg-accent/50"
                  >
                    <td className="px-3 py-1.5 font-medium">
                      <span className="inline-flex items-center gap-2">
                        <Icon className="h-3.5 w-3.5 text-primary" />
                        <span>{rel.name}</span>
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-muted-foreground">{rel.kind}</td>
                    <td className="px-3 py-1.5 text-right text-muted-foreground">
                      {rel.rowEstimate ?? "-"}
                    </td>
                    <td className="px-3 py-1.5 text-right text-muted-foreground">
                      {formatBytes(rel.sizeBytes)}
                    </td>
                    <td className="px-3 py-1.5 font-sans">
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => openTableTab(connectionId, schema, rel.name)}
                        >
                          Data
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px]"
                          onClick={() =>
                            void selectExplorerObject(
                              connectionId,
                              schema,
                              rel.name,
                              rel.kind,
                            )
                          }
                        >
                          Inspect
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          onClick={() =>
                            openSqlTab(
                              rel.name,
                              `SELECT *\nFROM "${schema}"."${rel.name}"\nLIMIT 100;\n`,
                            )
                          }
                        >
                          <FileCode2 className="h-3 w-3" />
                          <span>SQL</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {objectMenu.menu && (
        <ContextMenu
          x={objectMenu.menu.x}
          y={objectMenu.menu.y}
          items={objectMenu.items}
          onClose={objectMenu.closeMenu}
        />
      )}
    </div>
  );
}
