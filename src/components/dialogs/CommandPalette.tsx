import * as React from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { useStudioStore } from "@/stores/useStudioStore";

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    openNewConnectionDialog,
    openSqlTab,
    openDesignerTab,
    openErdTab,
    openBackupTab,
    openAdminTab,
    openCompareTab,
    toggleSidebar,
    toggleBottomPanel,
    toggleRightPanel,
    setSettingsOpen,
    setTheme,
  } = useStudioStore();
  const [filter, setFilter] = React.useState("");
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, commandPaletteOpen);

  React.useEffect(() => {
    if (commandPaletteOpen) {
      setFilter("");
    }
  }, [commandPaletteOpen]);

  if (!commandPaletteOpen) {
    return null;
  }

  const actions = [
    {
      id: "new-conn",
      label: "New Database Connection",
      shortcut: "⇧⌘C",
      run: () => openNewConnectionDialog(),
    },
    {
      id: "new-sql",
      label: "New SQL Editor Tab",
      shortcut: "⌘N",
      run: () => openSqlTab(),
    },
    {
      id: "search-tables",
      label: "Search Tables & Objects in Explorer",
      shortcut: "⌘F",
      run: () => window.dispatchEvent(new CustomEvent("uds:focus-explorer-search")),
    },
    {
      id: "open-designer",
      label: "Open Visual Table Designer",
      shortcut: "⇧⌘T",
      run: () => openDesignerTab(),
    },
    {
      id: "open-erd",
      label: "Open Schema ERD Diagram",
      shortcut: "⇧⌘E",
      run: () => openErdTab(),
    },
    {
      id: "open-backup",
      label: "Open PostgreSQL Backup & Restore",
      shortcut: "⇧⌘B",
      run: () => openBackupTab(),
    },
    {
      id: "open-monitor",
      label: "Open PostgreSQL Server Monitor",
      shortcut: "⇧⌘M",
      run: () => openAdminTab(),
    },
    {
      id: "open-compare",
      label: "Open Database Compare & Deployment Studio",
      shortcut: "⇧⌘D",
      run: () => openCompareTab(),
    },
    {
      id: "toggle-sidebar",
      label: "Toggle Database Explorer Sidebar",
      shortcut: "⌘B",
      run: () => void toggleSidebar(),
    },
    {
      id: "toggle-bottom",
      label: "Toggle Output / Results Panel",
      shortcut: "⌘J",
      run: () => void toggleBottomPanel(),
    },
    {
      id: "toggle-right",
      label: "Toggle Inspector Panel",
      shortcut: "⇧⌘I",
      run: () => void toggleRightPanel(),
    },
    {
      id: "theme-dark",
      label: "Theme: Switch to Dark",
      shortcut: "",
      run: () => void setTheme("dark"),
    },
    {
      id: "theme-light",
      label: "Theme: Switch to Light",
      shortcut: "",
      run: () => void setTheme("light"),
    },
    {
      id: "open-settings",
      label: "Open Studio Settings",
      shortcut: "⌘,",
      run: () => setSettingsOpen(true),
    },
  ].filter((a) => a.label.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-20 p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-lg overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Type a command..."
          className="h-10 w-full border-b bg-background px-3 text-xs focus:outline-none"
        />
        <ul className="max-h-64 overflow-y-auto p-1">
          {actions.length === 0 ? (
            <li className="px-3 py-4 text-center text-xs text-muted-foreground">
              No matching commands.
            </li>
          ) : (
            actions.map((action) => (
              <li key={action.id}>
                <button
                  type="button"
                  onClick={() => {
                    action.run();
                    setCommandPaletteOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded px-3 py-2 text-left text-xs hover:bg-accent"
                >
                  <span>{action.label}</span>
                  {action.shortcut && (
                    <kbd className="rounded border bg-panel px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {action.shortcut}
                    </kbd>
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
