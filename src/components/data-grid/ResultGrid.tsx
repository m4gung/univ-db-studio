import * as React from "react";
import { ArrowUpDown, Copy, Download } from "lucide-react";
import { Button } from "@/components/common/Button";
import { ContextMenu, type ContextMenuItem } from "@/components/common/ContextMenu";
import { ExportDialog } from "@/components/dialogs/ExportDialog";
import type { QueryExecutionResult } from "@/types/studio";
import { buildRowInsertSql } from "@/utils/sqlGenerators";

interface ResultGridProps {
  result: QueryExecutionResult;
}

export function ResultGrid({ result }: ResultGridProps) {
  const [filterText, setFilterText] = React.useState("");
  const [sortCol, setSortCol] = React.useState<number | null>(null);
  const [sortAsc, setSortAsc] = React.useState(true);
  const [copiedNotice, setCopiedNotice] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [cellMenu, setCellMenu] = React.useState<{
    x: number;
    y: number;
    row: unknown[];
    cell: unknown;
  } | null>(null);

  const filteredRows = React.useMemo(() => {
    const q = filterText.trim().toLowerCase();
    let rows = result.rows;
    if (q) {
      rows = rows.filter((row) =>
        row.some((cell) => formatCell(cell).toLowerCase().includes(q)),
      );
    }
    if (sortCol !== null) {
      rows = [...rows].sort((a, b) => {
        const av = formatCell(a[sortCol]);
        const bv = formatCell(b[sortCol]);
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    return rows;
  }, [result.rows, filterText, sortCol, sortAsc]);

  const handleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      setSortAsc(!sortAsc);
    } else {
      setSortCol(colIdx);
      setSortAsc(true);
    }
  };

  const notifyCopy = (label: string) => {
    setCopiedNotice(label);
    setTimeout(() => setCopiedNotice(null), 1500);
  };

  const copyCell = async (value: unknown) => {
    const text = value === null || value === undefined ? "NULL" : formatCell(value);
    await navigator.clipboard?.writeText(text);
    notifyCopy("Copied cell");
  };

  const contextItems: ContextMenuItem[] = cellMenu
    ? [
        {
          id: "copy-cell",
          label: "Copy Cell Value",
          onSelect: () => void copyCell(cellMenu.cell),
        },
        {
          id: "copy-row-json",
          label: "Copy Row as JSON",
          onSelect: () => {
            const obj: Record<string, unknown> = {};
            result.columns.forEach((col, i) => {
              obj[col.name] = cellMenu.row[i] ?? null;
            });
            void navigator.clipboard?.writeText(JSON.stringify(obj, null, 2));
            notifyCopy("Copied JSON");
          },
        },
        {
          id: "copy-row-insert",
          label: "Copy Row as SQL INSERT",
          separatorBefore: true,
          onSelect: () => {
            const sql = buildRowInsertSql(
              "exported_table",
              result.columns.map((c) => c.name),
              cellMenu.row,
            );
            void navigator.clipboard?.writeText(sql);
            notifyCopy("Copied SQL INSERT");
          },
        },
      ]
    : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-8 shrink-0 items-center justify-between border-b bg-panel/50 px-2.5 text-[11px]">
        <div className="flex items-center gap-3 text-muted-foreground">
          <span>
            <strong className="text-foreground">{filteredRows.length}</strong> rows
            {result.truncated && " (truncated)"}
          </span>
          <span>{result.durationMs} ms</span>
          {copiedNotice && <span className="text-status-connected">{copiedNotice}</span>}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter result rows..."
            aria-label="Filter result rows"
            className="h-6 w-48 rounded border bg-background px-2 text-[11px] focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-[11px]"
            onClick={() => setExportOpen(true)}
          >
            <Download className="h-3 w-3" />
            <span>Export</span>
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left font-mono text-xs">
          <thead className="sticky top-0 z-10 bg-panel">
            <tr>
              <th className="w-10 border-b border-r px-2 py-1.5 text-center text-[10px] text-muted-foreground">
                #
              </th>
              {result.columns.map((col, idx) => (
                <th
                  key={`${col.name}-${idx}`}
                  className="border-b border-r px-2.5 py-1.5 font-medium"
                >
                  <button
                    type="button"
                    onClick={() => handleSort(idx)}
                    className="flex items-center gap-1.5 hover:text-primary"
                  >
                    <span>{col.name}</span>
                    <span className="text-[10px] font-normal text-muted-foreground">
                      {col.typeName}
                    </span>
                    <ArrowUpDown className="h-3 w-3 opacity-50" />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-accent/40">
                <td className="border-b border-r px-2 py-1 text-center text-[10px] text-muted-foreground">
                  {rIdx + 1}
                </td>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    tabIndex={0}
                    onClick={() => void copyCell(cell)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setCellMenu({ x: e.clientX, y: e.clientY, row, cell });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void copyCell(cell);
                      }
                    }}
                    title="Click or press Enter to copy; right-click for SQL INSERT / JSON"
                    className="group max-w-[320px] cursor-pointer truncate border-b border-r px-2.5 py-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {cell === null || cell === undefined ? (
                      <span className="rounded bg-muted px-1 py-0.5 text-[10px] italic text-muted-foreground">
                        NULL
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <span className="truncate">{formatCell(cell)}</span>
                        <Copy className="h-2.5 w-2.5 shrink-0 opacity-0 group-hover:opacity-50" />
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cellMenu && (
        <ContextMenu
          x={cellMenu.x}
          y={cellMenu.y}
          items={contextItems}
          onClose={() => setCellMenu(null)}
        />
      )}

      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        columns={result.columns}
        rows={filteredRows}
      />
    </div>
  );
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}
