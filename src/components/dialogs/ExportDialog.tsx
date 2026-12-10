import * as React from "react";
import { Download, Loader2, X } from "lucide-react";
import { Button } from "@/components/common/Button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { ExportFormat, QueryColumn } from "@/types/studio";

interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  columns: QueryColumn[];
  rows: unknown[][];
  defaultTableName?: string;
}

export function ExportDialog({
  open,
  onClose,
  columns,
  rows,
  defaultTableName,
}: ExportDialogProps) {
  const { addLog } = useStudioStore();
  const [format, setFormat] = React.useState<ExportFormat>("csv");
  const [includeHeader, setIncludeHeader] = React.useState(true);
  const [nullRepr, setNullRepr] = React.useState("NULL");
  const [tableName, setTableName] = React.useState(defaultTableName ?? "exported_table");
  const [filePath, setFilePath] = React.useState("");
  const [exporting, setExporting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  React.useEffect(() => {
    if (open) {
      setError(null);
      setTableName(defaultTableName ?? "exported_table");
    }
  }, [open, defaultTableName]);

  if (!open) return null;

  const pickFile = async () => {
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const ext = format === "sql_insert" ? "sql" : format;
      const chosen = await save({
        defaultPath: `${tableName || "export"}.${ext}`,
      });
      if (chosen) setFilePath(chosen);
    } catch {
      // Fallback for browser tests where dialog plugin isn't active
    }
  };

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!filePath.trim()) {
      setError("Please specify an output file path.");
      return;
    }
    setError(null);
    setExporting(true);
    try {
      const res = await studioApi.exportQueryResults(columns, rows, {
        format,
        includeHeader,
        nullRepresentation: nullRepr,
        tableName: format === "sql_insert" ? tableName : null,
        filePath: filePath.trim(),
      });
      addLog("info", `Exported ${res.rowsExported} rows to ${res.filePath}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Data"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md rounded-lg border bg-card text-card-foreground shadow-xl"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-semibold">Export {rows.length} Row(s)</h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onClose}
            aria-label="Close Export"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={handleExport} className="space-y-3 p-4 text-xs">
          <div className="space-y-1">
            <label htmlFor="export-format" className="block font-medium">
              Format
            </label>
            <select
              id="export-format"
              value={format}
              onChange={(e) => setFormat(e.target.value as ExportFormat)}
              className="h-8 w-full rounded border bg-background px-2"
            >
              <option value="csv">CSV (.csv)</option>
              <option value="tsv">TSV (.tsv)</option>
              <option value="json">JSON (.json)</option>
              <option value="sql_insert">SQL INSERT (.sql)</option>
              <option value="xlsx">Excel (.xlsx)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="export-path" className="block font-medium">
              Destination File
            </label>
            <div className="flex gap-2">
              <input
                id="export-path"
                type="text"
                placeholder="/path/to/export.csv"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                className="h-8 flex-1 rounded border bg-background px-2.5 font-mono"
              />
              <Button type="button" variant="outline" onClick={() => void pickFile()}>
                Browse
              </Button>
            </div>
          </div>

          {format === "sql_insert" ? (
            <div className="space-y-1">
              <label htmlFor="export-table" className="block font-medium">
                Target Table Name
              </label>
              <input
                id="export-table"
                type="text"
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                className="h-8 w-full rounded border bg-background px-2.5 font-mono"
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="export-null" className="block font-medium">
                  NULL Representation
                </label>
                <input
                  id="export-null"
                  type="text"
                  value={nullRepr}
                  onChange={(e) => setNullRepr(e.target.value)}
                  className="h-8 w-full rounded border bg-background px-2.5 font-mono"
                />
              </div>
              <label className="flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  checked={includeHeader}
                  onChange={(e) => setIncludeHeader(e.target.checked)}
                />
                <span>Include header row</span>
              </label>
            </div>
          )}

          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={exporting}>
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Export</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
