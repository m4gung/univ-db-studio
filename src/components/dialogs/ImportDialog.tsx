import * as React from "react";
import { Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/common/Button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { ColumnInfo, ImportPreview } from "@/types/studio";

interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  connectionId: string;
  schema: string;
  tableName: string;
  tableColumns: ColumnInfo[];
  onImported: () => void;
}

export function ImportDialog({
  open,
  onClose,
  connectionId,
  schema,
  tableName,
  tableColumns,
  onImported,
}: ImportDialogProps) {
  const { addLog } = useStudioStore();
  const [filePath, setFilePath] = React.useState("");
  const [delimiter, setDelimiter] = React.useState(",");
  const [preview, setPreview] = React.useState<ImportPreview | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, string>>({});
  const [loading, setLoading] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  React.useEffect(() => {
    if (open) {
      setPreview(null);
      setMapping({});
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const loadPreview = async (path: string) => {
    setError(null);
    setLoading(true);
    try {
      const prev = await studioApi.previewImportCsv(path, delimiter);
      setPreview(prev);
      const autoMap: Record<string, string> = {};
      for (const h of prev.headers) {
        const match = tableColumns.find((c) => c.name.toLowerCase() === h.toLowerCase());
        if (match) autoMap[h] = match.name;
      }
      setMapping(autoMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const pickFile = async () => {
    try {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const chosen = await openDialog({
        multiple: false,
        filters: [{ name: "CSV / TSV", extensions: ["csv", "tsv", "txt"] }],
      });
      if (typeof chosen === "string") {
        setFilePath(chosen);
        await loadPreview(chosen);
      }
    } catch {
      // Ignore in browser tests
    }
  };

  const handleImport = async () => {
    if (!filePath.trim()) {
      setError("Select a CSV file first.");
      return;
    }
    setError(null);
    setImporting(true);
    try {
      const res = await studioApi.importCsvIntoTable(
        connectionId,
        schema,
        tableName,
        filePath,
        mapping,
        delimiter,
      );
      addLog("info", res.message);
      onImported();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import CSV Data"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-xl rounded-lg border bg-card text-card-foreground shadow-xl"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-semibold">
            Import CSV into {schema}.{tableName}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onClose}
            aria-label="Close Import"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="max-h-[75vh] space-y-3 overflow-y-auto p-4 text-xs">
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="/path/to/data.csv"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              className="h-8 flex-1 rounded border bg-background px-2.5 font-mono"
            />
            <select
              aria-label="Delimiter"
              value={delimiter}
              onChange={(e) => setDelimiter(e.target.value)}
              className="h-8 rounded border bg-background px-2"
            >
              <option value=",">Comma (,)</option>
              <option value={"\t"}>Tab (\t)</option>
              <option value=";">Semicolon (;)</option>
            </select>
            <Button type="button" variant="outline" onClick={() => void pickFile()}>
              Browse
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={!filePath || loading}
              onClick={() => void loadPreview(filePath)}
            >
              Preview
            </Button>
          </div>

          {preview && (
            <>
              <div className="text-muted-foreground">
                Detected <strong>{preview.totalRows}</strong> row(s) and{" "}
                <strong>{preview.headers.length}</strong> column(s).
              </div>

              <div className="space-y-1.5 rounded border p-2.5">
                <div className="font-medium">Column Mapping</div>
                <div className="grid grid-cols-2 gap-2">
                  {preview.headers.map((h) => (
                    <div key={h} className="flex items-center gap-2">
                      <span className="w-28 truncate font-mono">{h}</span>
                      <span>→</span>
                      <select
                        value={mapping[h] ?? ""}
                        onChange={(e) =>
                          setMapping((prev) => {
                            const next = { ...prev };
                            if (e.target.value) next[h] = e.target.value;
                            else delete next[h];
                            return next;
                          })
                        }
                        className="h-7 flex-1 rounded border bg-background px-1.5 font-mono"
                      >
                        <option value="">(Skip)</option>
                        {tableColumns.map((col) => (
                          <option key={col.name} value={col.name}>
                            {col.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </>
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
            <Button
              type="button"
              disabled={!preview || importing}
              onClick={() => void handleImport()}
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>Import Rows</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
