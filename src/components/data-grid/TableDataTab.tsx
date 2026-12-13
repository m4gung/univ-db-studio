import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Download,
  FileCode2,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { ContextMenu, type ContextMenuItem } from "@/components/common/ContextMenu";
import { ExportDialog } from "@/components/dialogs/ExportDialog";
import { ImportDialog } from "@/components/dialogs/ImportDialog";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { TableBrowseResult, TableFilterCondition, TableRowChange } from "@/types/studio";
import { cn } from "@/utils/cn";
import { buildRowInsertSql } from "@/utils/sqlGenerators";

interface TableDataTabProps {
  connectionId: string;
  schema: string;
  tableName: string;
}

function buildFilterSelectSql(
  schema: string,
  tableName: string,
  filters: TableFilterCondition[],
  logic: "and" | "or",
  sortColumn: string | null,
  sortAsc: boolean,
  limit: number,
): string {
  const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;
  const esc = (val: string) => val.replace(/'/g, "''");
  const active = filters.filter((f) => f.column);

  const clauses = active.map((f) => {
    const col = q(f.column);
    const val = f.value ?? "";
    switch (f.operator) {
      case "is_null":
        return `${col} IS NULL`;
      case "is_not_null":
        return `${col} IS NOT NULL`;
      case "equals":
        return `${col}::text = '${esc(val)}'`;
      case "not_equals":
        return `${col}::text <> '${esc(val)}'`;
      case "not_contains":
        return `COALESCE(${col}::text, '') NOT ILIKE '%${esc(val)}%'`;
      case "starts_with":
        return `${col}::text ILIKE '${esc(val)}%'`;
      case "ends_with":
        return `${col}::text ILIKE '%${esc(val)}'`;
      case "gt":
        return `${col} > '${esc(val)}'`;
      case "gte":
        return `${col} >= '${esc(val)}'`;
      case "lt":
        return `${col} < '${esc(val)}'`;
      case "lte":
        return `${col} <= '${esc(val)}'`;
      case "in": {
        const items = val
          .split(",")
          .map((s) => `'${esc(s.trim())}'`)
          .filter((s) => s !== "''");
        return items.length > 0 ? `${col}::text IN (${items.join(", ")})` : "FALSE";
      }
      default:
        return `${col}::text ILIKE '%${esc(val)}%'`;
    }
  });

  const where = clauses.length > 0 ? `\nWHERE ${clauses.join(logic === "or" ? "\n  OR " : "\n  AND ")}` : "";
  const order = sortColumn ? `\nORDER BY ${q(sortColumn)} ${sortAsc ? "ASC" : "DESC"}` : "";
  return `SELECT *\nFROM ${q(schema)}.${q(tableName)}${where}${order}\nLIMIT ${limit};`;
}

export function TableDataTab({ connectionId, schema, tableName }: TableDataTabProps) {
  const { settings, openSqlTab, addLog } = useStudioStore();
  const [data, setData] = React.useState<TableBrowseResult | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [committing, setCommitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(settings.defaultPageSize);

  React.useEffect(() => {
    setPageSize(settings.defaultPageSize);
    setPage(1);
  }, [settings.defaultPageSize]);
  const [sortColumn, setSortColumn] = React.useState<string | null>(null);
  const [sortAsc, setSortAsc] = React.useState(true);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [filterLogic, setFilterLogic] = React.useState<"and" | "or">("and");
  const [draftFilters, setDraftFilters] = React.useState<TableFilterCondition[]>([]);
  const [appliedFilters, setAppliedFilters] = React.useState<TableFilterCondition[]>([]);
  const [appliedLogic, setAppliedLogic] = React.useState<"and" | "or">("and");

  // Pending edits keyed by row index in current page
  const [editedCells, setEditedCells] = React.useState<
    Record<number, Record<string, unknown>>
  >({});
  const [deletedRows, setDeletedRows] = React.useState<Set<number>>(new Set());
  const [insertedRows, setInsertedRows] = React.useState<Record<string, unknown>[]>([]);
  const [editingCell, setEditingCell] = React.useState<{
    rowIdx: number;
    colName: string;
    draftValue: string;
  } | null>(null);
  const [showSqlPreview, setShowSqlPreview] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [cellMenu, setCellMenu] = React.useState<{
    x: number;
    y: number;
    rowIdx: number;
    row: unknown[];
    cell: unknown;
  } | null>(null);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await studioApi.browseTableData(connectionId, {
        schema,
        table: tableName,
        page,
        pageSize,
        sortColumn,
        sortAsc,
        filters: appliedFilters,
        filterLogic: appliedLogic,
      });
      setData(res);
      setEditedCells({});
      setDeletedRows(new Set());
      setInsertedRows([]);
      setEditingCell(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      addLog("error", `Failed to browse ${schema}.${tableName}: ${msg}`);
    } finally {
      setLoading(false);
    }
  }, [
    connectionId,
    schema,
    tableName,
    page,
    pageSize,
    sortColumn,
    sortAsc,
    appliedFilters,
    appliedLogic,
    addLog,
  ]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const hasPk = (data?.primaryKeyColumns.length ?? 0) > 0;
  const pendingCount =
    Object.keys(editedCells).length + deletedRows.size + insertedRows.length;

  const extractPkValues = (rowIdx: number): Record<string, unknown> => {
    if (!data) return {};
    const pkValues: Record<string, unknown> = {};
    const row = data.grid.rows[rowIdx];
    for (const pkCol of data.primaryKeyColumns) {
      const colIdx = data.columns.findIndex((c) => c.name === pkCol);
      if (colIdx !== -1) {
        pkValues[pkCol] = row[colIdx];
      }
    }
    return pkValues;
  };

  const buildChanges = (): TableRowChange[] => {
    const changes: TableRowChange[] = [];
    for (const [rowIdxStr, updates] of Object.entries(editedCells)) {
      const rowIdx = Number(rowIdxStr);
      if (deletedRows.has(rowIdx)) continue;
      changes.push({
        kind: "update",
        pkValues: extractPkValues(rowIdx),
        updates,
      });
    }
    for (const rowIdx of deletedRows) {
      changes.push({
        kind: "delete",
        pkValues: extractPkValues(rowIdx),
      });
    }
    for (const values of insertedRows) {
      changes.push({ kind: "insert", values });
    }
    return changes;
  };

  const handleApply = async () => {
    const changes = buildChanges();
    if (changes.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      const res = await studioApi.commitTableChanges(
        connectionId,
        schema,
        tableName,
        changes,
      );
      addLog("info", res.message);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      addLog("error", `Commit failed: ${msg}`);
    } finally {
      setCommitting(false);
    }
  };

  const handleRevert = () => {
    setEditedCells({});
    setDeletedRows(new Set());
    setInsertedRows([]);
    setEditingCell(null);
  };

  const handleAddRow = () => {
    if (!data) return;
    const blank: Record<string, unknown> = {};
    for (const col of data.columns) {
      if (col.columnDefault === null && !col.isNullable) {
        blank[col.name] = "";
      }
    }
    setInsertedRows((prev) => [...prev, blank]);
  };

  const handleDuplicateRow = (rowIdx: number) => {
    if (!data) return;
    const row = data.grid.rows[rowIdx];
    const values: Record<string, unknown> = {};
    data.columns.forEach((col, cIdx) => {
      if (!col.isPrimaryKey) {
        values[col.name] = row[cIdx];
      }
    });
    setInsertedRows((prev) => [...prev, values]);
  };

  const commitCellDraft = () => {
    if (!editingCell) return;
    const { rowIdx, colName, draftValue } = editingCell;
    const parsed = draftValue === "" ? null : draftValue;
    setEditedCells((prev) => ({
      ...prev,
      [rowIdx]: {
        ...(prev[rowIdx] ?? {}),
        [colName]: parsed,
      },
    }));
    setEditingCell(null);
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.totalRows / pageSize)) : 1;

  const cellMenuItems: ContextMenuItem[] =
    cellMenu && data
      ? [
          {
            id: "copy-cell",
            label: "Copy Cell Value",
            onSelect: () => {
              const txt =
                cellMenu.cell === null || cellMenu.cell === undefined
                  ? "NULL"
                  : typeof cellMenu.cell === "object"
                    ? JSON.stringify(cellMenu.cell)
                    : String(cellMenu.cell);
              void navigator.clipboard?.writeText(txt);
              addLog("info", "Copied cell value to clipboard");
            },
          },
          {
            id: "copy-row-json",
            label: "Copy Row as JSON",
            onSelect: () => {
              const obj: Record<string, unknown> = {};
              data.columns.forEach((col, i) => {
                obj[col.name] = cellMenu.row[i] ?? null;
              });
              void navigator.clipboard?.writeText(JSON.stringify(obj, null, 2));
              addLog("info", "Copied row as JSON");
            },
          },
          {
            id: "copy-row-insert",
            label: "Copy Row as SQL INSERT",
            separatorBefore: true,
            onSelect: () => {
              const sql = buildRowInsertSql(
                tableName,
                data.columns.map((c) => c.name),
                cellMenu.row,
                schema,
              );
              void navigator.clipboard?.writeText(sql);
              addLog("info", "Copied SQL INSERT statement");
            },
          },
          {
            id: "dup-row",
            label: "Duplicate Row",
            separatorBefore: true,
            onSelect: () => handleDuplicateRow(cellMenu.rowIdx),
          },
        ]
      : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-xs">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-panel/60 px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            <span>Refresh</span>
          </Button>

          <Button size="sm" variant="outline" onClick={handleAddRow} disabled={!data}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Row</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setExportOpen(true)}
            disabled={!data}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setImportOpen(true)}
            disabled={!data}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import CSV</span>
          </Button>

          {pendingCount > 0 && (
            <>
              <Button size="sm" onClick={() => void handleApply()} disabled={committing}>
                {committing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                <span>Apply ({pendingCount})</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleRevert}
                disabled={committing}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Revert</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowSqlPreview(!showSqlPreview)}
              >
                <span>{showSqlPreview ? "Hide SQL" : "Preview SQL"}</span>
              </Button>
            </>
          )}
        </div>

        {/* Multi-Filter & SQL Export Controls */}
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={appliedFilters.length > 0 ? "secondary" : "outline"}
            onClick={() => {
              if (!filterOpen && draftFilters.length === 0 && data?.columns.length) {
                setDraftFilters([
                  { column: data.columns[0].name, operator: "contains", value: "" },
                ]);
              }
              setFilterOpen((v) => !v);
            }}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>
              Filters{appliedFilters.length > 0 ? ` (${appliedFilters.length})` : ""}
            </span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const active = draftFilters.some((f) => f.column) ? draftFilters : appliedFilters;
              const sql = buildFilterSelectSql(
                schema,
                tableName,
                active,
                filterLogic,
                sortColumn,
                sortAsc,
                pageSize,
              );
              openSqlTab(`Filter: ${tableName}`, sql, undefined, connectionId);
              addLog("info", `Converted table filter on ${schema}.${tableName} to SQL script.`);
            }}
            title="Convert current multi-filter to SQL script"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>Convert to SQL</span>
          </Button>
        </div>
      </div>

      {filterOpen && (
        <div className="shrink-0 space-y-2 border-b bg-panel/40 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-medium">Match:</span>
              <select
                aria-label="Filter combination logic"
                value={filterLogic}
                onChange={(e) => setFilterLogic(e.target.value as "and" | "or")}
                className="h-6 rounded border bg-background px-1.5 text-xs"
              >
                <option value="and">ALL conditions (AND)</option>
                <option value="or">ANY condition (OR)</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const defaultCol = data?.columns[0]?.name ?? "";
                  setDraftFilters((prev) => [
                    ...prev,
                    { column: defaultCol, operator: "contains", value: "" },
                  ]);
                }}
              >
                <Plus className="h-3 w-3" />
                <span>Add Condition</span>
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                onClick={() => {
                  setAppliedFilters(draftFilters.filter((f) => f.column));
                  setAppliedLogic(filterLogic);
                  setPage(1);
                }}
              >
                Apply Filters
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraftFilters([]);
                  setAppliedFilters([]);
                  setPage(1);
                }}
              >
                Clear
              </Button>
            </div>
          </div>

          {draftFilters.map((cond, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-1.5">
              <span className="w-8 text-[11px] font-mono text-muted-foreground">
                {idx === 0 ? "WHERE" : filterLogic.toUpperCase()}
              </span>
              <select
                aria-label={`Filter column ${idx + 1}`}
                value={cond.column}
                onChange={(e) =>
                  setDraftFilters((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, column: e.target.value } : item)),
                  )
                }
                className="h-7 rounded border bg-background px-2 text-xs"
              >
                {data?.columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={`Filter operator ${idx + 1}`}
                value={cond.operator}
                onChange={(e) =>
                  setDraftFilters((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, operator: e.target.value } : item,
                    ),
                  )
                }
                className="h-7 rounded border bg-background px-2 text-xs"
              >
                <option value="contains">contains</option>
                <option value="not_contains">not contains</option>
                <option value="equals">=</option>
                <option value="not_equals">!=</option>
                <option value="starts_with">starts with</option>
                <option value="ends_with">ends with</option>
                <option value="gt">&gt;</option>
                <option value="gte">&gt;=</option>
                <option value="lt">&lt;</option>
                <option value="lte">&lt;=</option>
                <option value="in">IN (comma-separated)</option>
                <option value="is_null">IS NULL</option>
                <option value="is_not_null">IS NOT NULL</option>
              </select>
              {cond.operator !== "is_null" && cond.operator !== "is_not_null" && (
                <input
                  type="text"
                  value={cond.value ?? ""}
                  onChange={(e) =>
                    setDraftFilters((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      setAppliedFilters(draftFilters.filter((f) => f.column));
                      setAppliedLogic(filterLogic);
                      setPage(1);
                    }
                  }}
                  placeholder="Value..."
                  className="h-7 w-44 rounded border bg-background px-2 text-xs"
                />
              )}
              <button
                type="button"
                aria-label={`Remove filter ${idx + 1}`}
                onClick={() =>
                  setDraftFilters((prev) => prev.filter((_, i) => i !== idx))
                }
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {!hasPk && data && (
        <div className="border-b border-status-warning/40 bg-status-warning/10 px-3 py-1.5 text-[11px] text-foreground">
          This table has no Primary Key. Existing row updates and deletes are disabled to
          prevent unintended multi-row modifications.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border-b border-destructive/40 bg-destructive/10 px-3 py-1.5 text-destructive"
        >
          {error}
        </div>
      )}

      {showSqlPreview && pendingCount > 0 && (
        <pre className="max-h-36 overflow-auto border-b bg-panel p-2.5 font-mono text-[11px]">
          {JSON.stringify(buildChanges(), null, 2)}
        </pre>
      )}

      {/* Grid */}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !data ? (
          <div className="flex h-full items-center justify-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>
              Loading {schema}.{tableName}...
            </span>
          </div>
        ) : data ? (
          <table className="w-full border-collapse text-left font-mono text-xs">
            <thead className="sticky top-0 z-10 bg-panel">
              <tr>
                <th className="w-16 border-b border-r px-2 py-1.5 text-center text-[10px] text-muted-foreground">
                  Actions
                </th>
                {data.columns.map((col) => {
                  const isSorted = sortColumn === col.name;
                  return (
                    <th
                      key={col.name}
                      className="border-b border-r px-2.5 py-1.5 font-medium"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (sortColumn === col.name) {
                            setSortAsc(!sortAsc);
                          } else {
                            setSortColumn(col.name);
                            setSortAsc(true);
                          }
                          setPage(1);
                        }}
                        className="flex items-center gap-1 hover:text-primary"
                      >
                        <span>{col.name}</span>
                        {col.isPrimaryKey && (
                          <span className="rounded bg-amber-500/20 px-1 text-[9px] text-amber-600 dark:text-amber-400">
                            PK
                          </span>
                        )}
                        <span className="text-[10px] font-normal text-muted-foreground">
                          {col.dataType}
                        </span>
                        {isSorted &&
                          (sortAsc ? (
                            <ArrowUp className="h-3 w-3" />
                          ) : (
                            <ArrowDown className="h-3 w-3" />
                          ))}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.grid.rows.map((row, rIdx) => {
                const isDeleted = deletedRows.has(rIdx);
                return (
                  <tr
                    key={rIdx}
                    className={cn(
                      "hover:bg-accent/40",
                      isDeleted && "bg-destructive/10 line-through opacity-60",
                    )}
                  >
                    <td className="border-b border-r px-1.5 py-1 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDuplicateRow(rIdx)}
                          title="Duplicate row"
                          className="rounded p-0.5 hover:bg-accent"
                        >
                          <CopyPlus className="h-3 w-3" />
                        </button>
                        {hasPk && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeletedRows((prev) => {
                                const next = new Set(prev);
                                if (next.has(rIdx)) next.delete(rIdx);
                                else next.add(rIdx);
                                return next;
                              })
                            }
                            title={isDeleted ? "Undo delete" : "Mark row for delete"}
                            className="rounded p-0.5 text-destructive hover:bg-accent"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </td>
                    {data.columns.map((col, cIdx) => {
                      const hasPendingEdit =
                        editedCells[rIdx] && col.name in editedCells[rIdx];
                      const cellValue = hasPendingEdit
                        ? editedCells[rIdx][col.name]
                        : row[cIdx];
                      const isEditing =
                        editingCell?.rowIdx === rIdx && editingCell?.colName === col.name;

                      return (
                        <td
                          key={col.name}
                          tabIndex={0}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setCellMenu({
                              x: e.clientX,
                              y: e.clientY,
                              rowIdx: rIdx,
                              row,
                              cell: cellValue,
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && hasPk && !isDeleted && !isEditing) {
                              e.preventDefault();
                              setEditingCell({
                                rowIdx: rIdx,
                                colName: col.name,
                                draftValue:
                                  cellValue === null || cellValue === undefined
                                    ? ""
                                    : typeof cellValue === "object"
                                      ? JSON.stringify(cellValue)
                                      : String(cellValue),
                              });
                            }
                          }}
                          onDoubleClick={() => {
                            if (!hasPk || isDeleted) return;
                            setEditingCell({
                              rowIdx: rIdx,
                              colName: col.name,
                              draftValue:
                                cellValue === null || cellValue === undefined
                                  ? ""
                                  : typeof cellValue === "object"
                                    ? JSON.stringify(cellValue)
                                    : String(cellValue),
                            });
                          }}
                          className={cn(
                            "max-w-[280px] truncate border-b border-r px-2.5 py-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                            hasPendingEdit && "bg-primary/15",
                          )}
                        >
                          {isEditing ? (
                            <input
                              autoFocus
                              type="text"
                              value={editingCell.draftValue}
                              onChange={(e) =>
                                setEditingCell({
                                  ...editingCell,
                                  draftValue: e.target.value,
                                })
                              }
                              onBlur={commitCellDraft}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") commitCellDraft();
                                if (e.key === "Escape") setEditingCell(null);
                              }}
                              className="h-6 w-full rounded border bg-background px-1.5 font-mono text-xs focus:outline-none"
                            />
                          ) : cellValue === null || cellValue === undefined ? (
                            <span className="rounded bg-muted px-1 py-0.5 text-[10px] italic text-muted-foreground">
                              NULL
                            </span>
                          ) : typeof cellValue === "object" ? (
                            JSON.stringify(cellValue)
                          ) : (
                            String(cellValue)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}

              {/* Pending Insert Rows */}
              {insertedRows.map((newRow, idx) => (
                <tr key={`ins-${idx}`} className="bg-status-connected/10">
                  <td className="border-b border-r px-1.5 py-1 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        setInsertedRows((prev) => prev.filter((_, i) => i !== idx))
                      }
                      title="Remove new row"
                      className="rounded p-0.5 text-destructive hover:bg-accent"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </td>
                  {data.columns.map((col) => (
                    <td key={col.name} className="border-b border-r px-1.5 py-1">
                      <input
                        type="text"
                        placeholder={col.columnDefault ? "DEFAULT" : "NULL"}
                        value={
                          newRow[col.name] === undefined || newRow[col.name] === null
                            ? ""
                            : String(newRow[col.name])
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          setInsertedRows((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, [col.name]: val === "" ? null : val }
                                : r,
                            ),
                          );
                        }}
                        className="h-6 w-full rounded border bg-background px-1.5 font-mono text-xs"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>

      {/* Pagination Footer */}
      <div className="flex h-8 shrink-0 items-center justify-between border-t bg-panel/60 px-3 text-[11px] text-muted-foreground">
        <div>
          {data ? `Total: ${data.totalRows} rows (${data.grid.durationMs} ms)` : "Ready"}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Page size"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="h-6 rounded border bg-background px-1.5 text-[11px]"
          >
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
            <option value={200}>200 / page</option>
            <option value={500}>500 / page</option>
            <option value={1000}>1000 / page</option>
          </select>

          <Button
            size="icon"
            variant="outline"
            className="h-6 w-6"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span>
            Page {page} of {totalPages}
          </span>
          <Button
            size="icon"
            variant="outline"
            className="h-6 w-6"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {cellMenu && (
        <ContextMenu
          x={cellMenu.x}
          y={cellMenu.y}
          items={cellMenuItems}
          onClose={() => setCellMenu(null)}
        />
      )}

      {data && (
        <>
          <ExportDialog
            open={exportOpen}
            onClose={() => setExportOpen(false)}
            columns={data.grid.columns}
            rows={data.grid.rows}
            defaultTableName={tableName}
          />
          <ImportDialog
            open={importOpen}
            onClose={() => setImportOpen(false)}
            connectionId={connectionId}
            schema={schema}
            tableName={tableName}
            tableColumns={data.columns}
            onImported={() => void loadData()}
          />
        </>
      )}
    </div>
  );
}
