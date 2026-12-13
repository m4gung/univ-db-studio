import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  Database,
  Eye,
  FileCode2,
  Folder,
  FunctionSquare,
  Layers,
  Loader2,
  Pencil,
  Puzzle,
  RefreshCw,
  Table2,
  Trash2,
} from "lucide-react";
import { ContextMenu } from "@/components/common/ContextMenu";
import { useObjectContextMenu } from "@/hooks/useObjectContextMenu";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type {
  DatabaseInfo,
  ExtensionInfo,
  RelationInfo,
  RoutineInfo,
  SchemaInfo,
  SequenceInfo,
  TypeInfo,
} from "@/types/studio";

interface ExplorerTreeProps {
  connectionId: string;
  searchQuery: string;
}

export function ExplorerTree({ connectionId, searchQuery }: ExplorerTreeProps) {
  const {
    openTableTab,
    openSchemaTab,
    openErdTab,
    openSqlTab,
    selectExplorerObject,
    connectionStatuses,
    switchDatabase,
    savedScriptsByConn,
    loadSavedScripts,
    renameSavedScript,
    deleteSavedScript,
    addLog,
  } = useStudioStore();
  const objectMenu = useObjectContextMenu();
  const [renamingScriptId, setRenamingScriptId] = React.useState<string | null>(null);
  const [scriptNameDraft, setScriptNameDraft] = React.useState("");
  const [databases, setDatabases] = React.useState<DatabaseInfo[]>([]);
  const [showAllDbs, setShowAllDbs] = React.useState(true);
  const [schemas, setSchemas] = React.useState<SchemaInfo[]>([]);
  const [extensions, setExtensions] = React.useState<ExtensionInfo[]>([]);
  const [loadingSchemas, setLoadingSchemas] = React.useState(false);
  const [expandedSchemas, setExpandedSchemas] = React.useState<Record<string, boolean>>(
    {},
  );
  const [expandedCategories, setExpandedCategories] = React.useState<
    Record<string, boolean>
  >({});
  const [relationsBySchema, setRelationsBySchema] = React.useState<
    Record<string, RelationInfo[]>
  >({});
  const [routinesBySchema, setRoutinesBySchema] = React.useState<
    Record<string, RoutineInfo[]>
  >({});
  const [sequencesBySchema, setSequencesBySchema] = React.useState<
    Record<string, SequenceInfo[]>
  >({});
  const [typesBySchema, setTypesBySchema] = React.useState<Record<string, TypeInfo[]>>(
    {},
  );

  const loadRoot = React.useCallback(async () => {
    setLoadingSchemas(true);
    try {
      const [dbRes, schemaRes, extRes] = await Promise.allSettled([
        studioApi.listDatabases(connectionId),
        studioApi.listSchemas(connectionId),
        studioApi.listExtensions(connectionId),
      ]);
      if (dbRes.status === "fulfilled") setDatabases(dbRes.value);
      if (schemaRes.status === "fulfilled") setSchemas(schemaRes.value);
      else addLog("error", `Failed to load schemas: ${String(schemaRes.reason)}`);
      if (extRes.status === "fulfilled") setExtensions(extRes.value);
    } finally {
      setLoadingSchemas(false);
    }
  }, [connectionId, addLog]);

  React.useEffect(() => {
    void loadRoot();
    void loadSavedScripts(connectionId);
  }, [loadRoot, loadSavedScripts, connectionId]);

  const handleRefresh = async () => {
    await studioApi.refreshMetadata(connectionId);
    setRelationsBySchema({});
    setRoutinesBySchema({});
    setSequencesBySchema({});
    setTypesBySchema({});
    await loadRoot();
    addLog("info", "Refreshed database metadata cache");
  };

  const toggleSchema = async (schemaName: string) => {
    const nextOpen = !expandedSchemas[schemaName];
    setExpandedSchemas((prev) => ({ ...prev, [schemaName]: nextOpen }));
    openSchemaTab(connectionId, schemaName, "all");

    if (nextOpen && !relationsBySchema[schemaName]) {
      const [relsRes, routinesRes, seqsRes, typesRes] = await Promise.allSettled([
        studioApi.listRelations(connectionId, schemaName),
        studioApi.listRoutines(connectionId, schemaName),
        studioApi.listSequences(connectionId, schemaName),
        studioApi.listTypes(connectionId, schemaName),
      ]);

      if (relsRes.status === "fulfilled") {
        setRelationsBySchema((prev) => ({ ...prev, [schemaName]: relsRes.value }));
      } else {
        addLog("error", `Failed to load tables for "${schemaName}": ${relsRes.reason}`);
      }
      if (routinesRes.status === "fulfilled") {
        setRoutinesBySchema((prev) => ({ ...prev, [schemaName]: routinesRes.value }));
      }
      if (seqsRes.status === "fulfilled") {
        setSequencesBySchema((prev) => ({ ...prev, [schemaName]: seqsRes.value }));
      }
      if (typesRes.status === "fulfilled") {
        setTypesBySchema((prev) => ({ ...prev, [schemaName]: typesRes.value }));
      }
    }
  };

  const toggleCategory = (key: string) => {
    setExpandedCategories((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const activeDbName = connectionStatuses[connectionId]?.activeDatabase;
  const query = searchQuery.toLowerCase();
  const visibleDatabases = (
    showAllDbs ? databases : databases.filter((d) => d.name === activeDbName)
  ).filter((d) => d.name.toLowerCase().includes(query));
  const savedScripts = (savedScriptsByConn[connectionId] ?? []).filter((s) =>
    s.title.toLowerCase().includes(query),
  );

  const handleSwitchDatabase = async (dbName: string) => {
    if (dbName === activeDbName) return;
    try {
      await switchDatabase(connectionId, dbName);
      setExpandedSchemas({});
      setRelationsBySchema({});
      setRoutinesBySchema({});
      setSequencesBySchema({});
      setTypesBySchema({});
      await loadRoot();
    } catch (error) {
      addLog("error", `Failed to switch database: ${String(error)}`);
    }
  };

  return (
    <div className="mt-1.5 space-y-1 pl-3 border-l border-border/70">
      <div className="flex items-center justify-between px-1 py-0.5 text-[11px] text-muted-foreground">
        <span>Databases ({databases.length})</span>
        <label className="flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={showAllDbs}
            onChange={(e) => setShowAllDbs(e.target.checked)}
          />
          <span>Show all</span>
        </label>
      </div>

      {visibleDatabases.length > 0 && (
        <ul className="space-y-0.5 pb-1">
          {visibleDatabases.map((db) => {
            const isCurrent = db.name === activeDbName;
            return (
              <li key={db.name}>
                <button
                  type="button"
                  onClick={() => void handleSwitchDatabase(db.name)}
                  className={`flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-accent ${
                    isCurrent
                      ? "bg-accent/70 font-semibold text-foreground"
                      : "text-muted-foreground"
                  }`}
                  title={isCurrent ? "Active database" : `Switch to ${db.name}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Database
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isCurrent ? "text-primary" : "text-muted-foreground"
                      }`}
                    />
                    <span className="truncate">{db.name}</span>
                  </span>
                  {isCurrent && (
                    <span className="shrink-0 rounded border px-1 text-[9px] text-primary">
                      ACTIVE
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <CategoryNode
        label={`Saved Scripts (${savedScripts.length})`}
        open={expandedCategories["root:scripts"] ?? true}
        onToggle={() => toggleCategory("root:scripts")}
      >
        {savedScripts.length === 0 ? (
          <div className="px-2 py-1 text-[11px] text-muted-foreground">
            No saved scripts yet.
          </div>
        ) : (
          savedScripts.map((script) => (
            <div
              key={script.id}
              className="group/script flex items-center justify-between gap-1 rounded px-1.5 py-1 text-xs hover:bg-accent"
            >
              {renamingScriptId === script.id ? (
                <input
                  autoFocus
                  type="text"
                  value={scriptNameDraft}
                  onChange={(e) => setScriptNameDraft(e.target.value)}
                  onBlur={() => {
                    void renameSavedScript(connectionId, script.id, scriptNameDraft);
                    setRenamingScriptId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      void renameSavedScript(connectionId, script.id, scriptNameDraft);
                      setRenamingScriptId(null);
                    } else if (e.key === "Escape") {
                      setRenamingScriptId(null);
                    }
                  }}
                  className="h-5 flex-1 rounded border bg-background px-1 text-xs"
                />
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    openSqlTab(script.title, script.sqlText, script.id, connectionId)
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="truncate">{script.title}</span>
                </button>
              )}
              <div className="flex items-center gap-0.5 opacity-0 group-hover/script:opacity-100">
                <button
                  type="button"
                  title="Rename script"
                  aria-label={`Rename ${script.title}`}
                  onClick={() => {
                    setRenamingScriptId(script.id);
                    setScriptNameDraft(script.title);
                  }}
                  className="rounded p-0.5 hover:bg-background"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Delete script"
                  aria-label={`Delete ${script.title}`}
                  onClick={() => void deleteSavedScript(connectionId, script.id)}
                  className="rounded p-0.5 text-destructive hover:bg-background"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))
        )}
      </CategoryNode>
      <div className="flex items-center justify-between px-1 py-0.5 text-[11px] text-muted-foreground">
        <span>Schemas ({schemas.length})</span>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          title="Refresh metadata"
          aria-label="Refresh metadata"
          className="rounded p-0.5 hover:bg-accent hover:text-foreground"
        >
          <RefreshCw className={`h-3 w-3 ${loadingSchemas ? "animate-spin" : ""}`} />
        </button>
      </div>

      {loadingSchemas && schemas.length === 0 ? (
        <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>Loading schemas...</span>
        </div>
      ) : (
        <ul className="space-y-0.5">
          {schemas.map((schema) => {
            const isOpen = Boolean(expandedSchemas[schema.name]);
            const rels = (relationsBySchema[schema.name] ?? []).filter((r) =>
              r.name.toLowerCase().includes(query),
            );
            const tables = rels.filter((r) => r.kind === "table");
            const views = rels.filter((r) => r.kind === "view");
            const matViews = rels.filter((r) => r.kind === "materialized_view");
            const routines = (routinesBySchema[schema.name] ?? []).filter((r) =>
              r.name.toLowerCase().includes(query),
            );
            const sequences = (sequencesBySchema[schema.name] ?? []).filter((s) =>
              s.name.toLowerCase().includes(query),
            );
            const types = (typesBySchema[schema.name] ?? []).filter((t) =>
              t.name.toLowerCase().includes(query),
            );

            return (
              <li key={schema.name}>
                <div className="group/schema flex items-center gap-1 rounded hover:bg-accent">
                  <button
                    type="button"
                    onClick={() => void toggleSchema(schema.name)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1 text-left text-xs"
                  >
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <Folder className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate font-medium">{schema.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openErdTab(connectionId, schema.name)}
                    title={`Open ERD Diagram for ${schema.name}`}
                    className="mr-1 hidden rounded border px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-background hover:text-foreground group-hover/schema:inline-block"
                  >
                    ERD
                  </button>
                </div>

                {isOpen && (
                  <div className="ml-3 space-y-0.5 border-l border-border/60 pl-2">
                    <CategoryNode
                      label={`Tables (${tables.length})`}
                      open={expandedCategories[`${schema.name}:tables`] ?? true}
                      onToggle={() => {
                        toggleCategory(`${schema.name}:tables`);
                        openSchemaTab(connectionId, schema.name, "table");
                      }}
                    >
                      {tables.map((tbl) => (
                        <button
                          key={tbl.name}
                          type="button"
                          onClick={() =>
                            void selectExplorerObject(
                              connectionId,
                              schema.name,
                              tbl.name,
                              "table",
                            )
                          }
                          onDoubleClick={() =>
                            openTableTab(connectionId, schema.name, tbl.name)
                          }
                          onContextMenu={(e) =>
                            objectMenu.openMenu(
                              e,
                              connectionId,
                              schema.name,
                              tbl.name,
                              "table",
                            )
                          }
                          className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-accent"
                          title="Click to inspect, double-click to browse table data, right-click for SQL/DDL"
                        >
                          <Table2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate">{tbl.name}</span>
                        </button>
                      ))}
                    </CategoryNode>

                    <CategoryNode
                      label={`Views (${views.length})`}
                      open={Boolean(expandedCategories[`${schema.name}:views`])}
                      onToggle={() => {
                        toggleCategory(`${schema.name}:views`);
                        openSchemaTab(connectionId, schema.name, "view");
                      }}
                    >
                      {views.map((v) => (
                        <button
                          key={v.name}
                          type="button"
                          onClick={() =>
                            void selectExplorerObject(
                              connectionId,
                              schema.name,
                              v.name,
                              "view",
                            )
                          }
                          onContextMenu={(e) =>
                            objectMenu.openMenu(
                              e,
                              connectionId,
                              schema.name,
                              v.name,
                              "view",
                            )
                          }
                          className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-accent"
                        >
                          <Eye className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate">{v.name}</span>
                        </button>
                      ))}
                    </CategoryNode>

                    {matViews.length > 0 && (
                      <CategoryNode
                        label={`Materialized Views (${matViews.length})`}
                        open={Boolean(expandedCategories[`${schema.name}:matviews`])}
                        onToggle={() => toggleCategory(`${schema.name}:matviews`)}
                      >
                        {matViews.map((mv) => (
                          <button
                            key={mv.name}
                            type="button"
                            onClick={() =>
                              void selectExplorerObject(
                                connectionId,
                                schema.name,
                                mv.name,
                                "materialized_view",
                              )
                            }
                            className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-accent"
                          >
                            <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="truncate">{mv.name}</span>
                          </button>
                        ))}
                      </CategoryNode>
                    )}

                    <CategoryNode
                      label={`Functions & Procedures (${routines.length})`}
                      open={Boolean(expandedCategories[`${schema.name}:routines`])}
                      onToggle={() => toggleCategory(`${schema.name}:routines`)}
                    >
                      {routines.map((rt, idx) => (
                        <div
                          key={`${rt.name}-${idx}`}
                          className="flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-muted-foreground"
                        >
                          <FunctionSquare className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate text-foreground">{rt.name}</span>
                        </div>
                      ))}
                    </CategoryNode>

                    <CategoryNode
                      label={`Sequences (${sequences.length})`}
                      open={Boolean(expandedCategories[`${schema.name}:sequences`])}
                      onToggle={() => toggleCategory(`${schema.name}:sequences`)}
                    >
                      {sequences.map((seq) => (
                        <div
                          key={seq.name}
                          className="truncate px-2 py-0.5 text-xs text-muted-foreground"
                        >
                          {seq.name}
                        </div>
                      ))}
                    </CategoryNode>

                    <CategoryNode
                      label={`Types (${types.length})`}
                      open={Boolean(expandedCategories[`${schema.name}:types`])}
                      onToggle={() => toggleCategory(`${schema.name}:types`)}
                    >
                      {types.map((t) => (
                        <div
                          key={t.name}
                          className="flex items-center justify-between px-2 py-0.5 text-xs"
                        >
                          <span className="truncate">{t.name}</span>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {t.kind}
                          </span>
                        </div>
                      ))}
                    </CategoryNode>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {extensions.length > 0 && (
        <CategoryNode
          label={`Extensions (${extensions.length})`}
          open={Boolean(expandedCategories["root:extensions"])}
          onToggle={() => toggleCategory("root:extensions")}
        >
          {extensions.map((ext) => (
            <div
              key={ext.name}
              className="flex items-center justify-between px-2 py-0.5 text-xs"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Puzzle className="h-3 w-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{ext.name}</span>
              </span>
              <span className="text-[10px] font-mono text-muted-foreground">
                {ext.version}
              </span>
            </div>
          ))}
        </CategoryNode>
      )}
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

function CategoryNode({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0" />
        )}
        <span className="truncate">{label}</span>
      </button>
      {open && <div className="ml-2 space-y-0.5">{children}</div>}
    </div>
  );
}
