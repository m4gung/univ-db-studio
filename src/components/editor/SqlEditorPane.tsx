import * as React from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import type { editor as MonacoEditor, Position } from "monaco-editor";
import { Play, Save, Square, Sparkles, FileSearch, AlertTriangle } from "lucide-react";
import { Button } from "@/components/common/Button";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";

interface SqlEditorPaneProps {
  tabId: string;
  value: string;
  onChange: (value: string) => void;
}

const DESTRUCTIVE_PATTERN = /\b(DROP|TRUNCATE|DELETE|ALTER)\b/i;

const SQL_KEYWORDS = [
  "SELECT",
  "FROM",
  "WHERE",
  "INSERT INTO",
  "UPDATE",
  "DELETE FROM",
  "CREATE TABLE",
  "ALTER TABLE",
  "DROP TABLE",
  "JOIN",
  "LEFT JOIN",
  "INNER JOIN",
  "GROUP BY",
  "ORDER BY",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "EXPLAIN",
  "EXPLAIN ANALYZE",
];

export function SqlEditorPane({ tabId, value, onChange }: SqlEditorPaneProps) {
  const {
    settings,
    tabs,
    activeConnectionId,
    connections,
    connectionStatuses,
    executingQueryId,
    runSqlQuery,
    cancelActiveQuery,
    saveSqlTab,
    renameTab,
  } = useStudioStore();

  const currentTab = tabs.find((t) => t.id === tabId);
  const [saveTitle, setSaveTitle] = React.useState(currentTab?.title ?? "Query");
  const [savingScript, setSavingScript] = React.useState(false);
  const saveTitleRef = React.useRef(saveTitle);
  saveTitleRef.current = saveTitle;

  React.useEffect(() => {
    if (currentTab?.title) {
      setSaveTitle(currentTab.title);
    }
  }, [currentTab?.title]);

  const editorRef = React.useRef<Parameters<OnMount>[0] | null>(null);
  const saveActionRef = React.useRef<() => void>(() => {});
  const runActionRef = React.useRef<() => void>(() => {});
  const [confirmPrompt, setConfirmPrompt] = React.useState<{
    sql: string;
    reason: string;
  } | null>(null);
  const [isDark, setIsDark] = React.useState(false);

  React.useEffect(() => {
    const syncTheme = () => {
      setIsDark(document.documentElement.classList.contains("dark"));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  const getTargetSql = (): string => {
    const editor = editorRef.current;
    if (editor) {
      const selection = editor.getSelection();
      if (selection && !selection.isEmpty()) {
        const selectedText = editor.getModel()?.getValueInRange(selection);
        if (selectedText?.trim()) {
          return selectedText;
        }
      }
    }
    return value;
  };

  const executeWithSafety = (rawSql: string, force = false) => {
    const trimmed = rawSql.trim();
    if (!trimmed) return;

    if (!force && settings.confirmDestructiveQueries) {
      if (/\bEXPLAIN\s+ANALYZE\b/i.test(trimmed)) {
        setConfirmPrompt({
          sql: trimmed,
          reason:
            "EXPLAIN ANALYZE actually executes the statement on PostgreSQL. Proceed?",
        });
        return;
      }
      if (DESTRUCTIVE_PATTERN.test(trimmed)) {
        setConfirmPrompt({
          sql: trimmed,
          reason:
            "This query contains a potentially destructive statement (DROP, TRUNCATE, DELETE, or ALTER). Confirm execution?",
        });
        return;
      }
    }
    void runSqlQuery(trimmed);
  };

  const handleExplain = (analyze: boolean) => {
    const target = getTargetSql().trim().replace(/;+$/, "");
    if (!target) return;
    const prefix = analyze ? "EXPLAIN (ANALYZE, BUFFERS)" : "EXPLAIN";
    executeWithSafety(`${prefix} ${target};`, false);
  };

  const handleFormat = () => {
    let formatted = value;
    for (const kw of [
      "select",
      "from",
      "where",
      "group by",
      "order by",
      "limit",
      "left join",
      "inner join",
      "join",
      "and",
      "or",
    ]) {
      const re = new RegExp(`\\b${kw}\\b`, "gi");
      formatted = formatted.replace(re, kw.toUpperCase());
    }
    onChange(formatted);
  };

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      runActionRef.current();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      saveActionRef.current();
    });

    monaco.languages.registerCompletionItemProvider("sql", {
      provideCompletionItems: async (
        model: MonacoEditor.ITextModel,
        position: Position,
      ) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };

        const suggestions = SQL_KEYWORDS.map((kw) => ({
          label: kw,
          kind: monaco.languages.CompletionItemKind.Keyword,
          insertText: kw,
          range,
        }));

        if (activeConnectionId) {
          try {
            const schemas = await studioApi.listSchemas(activeConnectionId);
            for (const s of schemas.slice(0, 8)) {
              suggestions.push({
                label: s.name,
                kind: monaco.languages.CompletionItemKind.Module,
                insertText: s.name,
                range,
              });
            }
            const rels = await studioApi.listRelations(activeConnectionId, "public");
            for (const r of rels) {
              suggestions.push({
                label: r.name,
                kind: monaco.languages.CompletionItemKind.Struct,
                insertText: r.name,
                range,
              });
            }
          } catch {
            // Ignore autocomplete metadata errors when disconnected
          }
        }

        return { suggestions };
      },
    });
  };

  const handleSaveScript = async () => {
    setSavingScript(true);
    try {
      await saveSqlTab(tabId, saveTitleRef.current);
    } finally {
      setSavingScript(false);
    }
  };

  saveActionRef.current = () => {
    void handleSaveScript();
  };
  runActionRef.current = () => {
    executeWithSafety(getTargetSql());
  };

  const activeConn = connections.find((c) => c.id === activeConnectionId);
  const isConnected =
    Boolean(activeConnectionId) &&
    connectionStatuses[activeConnectionId!]?.state === "connected";

  return (
    <div className="flex h-full flex-col">
      {/* Editor Toolbar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b bg-panel/60 px-2.5">
        <div className="flex items-center gap-1.5">
          {executingQueryId ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => void cancelActiveQuery()}
            >
              <Square className="h-3 w-3" />
              <span>Stop</span>
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => executeWithSafety(getTargetSql())}
              title="Run query or selection (Cmd+Enter)"
            >
              <Play className="h-3 w-3" />
              <span>Run</span>
            </Button>
          )}

          <Button
            size="sm"
            variant="outline"
            onClick={() => handleExplain(false)}
            disabled={Boolean(executingQueryId)}
            title="Show PostgreSQL query plan"
          >
            <FileSearch className="h-3.5 w-3.5" />
            <span>Explain</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => handleExplain(true)}
            disabled={Boolean(executingQueryId)}
            title="Run EXPLAIN ANALYZE (executes query)"
          >
            <span>Explain Analyze</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={handleFormat}
            title="Uppercase SQL keywords"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Format</span>
          </Button>

          <div className="mx-1 h-4 w-px bg-border" />

          <input
            type="text"
            aria-label="Script name"
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.target.value)}
            onBlur={() => {
              if (saveTitle.trim() && saveTitle.trim() !== currentTab?.title) {
                void renameTab(tabId, saveTitle);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && saveTitle.trim()) {
                e.preventDefault();
                void renameTab(tabId, saveTitle);
              }
            }}
            className="h-7 w-36 rounded border bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={savingScript || !activeConnectionId}
            onClick={() => void handleSaveScript()}
            title="Save SQL script to active connection (Cmd+S)"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{currentTab?.savedScriptId ? "Update" : "Save"}</span>
          </Button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {activeConn ? (
            <span className="font-mono">
              {activeConn.name}
              {!isConnected && " (not connected)"}
            </span>
          ) : (
            <span>No connection selected</span>
          )}
        </div>
      </div>

      {confirmPrompt && (
        <div
          role="alertdialog"
          aria-label="Confirm Query Execution"
          className="flex items-center justify-between gap-3 border-b border-status-warning/40 bg-status-warning/10 px-3 py-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-status-warning" />
            <span>{confirmPrompt.reason}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={() => setConfirmPrompt(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                const sqlToRun = confirmPrompt.sql;
                setConfirmPrompt(null);
                executeWithSafety(sqlToRun, true);
              }}
            >
              Execute Anyway
            </Button>
          </div>
        </div>
      )}

      {/* Monaco SQL Editor */}
      <div className="min-h-0 flex-1" aria-label="SQL Editor">
        <Editor
          height="100%"
          defaultLanguage="sql"
          theme={isDark ? "vs-dark" : "light"}
          value={value}
          onChange={(val) => onChange(val ?? "")}
          onMount={handleMount}
          options={{
            fontSize: settings.editorFontSize,
            minimap: { enabled: false },
            lineNumbers: "on",
            folding: true,
            wordWrap: "on",
            automaticLayout: true,
            scrollBeyondLastLine: false,
            tabSize: 2,
          }}
        />
      </div>
    </div>
  );
}
