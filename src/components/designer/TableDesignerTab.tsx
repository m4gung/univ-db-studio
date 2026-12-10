import * as React from "react";
import { Code2, Loader2, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/common/Button";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type {
  ColumnDesign,
  ForeignKeyDesign,
  IndexDesign,
  TableDesignSpec,
} from "@/types/studio";

interface TableDesignerTabProps {
  connectionId: string | null;
  initialSchema?: string;
}

const PG_TYPES = [
  "bigint",
  "integer",
  "smallint",
  "text",
  "varchar",
  "boolean",
  "timestamptz",
  "timestamp",
  "date",
  "numeric",
  "double precision",
  "uuid",
  "jsonb",
  "bytea",
];

function defaultColumn(name = ""): ColumnDesign {
  return {
    name,
    dataType: "text",
    lengthOrPrecision: null,
    nullable: true,
    defaultValue: null,
    isPrimaryKey: false,
    isUnique: false,
    isIdentity: false,
    comment: null,
  };
}

export function TableDesignerTab({
  connectionId,
  initialSchema = "public",
}: TableDesignerTabProps) {
  const { activeConnectionId, addLog } = useStudioStore();
  const targetConnId = connectionId ?? activeConnectionId;

  const [spec, setSpec] = React.useState<TableDesignSpec>({
    schema: initialSchema,
    tableName: "new_table",
    columns: [
      {
        name: "id",
        dataType: "bigint",
        lengthOrPrecision: null,
        nullable: false,
        defaultValue: null,
        isPrimaryKey: true,
        isUnique: false,
        isIdentity: true,
        comment: null,
      },
      {
        ...defaultColumn("created_at"),
        dataType: "timestamptz",
        nullable: false,
        defaultValue: "now()",
      },
    ],
    foreignKeys: [],
    checkConstraints: [],
    indexes: [],
    comment: null,
  });

  const [ddlPreview, setDdlPreview] = React.useState("");
  const [executing, setExecuting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  const refreshDdl = React.useCallback(async () => {
    setError(null);
    try {
      const ddl = await studioApi.previewCreateTableDdl(spec);
      setDdlPreview(ddl);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [spec]);

  React.useEffect(() => {
    void refreshDdl();
  }, [refreshDdl]);

  const updateColumn = (idx: number, partial: Partial<ColumnDesign>) => {
    setSpec((prev) => ({
      ...prev,
      columns: prev.columns.map((c, i) => (i === idx ? { ...c, ...partial } : c)),
    }));
  };

  const addFk = () => {
    const fk: ForeignKeyDesign = {
      name: "",
      column: spec.columns[0]?.name ?? "",
      refSchema: spec.schema,
      refTable: "",
      refColumn: "id",
      onDelete: "NO ACTION",
    };
    setSpec((prev) => ({ ...prev, foreignKeys: [...prev.foreignKeys, fk] }));
  };

  const addIndex = () => {
    const idx: IndexDesign = {
      name: "",
      columns: spec.columns[0]?.name ? [spec.columns[0].name] : [],
      unique: false,
    };
    setSpec((prev) => ({ ...prev, indexes: [...prev.indexes, idx] }));
  };

  const handleExecute = async () => {
    if (!targetConnId) {
      setError("Connect to a PostgreSQL database before creating a table.");
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setExecuting(true);
    try {
      const ddl = await studioApi.previewCreateTableDdl(spec);
      await studioApi.executeSchemaDdl(targetConnId, ddl);
      setSuccessMsg(`Created table ${spec.schema}.${spec.tableName}`);
      addLog("info", `Created table ${spec.schema}.${spec.tableName}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      addLog("error", `DDL execution failed: ${msg}`);
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-auto bg-background p-4 text-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex items-center gap-3">
          <div className="space-y-1">
            <label htmlFor="designer-schema" className="block text-[11px] font-medium">
              Schema
            </label>
            <input
              id="designer-schema"
              type="text"
              value={spec.schema}
              onChange={(e) => setSpec({ ...spec, schema: e.target.value })}
              className="h-8 w-36 rounded border bg-card px-2.5 font-mono"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="designer-table" className="block text-[11px] font-medium">
              Table Name
            </label>
            <input
              id="designer-table"
              type="text"
              value={spec.tableName}
              onChange={(e) => setSpec({ ...spec, tableName: e.target.value })}
              className="h-8 w-56 rounded border bg-card px-2.5 font-mono"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void refreshDdl()}>
            <Code2 className="h-3.5 w-3.5" />
            <span>Refresh DDL</span>
          </Button>
          <Button size="sm" onClick={() => void handleExecute()} disabled={executing}>
            {executing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>Create Table</span>
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-destructive/40 bg-destructive/10 p-2.5 text-destructive"
        >
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded border border-status-connected/40 bg-status-connected/10 p-2.5 text-status-connected">
          {successMsg}
        </div>
      )}

      {/* Columns */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Columns ({spec.columns.length})</h3>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setSpec((prev) => ({
                ...prev,
                columns: [
                  ...prev.columns,
                  defaultColumn(`col_${prev.columns.length + 1}`),
                ],
              }))
            }
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Column</span>
          </Button>
        </div>

        <div className="overflow-x-auto rounded border">
          <table className="w-full border-collapse text-left">
            <thead className="bg-panel text-[11px]">
              <tr>
                <th className="border-b px-2 py-1.5">Name</th>
                <th className="border-b px-2 py-1.5">Type</th>
                <th className="border-b px-2 py-1.5">Len/Prec</th>
                <th className="border-b px-2 py-1.5 text-center">PK</th>
                <th className="border-b px-2 py-1.5 text-center">Null</th>
                <th className="border-b px-2 py-1.5 text-center">Unique</th>
                <th className="border-b px-2 py-1.5 text-center">Identity</th>
                <th className="border-b px-2 py-1.5">Default</th>
                <th className="border-b px-2 py-1.5 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono">
              {spec.columns.map((col, idx) => (
                <tr key={idx}>
                  <td className="p-1.5">
                    <input
                      type="text"
                      value={col.name}
                      onChange={(e) => updateColumn(idx, { name: e.target.value })}
                      className="h-7 w-full rounded border bg-background px-2"
                    />
                  </td>
                  <td className="p-1.5">
                    <select
                      value={col.dataType}
                      onChange={(e) => updateColumn(idx, { dataType: e.target.value })}
                      className="h-7 w-full rounded border bg-background px-1.5"
                    >
                      {PG_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-1.5">
                    <input
                      type="text"
                      placeholder="e.g. 255"
                      value={col.lengthOrPrecision ?? ""}
                      onChange={(e) =>
                        updateColumn(idx, {
                          lengthOrPrecision: e.target.value || null,
                        })
                      }
                      className="h-7 w-20 rounded border bg-background px-2"
                    />
                  </td>
                  <td className="p-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={col.isPrimaryKey}
                      onChange={(e) =>
                        updateColumn(idx, {
                          isPrimaryKey: e.target.checked,
                          nullable: e.target.checked ? false : col.nullable,
                        })
                      }
                    />
                  </td>
                  <td className="p-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={col.nullable}
                      disabled={col.isPrimaryKey}
                      onChange={(e) => updateColumn(idx, { nullable: e.target.checked })}
                    />
                  </td>
                  <td className="p-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={col.isUnique}
                      onChange={(e) => updateColumn(idx, { isUnique: e.target.checked })}
                    />
                  </td>
                  <td className="p-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={col.isIdentity}
                      onChange={(e) =>
                        updateColumn(idx, { isIdentity: e.target.checked })
                      }
                    />
                  </td>
                  <td className="p-1.5">
                    <input
                      type="text"
                      value={col.defaultValue ?? ""}
                      disabled={col.isIdentity}
                      onChange={(e) =>
                        updateColumn(idx, { defaultValue: e.target.value || null })
                      }
                      className="h-7 w-full rounded border bg-background px-2"
                    />
                  </td>
                  <td className="p-1.5 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        setSpec((prev) => ({
                          ...prev,
                          columns: prev.columns.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label="Remove column"
                      className="rounded p-1 text-destructive hover:bg-accent"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Foreign Keys & Indexes */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2 rounded border p-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Foreign Keys ({spec.foreignKeys.length})</h3>
            <Button size="sm" variant="outline" onClick={addFk}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add FK</span>
            </Button>
          </div>
          {spec.foreignKeys.map((fk, idx) => (
            <div key={idx} className="grid grid-cols-4 gap-1.5 font-mono">
              <input
                type="text"
                placeholder="col"
                value={fk.column}
                onChange={(e) =>
                  setSpec((prev) => ({
                    ...prev,
                    foreignKeys: prev.foreignKeys.map((item, i) =>
                      i === idx ? { ...item, column: e.target.value } : item,
                    ),
                  }))
                }
                className="h-7 rounded border bg-background px-1.5"
              />
              <input
                type="text"
                placeholder="ref_table"
                value={fk.refTable}
                onChange={(e) =>
                  setSpec((prev) => ({
                    ...prev,
                    foreignKeys: prev.foreignKeys.map((item, i) =>
                      i === idx ? { ...item, refTable: e.target.value } : item,
                    ),
                  }))
                }
                className="h-7 rounded border bg-background px-1.5"
              />
              <input
                type="text"
                placeholder="ref_col"
                value={fk.refColumn}
                onChange={(e) =>
                  setSpec((prev) => ({
                    ...prev,
                    foreignKeys: prev.foreignKeys.map((item, i) =>
                      i === idx ? { ...item, refColumn: e.target.value } : item,
                    ),
                  }))
                }
                className="h-7 rounded border bg-background px-1.5"
              />
              <select
                value={fk.onDelete}
                onChange={(e) =>
                  setSpec((prev) => ({
                    ...prev,
                    foreignKeys: prev.foreignKeys.map((item, i) =>
                      i === idx ? { ...item, onDelete: e.target.value } : item,
                    ),
                  }))
                }
                className="h-7 rounded border bg-background px-1"
              >
                <option value="NO ACTION">NO ACTION</option>
                <option value="CASCADE">CASCADE</option>
                <option value="SET NULL">SET NULL</option>
                <option value="RESTRICT">RESTRICT</option>
              </select>
            </div>
          ))}
        </section>

        <section className="space-y-2 rounded border p-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Indexes ({spec.indexes.length})</h3>
            <Button size="sm" variant="outline" onClick={addIndex}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Index</span>
            </Button>
          </div>
          {spec.indexes.map((ix, idx) => (
            <div key={idx} className="flex items-center gap-2 font-mono">
              <input
                type="text"
                placeholder="col1, col2"
                value={ix.columns.join(", ")}
                onChange={(e) =>
                  setSpec((prev) => ({
                    ...prev,
                    indexes: prev.indexes.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            columns: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          }
                        : item,
                    ),
                  }))
                }
                className="h-7 flex-1 rounded border bg-background px-2"
              />
              <label className="flex items-center gap-1 font-sans">
                <input
                  type="checkbox"
                  checked={ix.unique}
                  onChange={(e) =>
                    setSpec((prev) => ({
                      ...prev,
                      indexes: prev.indexes.map((item, i) =>
                        i === idx ? { ...item, unique: e.target.checked } : item,
                      ),
                    }))
                  }
                />
                <span>Unique</span>
              </label>
            </div>
          ))}
        </section>
      </div>

      {/* Generated DDL Preview */}
      <section className="space-y-1.5">
        <h3 className="font-semibold">Generated DDL Preview</h3>
        <pre className="max-h-52 overflow-auto rounded border bg-panel p-3 font-mono text-[11px] leading-relaxed">
          {ddlPreview}
        </pre>
      </section>
    </div>
  );
}
