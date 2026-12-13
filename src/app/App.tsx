import * as React from "react";
import { TopToolbar } from "@/components/layout/TopToolbar";
import { Sidebar } from "@/components/layout/Sidebar";
import { WorkspaceArea } from "@/components/layout/WorkspaceArea";
import { BottomPanel } from "@/components/layout/BottomPanel";
import { InspectorPanel } from "@/components/layout/InspectorPanel";
import { StatusBar } from "@/components/layout/StatusBar";
import { SettingsDialog } from "@/components/dialogs/SettingsDialog";
import { CommandPalette } from "@/components/dialogs/CommandPalette";
import { ConnectionDialog } from "@/components/connection/ConnectionDialog";
import { useStudioStore } from "@/stores/useStudioStore";

export function App() {
  const {
    initialize,
    settings,
    layout,
    updateLayout,
    openNewConnectionDialog,
    openSqlTab,
    openDesignerTab,
    openBackupTab,
    openAdminTab,
    openCompareTab,
    openErdTab,
    toggleSidebar,
    toggleBottomPanel,
    toggleRightPanel,
    setSettingsOpen,
    setCommandPaletteOpen,
  } = useStudioStore();

  React.useEffect(() => {
    void initialize();
  }, [initialize]);

  // Apply light/dark class based on theme preference and OS media query
  React.useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const applyTheme = () => {
      const isDark =
        settings.theme === "dark" || (settings.theme === "system" && media.matches);
      root.classList.toggle("dark", isDark);
    };

    applyTheme();
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [settings.theme]);

  // Global keyboard shortcuts
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) {
        if (e.key === "Escape") {
          setCommandPaletteOpen(false);
          setSettingsOpen(false);
        }
        return;
      }

      const key = e.key.toLowerCase();
      if (e.shiftKey) {
        if (key === "c") {
          e.preventDefault();
          openNewConnectionDialog();
          return;
        }
        if (key === "t") {
          e.preventDefault();
          openDesignerTab();
          return;
        }
        if (key === "b") {
          e.preventDefault();
          openBackupTab();
          return;
        }
        if (key === "m") {
          e.preventDefault();
          openAdminTab();
          return;
        }
        if (key === "d") {
          e.preventDefault();
          openCompareTab();
          return;
        }
        if (key === "e") {
          e.preventDefault();
          openErdTab();
          return;
        }
        if (key === "i") {
          e.preventDefault();
          void toggleRightPanel();
          return;
        }
      }

      if (key === "f") {
        e.preventDefault();
        if (!layout.sidebarVisible) {
          void toggleSidebar();
        }
        window.dispatchEvent(new CustomEvent("uds:focus-explorer-search"));
      } else if (key === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      } else if (key === "b") {
        e.preventDefault();
        void toggleSidebar();
      } else if (key === "j") {
        e.preventDefault();
        void toggleBottomPanel();
      } else if (key === "n") {
        e.preventDefault();
        openSqlTab();
      } else if (key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    layout.sidebarVisible,
    openAdminTab,
    openBackupTab,
    openCompareTab,
    openDesignerTab,
    openErdTab,
    openNewConnectionDialog,
    openSqlTab,
    setCommandPaletteOpen,
    setSettingsOpen,
    toggleBottomPanel,
    toggleRightPanel,
    toggleSidebar,
  ]);

  // Draggable sidebar splitter
  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = layout.sidebarWidth;

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.min(480, Math.max(180, startWidth + moveEvent.clientX - startX));
      void updateLayout({ sidebarWidth: next });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Draggable bottom panel splitter
  const startBottomResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = layout.bottomPanelHeight;

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.min(
        480,
        Math.max(120, startHeight - (moveEvent.clientY - startY)),
      );
      void updateLayout({ bottomPanelHeight: next });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <TopToolbar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        {layout.sidebarVisible && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            onMouseDown={startSidebarResize}
            className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40"
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <WorkspaceArea />
          {layout.bottomPanelVisible && (
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize bottom panel"
              onMouseDown={startBottomResize}
              className="h-1 shrink-0 cursor-row-resize bg-transparent transition-colors hover:bg-primary/40"
            />
          )}
          <BottomPanel />
        </div>

        <InspectorPanel />
      </div>

      <StatusBar />
      <ConnectionDialog />
      <SettingsDialog />
      <CommandPalette />
    </div>
  );
}
