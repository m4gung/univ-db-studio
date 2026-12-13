import * as React from "react";
import { ChevronDown, FileCode2, Plus, Table2, X } from "lucide-react";
import { Button } from "@/components/common/Button";
import { ContextMenu, type ContextMenuItem } from "@/components/common/ContextMenu";
import { AdminMonitorTab } from "@/components/admin/AdminMonitorTab";
import { BackupRestoreTab } from "@/components/backup/BackupRestoreTab";
import { CompareDeployTab } from "@/components/compare/CompareDeployTab";
import { ErdDiagramTab } from "@/components/erd/ErdDiagramTab";
import { TableDataTab } from "@/components/data-grid/TableDataTab";
import { TableDesignerTab } from "@/components/designer/TableDesignerTab";
import { SqlEditorPane } from "@/components/editor/SqlEditorPane";
import { SchemaObjectsTab } from "@/components/explorer/SchemaObjectsTab";
import { useStudioStore } from "@/stores/useStudioStore";
import { cn } from "@/utils/cn";

export function WorkspaceArea() {
  const {
    tabs,
    activeTabId,
    drivers,
    selectTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight,
    closeAllTabs,
    renameTab,
    duplicateTab,
    openSqlTab,
    updateTabContent,
    setSettingsOpen,
  } = useStudioStore();

  const [tabMenu, setTabMenu] = React.useState<{
    x: number;
    y: number;
    tabId: string;
  } | null>(null);
  const [renamingTabId, setRenamingTabId] = React.useState<string | null>(null);
  const [tabListOpen, setTabListOpen] = React.useState(false);
  const tabListRef = React.useRef<HTMLDivElement>(null);
  const renameInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!tabListOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tabListRef.current && !tabListRef.current.contains(e.target as Node)) {
        setTabListOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [tabListOpen]);
  const renameCancelledRef = React.useRef(false);

  React.useEffect(() => {
    if (!renamingTabId) return;
    const raf = requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [renamingTabId]);

  const commitRename = (tabId: string) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      setRenamingTabId(null);
      return;
    }
    const nextTitle = renameInputRef.current?.value.trim() ?? "";
    setRenamingTabId(null);
    if (nextTitle) {
      void renameTab(tabId, nextTitle);
    }
  };

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const tabMenuItems: ContextMenuItem[] = tabMenu
    ? (() => {
        const targetTab = tabs.find((t) => t.id === tabMenu.tabId);
        const tabIdx = tabs.findIndex((t) => t.id === tabMenu.tabId);
        return [
          {
            id: "rename-tab",
            label: "Rename Tab",
            onSelect: () => {
              if (targetTab) {
                renameCancelledRef.current = false;
                setRenamingTabId(targetTab.id);
              }
            },
          },
          {
            id: "duplicate-tab",
            label: "Duplicate SQL Tab",
            disabled: targetTab?.kind !== "sql",
            onSelect: () => duplicateTab(tabMenu.tabId),
          },
          {
            id: "close-tab",
            label: "Close",
            separatorBefore: true,
            onSelect: () => closeTab(tabMenu.tabId),
          },
          {
            id: "close-others",
            label: "Close Others",
            disabled: tabs.length <= 1,
            onSelect: () => closeOtherTabs(tabMenu.tabId),
          },
          {
            id: "close-right",
            label: "Close to the Right",
            disabled: tabIdx === -1 || tabIdx >= tabs.length - 1,
            onSelect: () => closeTabsToRight(tabMenu.tabId),
          },
          {
            id: "close-all",
            label: "Close All",
            separatorBefore: true,
            onSelect: () => closeAllTabs(),
          },
        ];
      })()
    : [];

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Tab bar */}
      <div className="flex h-9 shrink-0 items-center border-b bg-panel px-1">
        <div
          className="flex flex-1 items-center gap-0.5 overflow-x-auto"
          role="tablist"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              e.currentTarget.scrollLeft += e.deltaY;
            }
          }}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTabMenu({ x: e.clientX, y: e.clientY, tabId: tab.id });
                }}
                className={cn(
                  "group flex h-7 max-w-[190px] shrink-0 items-center gap-1.5 rounded-t border border-b-0 px-2.5 text-xs transition-colors",
                  isActive
                    ? "border-border border-t-2 border-t-primary bg-background text-foreground font-medium"
                    : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                {renamingTabId === tab.id ? (
                  <input
                    ref={renameInputRef}
                    autoFocus
                    type="text"
                    aria-label="Rename tab"
                    defaultValue={tab.title}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={() => commitRename(tab.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitRename(tab.id);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        renameCancelledRef.current = true;
                        setRenamingTabId(null);
                      }
                    }}
                    className="h-5 w-28 rounded border bg-background px-1 text-xs focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => selectTab(tab.id)}
                    onDoubleClick={() => {
                      renameCancelledRef.current = false;
                      setRenamingTabId(tab.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus:outline-none"
                  >
                    {tab.kind === "table" ? (
                      <Table2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                    ) : (
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                    )}
                    <span className="truncate">{tab.title}</span>
                    {tab.dirty && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                    )}
                  </button>
                )}
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => closeTab(tab.id)}
                    aria-label={`Close ${tab.title}`}
                    className="rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={() => openSqlTab()}
          aria-label="New SQL Tab"
          title="New SQL Tab (Cmd+N)"
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>

        {tabs.length > 1 && (
          <div ref={tabListRef} className="relative ml-0.5 shrink-0">
            <Button
              variant={tabListOpen ? "secondary" : "ghost"}
              size="sm"
              className="h-7 px-1.5 text-[11px]"
              onClick={() => setTabListOpen((v) => !v)}
              aria-label="Open Tabs List"
              title="Switch or close open tabs"
            >
              <span>{tabs.length}</span>
              <ChevronDown className="h-3 w-3" />
            </Button>
            {tabListOpen && (
              <div className="absolute right-0 top-full z-50 mt-1 max-h-72 w-64 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg">
                <div className="flex items-center justify-between border-b px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  <span>Open Tabs ({tabs.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTabListOpen(false);
                      closeAllTabs();
                    }}
                    className="text-destructive hover:underline"
                  >
                    Close All
                  </button>
                </div>
                {tabs.map((t) => (
                  <div
                    key={t.id}
                    className={cn(
                      "flex items-center justify-between gap-1 rounded px-2 py-1 text-xs hover:bg-accent",
                      t.id === activeTab?.id && "bg-accent font-medium",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        selectTab(t.id);
                        setTabListOpen(false);
                      }}
                      className="min-w-0 flex-1 truncate text-left"
                    >
                      {t.title}
                    </button>
                    {tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={() => closeTab(t.id)}
                        aria-label={`Close ${t.title}`}
                        className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Tab content */}
      <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
        {activeTab?.kind === "welcome" ? (
          <div className="mx-auto max-w-3xl p-8 space-y-6">
            <div>
              <h1 className="text-xl font-semibold tracking-tight">
                Universal DB Studio
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Desktop Foundation (Phase 1). Architecture, adapter registry, theme
                system, and workspace layout persistence are active.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border bg-card p-4">
                <h2 className="text-sm font-medium">Quick Actions</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Open a SQL scratchpad tab or adjust workspace preferences.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => openSqlTab()}>
                    Open SQL Editor Tab
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSettingsOpen(true)}
                  >
                    Configure Settings
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border bg-card p-4">
                <h2 className="text-sm font-medium">Registered Database Drivers</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Loaded dynamically from the Rust DriverRegistry.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {drivers.map((d) => (
                    <span
                      key={d.engine}
                      className="rounded border bg-panel px-2 py-0.5 text-xs font-medium"
                    >
                      {d.displayName}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : activeTab?.kind === "table" &&
          activeTab.connectionId &&
          activeTab.schema &&
          activeTab.tableName ? (
          <TableDataTab
            connectionId={activeTab.connectionId}
            schema={activeTab.schema}
            tableName={activeTab.tableName}
          />
        ) : activeTab?.kind === "designer" ? (
          <TableDesignerTab
            connectionId={activeTab.connectionId}
            initialSchema={activeTab.schema}
          />
        ) : activeTab?.kind === "backup" ? (
          <BackupRestoreTab />
        ) : activeTab?.kind === "admin" ? (
          <AdminMonitorTab />
        ) : activeTab?.kind === "compare" ? (
          <CompareDeployTab />
        ) : activeTab?.kind === "erd" ? (
          <ErdDiagramTab
            connectionId={activeTab.connectionId}
            initialSchema={activeTab.schema}
          />
        ) : activeTab?.kind === "object" && activeTab.connectionId && activeTab.schema ? (
          <SchemaObjectsTab
            connectionId={activeTab.connectionId}
            schema={activeTab.schema}
            initialFilter={
              (activeTab.content as "all" | "table" | "view" | "materialized_view") ||
              "all"
            }
          />
        ) : (
          <SqlEditorPane
            tabId={activeTab.id}
            value={activeTab?.content ?? ""}
            onChange={(val) => activeTab && updateTabContent(activeTab.id, val)}
          />
        )}
      </div>

      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={tabMenuItems}
          onClose={() => setTabMenu(null)}
        />
      )}
    </main>
  );
}
