import * as React from "react";
import {
  ChevronDown,
  Command,
  Database,
  GitCompare,
  HardDriveDownload,
  Monitor,
  Moon,
  Network,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Plus,
  Settings,
  Sun,
  Table2,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { useStudioStore } from "@/stores/useStudioStore";
import type { ThemeMode } from "@/types/studio";

const THEME_CYCLE: ThemeMode[] = ["system", "light", "dark"];

export function TopToolbar() {
  const {
    settings,
    layout,
    connections,
    connectionStatuses,
    activeConnectionId,
    setActiveConnectionId,
    openNewConnectionDialog,
    setTheme,
    toggleSidebar,
    toggleBottomPanel,
    toggleRightPanel,
    openSqlTab,
    openDesignerTab,
    openBackupTab,
    openAdminTab,
    openCompareTab,
    openErdTab,
    setSettingsOpen,
    setCommandPaletteOpen,
  } = useStudioStore();

  const cycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(settings.theme);
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    void setTheme(next);
  };

  const ThemeIcon =
    settings.theme === "dark" ? Moon : settings.theme === "light" ? Sun : Monitor;

  const activeStatus = activeConnectionId
    ? connectionStatuses[activeConnectionId]?.state
    : undefined;

  const [toolsOpen, setToolsOpen] = React.useState(false);
  const toolsRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setToolsOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b bg-panel px-3">
      <div className="flex items-center gap-3 shrink-0">
        <div className="flex items-center gap-2 pr-2">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-5 w-5 text-primary"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <ellipse cx="12" cy="5.5" rx="7.5" ry="2.75" />
            <path d="M4.5 5.5v13c0 1.52 3.36 2.75 7.5 2.75s7.5-1.23 7.5-2.75v-13" />
            <path d="M4.5 12c0 1.52 3.36 2.75 7.5 2.75s7.5-1.23 7.5-2.75" />
          </svg>
          <span className="text-sm font-semibold tracking-tight">
            Universal DB Studio
          </span>
        </div>

        <div className="h-4 w-px bg-border" />

        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs">
            <Database className="h-3.5 w-3.5 text-muted-foreground" />
            <select
              aria-label="Active Connection"
              value={activeConnectionId ?? ""}
              onChange={(e) => void setActiveConnectionId(e.target.value || null)}
              className="bg-transparent text-xs focus:outline-none"
            >
              <option value="">No active connection</option>
              {connections.map((conn) => (
                <option key={conn.id} value={conn.id}>
                  {conn.name} ({conn.database})
                </option>
              ))}
            </select>
            {activeStatus === "connected" && (
              <span
                className="h-2 w-2 rounded-full bg-status-connected"
                title="Connected"
              />
            )}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => openNewConnectionDialog()}
            title="New Database Connection (Cmd+Shift+C)"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Connection</span>
            <kbd className="hidden xl:inline ml-1 rounded border bg-background px-1 text-[10px] font-mono text-muted-foreground">
              ⇧⌘C
            </kbd>
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => openSqlTab()}
            title="Open new SQL editor tab (Cmd+N)"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New SQL</span>
            <kbd className="hidden xl:inline ml-1 rounded border bg-background px-1 text-[10px] font-mono text-muted-foreground">
              ⌘N
            </kbd>
          </Button>

          <div ref={toolsRef} className="relative">
            <Button
              variant={toolsOpen ? "secondary" : "ghost"}
              size="sm"
              aria-expanded={toolsOpen}
              aria-haspopup="menu"
              onClick={() => setToolsOpen((v) => !v)}
              title="Database Tools (Designer, ERD, Compare & Deploy, Backup, Monitor)"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>Tools</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </Button>

            {toolsOpen && (
              <div
                role="menu"
                className="absolute left-0 top-full z-50 mt-1 w-64 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                {[
                  {
                    id: "designer",
                    label: "Table Designer",
                    shortcut: "⇧⌘T",
                    icon: Table2,
                    action: () => openDesignerTab(),
                  },
                  {
                    id: "erd",
                    label: "ERD Diagram",
                    shortcut: "⇧⌘E",
                    icon: Network,
                    action: () => openErdTab(),
                  },
                  {
                    id: "compare",
                    label: "Compare & Deploy",
                    shortcut: "⇧⌘D",
                    icon: GitCompare,
                    action: () => openCompareTab(),
                  },
                  {
                    id: "backup",
                    label: "Backup & Restore",
                    shortcut: "⇧⌘B",
                    icon: HardDriveDownload,
                    action: () => openBackupTab(),
                  },
                  {
                    id: "monitor",
                    label: "Server Monitor",
                    shortcut: "⇧⌘M",
                    icon: Monitor,
                    action: () => openAdminTab(),
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setToolsOpen(false);
                        item.action();
                      }}
                      className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs hover:bg-accent"
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{item.label}</span>
                      </span>
                      <kbd className="rounded border bg-background px-1 text-[10px] font-mono text-muted-foreground">
                        {item.shortcut}
                      </kbd>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setCommandPaletteOpen(true)}
          title="Command Palette (Cmd+K)"
          className="text-muted-foreground"
        >
          <Command className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Commands</span>
          <kbd className="ml-1 rounded border bg-background px-1 text-[10px] font-mono text-muted-foreground">
            ⌘K
          </kbd>
        </Button>

        <div className="mx-1 h-4 w-px bg-border" />

        <Button
          variant={layout.sidebarVisible ? "secondary" : "ghost"}
          size="icon"
          onClick={() => void toggleSidebar()}
          aria-label="Toggle Explorer Sidebar"
          title="Toggle Explorer Sidebar (Cmd+B)"
        >
          <PanelLeft className="h-4 w-4" />
        </Button>

        <Button
          variant={layout.bottomPanelVisible ? "secondary" : "ghost"}
          size="icon"
          onClick={() => void toggleBottomPanel()}
          aria-label="Toggle Bottom Panel"
          title="Toggle Bottom Panel (Cmd+J)"
        >
          <PanelBottom className="h-4 w-4" />
        </Button>

        <Button
          variant={layout.rightPanelVisible ? "secondary" : "ghost"}
          size="icon"
          onClick={() => void toggleRightPanel()}
          aria-label="Toggle Inspector Panel"
          title="Toggle Inspector Panel (Cmd+Shift+I)"
        >
          <PanelRight className="h-4 w-4" />
        </Button>

        <div className="mx-1 h-4 w-px bg-border" />

        <Button
          variant="ghost"
          size="sm"
          onClick={cycleTheme}
          aria-label={`Theme: ${settings.theme}`}
          title={`Theme: ${settings.theme} (click to switch)`}
        >
          <ThemeIcon className="h-4 w-4" />
          <span className="hidden capitalize md:inline">{settings.theme}</span>
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => setSettingsOpen(true)}
          aria-label="Open Settings"
          title="Settings (Cmd+,)"
        >
          <Settings className="h-4 w-4" />
        </Button>
      </div>
    </header>
  );
}
