import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/common/Button";
import { useStudioStore } from "@/stores/useStudioStore";

export function InspectorPanel() {
  const { layout, drivers, selectedObject, openSqlTab, openTableTab } = useStudioStore();

  if (!layout.rightPanelVisible) {
    return null;
  }

  return (
    <aside
      className="flex h-full w-80 shrink-0 flex-col border-l bg-panel"
      aria-label="Object Inspector"
    >
      <div className="flex h-9 items-center justify-between border-b px-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Object Inspector
        </span>
      </div>
      <div className="flex-1 overflow-y-auto p-3 text-xs space-y-4">
        {!selectedObject ? (
          <>
            <p className="text-muted-foreground">
              Select a table, view, or materialized view in the Database Explorer to
              inspect its columns, indexes, and constraints.
            </p>
            <div className="rounded-md border bg-background p-2.5">
              <div className="font-medium">Engine Registry</div>
              <div className="mt-1 text-muted-foreground">
                {drivers.length} driver capabilities registered.
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-2 rounded-md border bg-background p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono font-semibold">
                  {selectedObject.schema}.{selectedObject.name}
                </span>
                <span className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                  {selectedObject.kind}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  onClick={() =>
                    openTableTab(
                      selectedObject.connectionId,
                      selectedObject.schema,
                      selectedObject.name,
                    )
                  }
                >
                  Browse Data
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    openSqlTab(
                      selectedObject.name,
                      `SELECT *\nFROM "${selectedObject.schema}"."${selectedObject.name}"\nLIMIT 100;\n`,
                    )
                  }
                >
                  Open SQL
                </Button>
              </div>
            </div>

            {!selectedObject.details ? (
              <div className="flex items-center gap-2 rounded border bg-background p-3 text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Loading columns, indexes, and constraints...</span>
              </div>
            ) : (
              <>
                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Columns ({selectedObject.details.columns.length})
                  </h3>
                  <ul className="divide-y rounded-md border bg-background">
                    {selectedObject.details.columns.map((col) => (
                      <li
                        key={col.name}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          {col.isPrimaryKey && (
                            <KeyRound className="h-3 w-3 shrink-0 text-amber-500" />
                          )}
                          <span className="truncate font-mono">{col.name}</span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {col.dataType}
                          {col.isNullable ? "?" : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Indexes ({selectedObject.details.indexes.length})
                  </h3>
                  <ul className="space-y-1">
                    {selectedObject.details.indexes.map((idx) => (
                      <li
                        key={idx.name}
                        className="rounded-md border bg-background p-2 font-mono text-[11px]"
                      >
                        <div className="font-medium">{idx.name}</div>
                        <div className="mt-0.5 break-all text-muted-foreground">
                          {idx.definition}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Constraints ({selectedObject.details.constraints.length})
                  </h3>
                  <ul className="space-y-1">
                    {selectedObject.details.constraints.map((con) => (
                      <li
                        key={con.name}
                        className="rounded-md border bg-background p-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between font-mono font-medium">
                          <span className="truncate">{con.name}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {con.constraintType}
                          </span>
                        </div>
                        <div className="mt-0.5 break-all font-mono text-muted-foreground">
                          {con.definition}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
