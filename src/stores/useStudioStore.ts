import { create } from "zustand";
import { studioApi } from "@/services/tauri";
import type {
  AppInfo,
  AppSettings,
  BottomPanelTab,
  ConnectionProfile,
  ConnectionRuntimeStatus,
  ConnectionTestResult,
  EngineCapabilities,
  LogEntry,
  QueryExecutionResult,
  QueryHistoryEntry,
  RelationKind,
  SaveConnectionRequest,
  SavedSqlScript,
  SelectedExplorerObject,
  ThemeMode,
  WorkspaceLayoutState,
  WorkspaceTab,
} from "@/types/studio";

interface StudioState {
  initialized: boolean;
  appInfo: AppInfo | null;
  drivers: EngineCapabilities[];
  settings: AppSettings;
  layout: WorkspaceLayoutState;
  connections: ConnectionProfile[];
  connectionStatuses: Record<string, ConnectionRuntimeStatus>;
  activeConnectionId: string | null;
  connectionDialogOpen: boolean;
  editingConnection: ConnectionProfile | null;
  tabs: WorkspaceTab[];
  activeTabId: string;
  bottomTab: BottomPanelTab;
  logs: LogEntry[];
  settingsOpen: boolean;
  commandPaletteOpen: boolean;
  searchQuery: string;
  selectedObject: SelectedExplorerObject | null;
  executingQueryId: string | null;
  executingConnectionId: string | null;
  lastQueryResult: QueryExecutionResult | null;
  lastQueryMessage: string | null;
  lastQueryError: string | null;
  queryHistory: QueryHistoryEntry[];
  savedScriptsByConn: Record<string, SavedSqlScript[]>;

  initialize: () => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  updateSettings: (next: AppSettings) => Promise<void>;
  updateLayout: (partial: Partial<WorkspaceLayoutState>) => Promise<void>;
  toggleSidebar: () => Promise<void>;
  toggleBottomPanel: () => Promise<void>;
  toggleRightPanel: () => Promise<void>;
  setBottomTab: (tab: BottomPanelTab) => void;
  setSettingsOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;
  openNewConnectionDialog: () => void;
  openEditConnectionDialog: (profile: ConnectionProfile) => void;
  closeConnectionDialog: () => void;
  saveConnection: (request: SaveConnectionRequest) => Promise<ConnectionProfile>;
  deleteConnection: (connectionId: string) => Promise<void>;
  duplicateConnection: (connectionId: string) => Promise<void>;
  testConnection: (
    profile: ConnectionProfile,
    password?: string,
    sshPassword?: string,
    sshPassphrase?: string,
  ) => Promise<ConnectionTestResult>;
  trustSshHostKey: (host: string, port: number, opensshKey: string) => Promise<void>;
  connectDatabase: (connectionId: string, passwordOverride?: string) => Promise<void>;
  disconnectDatabase: (connectionId: string) => Promise<void>;
  switchDatabase: (connectionId: string, database: string) => Promise<void>;
  setActiveConnectionId: (connectionId: string | null) => Promise<void>;
  openSqlTab: (
    title?: string,
    initialSql?: string,
    savedScriptId?: string,
    connectionId?: string,
  ) => void;
  openTableTab: (connectionId: string, schema: string, tableName: string) => void;
  openSchemaTab: (
    connectionId: string,
    schema: string,
    filterKind?: RelationKind | "all",
  ) => void;
  openDesignerTab: (schema?: string) => void;
  openBackupTab: () => void;
  openAdminTab: () => void;
  openCompareTab: () => void;
  openErdTab: (connectionId?: string, schema?: string) => void;
  selectTab: (id: string) => void;
  closeTab: (id: string) => void;
  closeOtherTabs: (id: string) => void;
  closeTabsToRight: (id: string) => void;
  closeAllTabs: () => void;
  renameTab: (id: string, newTitle: string) => Promise<void>;
  duplicateTab: (id: string) => void;
  updateTabContent: (id: string, content: string) => void;
  loadSavedScripts: (connectionId: string) => Promise<void>;
  saveSqlTab: (tabId: string, customTitle?: string) => Promise<void>;
  renameSavedScript: (
    connectionId: string,
    scriptId: string,
    title: string,
  ) => Promise<void>;
  deleteSavedScript: (connectionId: string, scriptId: string) => Promise<void>;
  addLog: (level: LogEntry["level"], message: string) => void;
  selectExplorerObject: (
    connectionId: string,
    schema: string,
    name: string,
    kind: RelationKind,
  ) => Promise<void>;
  runSqlQuery: (sql: string, connectionId?: string) => Promise<void>;
  cancelActiveQuery: () => Promise<void>;
  loadQueryHistory: () => Promise<void>;
  clearQueryHistory: () => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  defaultPageSize: 200,
  queryTimeoutSecs: 30,
  confirmDestructiveQueries: true,
  saveQueryHistory: true,
  historyRetentionDays: 30,
  editorFontSize: 13,
};

const DEFAULT_LAYOUT: WorkspaceLayoutState = {
  sidebarWidth: 268,
  sidebarVisible: true,
  bottomPanelHeight: 240,
  bottomPanelVisible: true,
  rightPanelVisible: false,
  windowWidth: 1360,
  windowHeight: 860,
  lastActiveConnectionId: null,
};

const WELCOME_TAB: WorkspaceTab = {
  id: "welcome",
  title: "Workspace",
  kind: "welcome",
  content: "",
  connectionId: null,
  dirty: false,
};

let sqlCounter = 1;

export const useStudioStore = create<StudioState>((set, get) => ({
  initialized: false,
  appInfo: null,
  drivers: [],
  settings: DEFAULT_SETTINGS,
  layout: DEFAULT_LAYOUT,
  connections: [],
  connectionStatuses: {},
  activeConnectionId: null,
  connectionDialogOpen: false,
  editingConnection: null,
  tabs: [WELCOME_TAB],
  activeTabId: WELCOME_TAB.id,
  bottomTab: "results",
  logs: [],
  settingsOpen: false,
  commandPaletteOpen: false,
  searchQuery: "",
  selectedObject: null,
  executingQueryId: null,
  executingConnectionId: null,
  lastQueryResult: null,
  lastQueryMessage: null,
  lastQueryError: null,
  queryHistory: [],
  savedScriptsByConn: {},

  initialize: async () => {
    try {
      const [appInfo, drivers, settings, layout, connections, statuses, queryHistory] =
        await Promise.all([
          studioApi.getAppInfo(),
          studioApi.getSupportedDrivers(),
          studioApi.loadSettings(),
          studioApi.loadWorkspaceState(),
          studioApi.listConnections(),
          studioApi.listConnectionStatuses(),
          studioApi.listQueryHistory(100),
        ]);
      const statusMap: Record<string, ConnectionRuntimeStatus> = {};
      for (const st of statuses) {
        statusMap[st.connectionId] = st;
      }
      const activeId =
        layout.lastActiveConnectionId &&
        connections.some((c) => c.id === layout.lastActiveConnectionId)
          ? layout.lastActiveConnectionId
          : null;

      set({
        initialized: true,
        appInfo,
        drivers,
        settings,
        layout,
        connections,
        connectionStatuses: statusMap,
        activeConnectionId: activeId,
        queryHistory,
      });
      get().addLog("info", `Initialized ${appInfo.name} v${appInfo.version}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      set({ initialized: true });
      get().addLog("error", `Failed to load initial state: ${message}`);
    }
  },

  setTheme: async (theme) => {
    const next = { ...get().settings, theme };
    set({ settings: next });
    await studioApi.saveSettings(next);
  },

  updateSettings: async (next) => {
    set({ settings: next });
    await studioApi.saveSettings(next);
    get().addLog("info", "Application settings saved");
  },

  updateLayout: async (partial) => {
    const next = { ...get().layout, ...partial };
    set({ layout: next });
    await studioApi.saveWorkspaceState(next);
  },

  toggleSidebar: async () => {
    const current = get().layout.sidebarVisible;
    await get().updateLayout({ sidebarVisible: !current });
  },

  toggleBottomPanel: async () => {
    const current = get().layout.bottomPanelVisible;
    await get().updateLayout({ bottomPanelVisible: !current });
  },

  toggleRightPanel: async () => {
    const current = get().layout.rightPanelVisible;
    await get().updateLayout({ rightPanelVisible: !current });
  },

  setBottomTab: (bottomTab) => set({ bottomTab }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),

  openNewConnectionDialog: () =>
    set({ connectionDialogOpen: true, editingConnection: null }),
  openEditConnectionDialog: (profile) =>
    set({ connectionDialogOpen: true, editingConnection: profile }),
  closeConnectionDialog: () =>
    set({ connectionDialogOpen: false, editingConnection: null }),

  saveConnection: async (request) => {
    const saved = await studioApi.saveConnection(request);
    const connections = await studioApi.listConnections();
    set({ connections });
    get().addLog("info", `Saved connection profile "${saved.name}"`);
    return saved;
  },

  deleteConnection: async (connectionId) => {
    await studioApi.deleteConnection(connectionId);
    const connections = await studioApi.listConnections();
    const nextStatuses = { ...get().connectionStatuses };
    delete nextStatuses[connectionId];
    const nextActive =
      get().activeConnectionId === connectionId ? null : get().activeConnectionId;
    set({
      connections,
      connectionStatuses: nextStatuses,
      activeConnectionId: nextActive,
    });
    get().addLog("info", "Deleted connection profile");
  },

  duplicateConnection: async (connectionId) => {
    const copy = await studioApi.duplicateConnection(connectionId);
    const connections = await studioApi.listConnections();
    set({ connections });
    get().addLog("info", `Duplicated connection "${copy.name}"`);
  },

  testConnection: async (profile, password, sshPassword, sshPassphrase) => {
    return studioApi.testConnection(profile, password, sshPassword, sshPassphrase);
  },

  trustSshHostKey: async (host, port, opensshKey) => {
    await studioApi.trustSshHostKey(host, port, opensshKey);
    get().addLog("info", `Trusted SSH host key for ${host}:${port}`);
  },

  connectDatabase: async (connectionId, passwordOverride) => {
    const profile = get().connections.find((c) => c.id === connectionId);
    set((state) => ({
      connectionStatuses: {
        ...state.connectionStatuses,
        [connectionId]: {
          connectionId,
          state: "connecting",
          serverVersion: null,
          activeDatabase: profile?.database ?? "",
          readOnly: profile?.readOnly ?? false,
          errorMessage: null,
        },
      },
    }));

    try {
      const status = await studioApi.connectDatabase(connectionId, passwordOverride);
      set((state) => ({
        connectionStatuses: {
          ...state.connectionStatuses,
          [connectionId]: status,
        },
        activeConnectionId: connectionId,
      }));
      await get().updateLayout({ lastActiveConnectionId: connectionId });
      get().addLog(
        "info",
        `Connected to "${profile?.name ?? connectionId}" (${status.activeDatabase})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      set((state) => ({
        connectionStatuses: {
          ...state.connectionStatuses,
          [connectionId]: {
            connectionId,
            state: "error",
            serverVersion: null,
            activeDatabase: profile?.database ?? "",
            readOnly: profile?.readOnly ?? false,
            errorMessage: message,
          },
        },
      }));
      get().addLog("error", `Connection failed: ${message}`);
      throw error;
    }
  },

  disconnectDatabase: async (connectionId) => {
    await studioApi.disconnectDatabase(connectionId);
    const profile = get().connections.find((c) => c.id === connectionId);
    set((state) => ({
      connectionStatuses: {
        ...state.connectionStatuses,
        [connectionId]: {
          connectionId,
          state: "disconnected",
          serverVersion: null,
          activeDatabase: profile?.database ?? "",
          readOnly: profile?.readOnly ?? false,
          errorMessage: null,
        },
      },
    }));
    get().addLog("info", `Disconnected "${profile?.name ?? connectionId}"`);
  },

  switchDatabase: async (connectionId, database) => {
    const status = await studioApi.switchDatabase(connectionId, database);
    set((state) => ({
      connectionStatuses: {
        ...state.connectionStatuses,
        [connectionId]: status,
      },
      activeConnectionId: connectionId,
    }));
    get().addLog("info", `Switched active database to "${database}"`);
  },

  setActiveConnectionId: async (connectionId) => {
    set({ activeConnectionId: connectionId });
    await get().updateLayout({ lastActiveConnectionId: connectionId });
  },

  openSqlTab: (
    title,
    initialSql = "-- Write SQL query here\nSELECT version();\n",
    savedScriptId,
    explicitConnId,
  ) => {
    if (savedScriptId) {
      const existing = get().tabs.find((t) => t.savedScriptId === savedScriptId);
      if (existing) {
        set({ activeTabId: existing.id });
        return;
      }
    }
    const id = `sql-${Date.now()}-${sqlCounter}`;
    const tabTitle = title ?? `Query ${sqlCounter}`;
    sqlCounter += 1;
    const newTab: WorkspaceTab = {
      id,
      title: tabTitle,
      kind: "sql",
      content: initialSql,
      connectionId: explicitConnId ?? get().activeConnectionId,
      savedScriptId,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openTableTab: (connectionId, schema, tableName) => {
    const existing = get().tabs.find(
      (t) =>
        t.kind === "table" &&
        t.connectionId === connectionId &&
        t.schema === schema &&
        t.tableName === tableName,
    );
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const id = `table-${connectionId}-${schema}-${tableName}`;
    const newTab: WorkspaceTab = {
      id,
      title: `${schema}.${tableName}`,
      kind: "table",
      content: "",
      connectionId,
      schema,
      tableName,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openSchemaTab: (connectionId, schema, filterKind = "all") => {
    const id = `object-${connectionId}-${schema}-${filterKind}`;
    const existing = get().tabs.find((t) => t.id === id);
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const newTab: WorkspaceTab = {
      id,
      title: filterKind === "all" ? schema : `${schema} (${filterKind})`,
      kind: "object",
      content: filterKind,
      connectionId,
      schema,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openDesignerTab: (schema = "public") => {
    const id = `designer-${Date.now()}`;
    const newTab: WorkspaceTab = {
      id,
      title: "Table Designer",
      kind: "designer",
      content: "",
      connectionId: get().activeConnectionId,
      schema,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openBackupTab: () => {
    const existing = get().tabs.find((t) => t.kind === "backup");
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const id = "backup-restore";
    const newTab: WorkspaceTab = {
      id,
      title: "Backup & Restore",
      kind: "backup",
      content: "",
      connectionId: get().activeConnectionId,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openAdminTab: () => {
    const existing = get().tabs.find((t) => t.kind === "admin");
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const id = "server-admin";
    const newTab: WorkspaceTab = {
      id,
      title: "Server Monitor",
      kind: "admin",
      content: "",
      connectionId: get().activeConnectionId,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openCompareTab: () => {
    const existing = get().tabs.find((t) => t.kind === "compare");
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const id = "compare-deploy";
    const newTab: WorkspaceTab = {
      id,
      title: "Compare & Deploy",
      kind: "compare",
      content: "",
      connectionId: get().activeConnectionId,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  openErdTab: (connectionId, schema) => {
    const targetConnId = connectionId ?? get().activeConnectionId;
    const targetSchema = schema ?? "public";
    const id = `erd-${targetConnId ?? "none"}-${targetSchema}`;
    const existing = get().tabs.find((t) => t.id === id);
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const newTab: WorkspaceTab = {
      id,
      title: `ERD: ${targetSchema}`,
      kind: "erd",
      content: "",
      connectionId: targetConnId,
      schema: targetSchema,
      dirty: false,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }));
  },

  selectTab: (id) => set({ activeTabId: id }),

  closeTab: (id) => {
    set((state) => {
      const remaining = state.tabs.filter((t) => t.id !== id);
      if (remaining.length === 0) {
        return { tabs: [WELCOME_TAB], activeTabId: WELCOME_TAB.id };
      }
      const activeStillExists = remaining.some((t) => t.id === state.activeTabId);
      return {
        tabs: remaining,
        activeTabId: activeStillExists
          ? state.activeTabId
          : remaining[remaining.length - 1].id,
      };
    });
  },

  closeOtherTabs: (id) => {
    set((state) => {
      const kept = state.tabs.filter((t) => t.id === id);
      if (kept.length === 0) return { tabs: [WELCOME_TAB], activeTabId: WELCOME_TAB.id };
      return { tabs: kept, activeTabId: kept[0].id };
    });
  },

  closeTabsToRight: (id) => {
    set((state) => {
      const idx = state.tabs.findIndex((t) => t.id === id);
      if (idx === -1) return state;
      const kept = state.tabs.slice(0, idx + 1);
      const activeStillExists = kept.some((t) => t.id === state.activeTabId);
      return {
        tabs: kept,
        activeTabId: activeStillExists ? state.activeTabId : kept[kept.length - 1].id,
      };
    });
  },

  closeAllTabs: () => {
    set({ tabs: [WELCOME_TAB], activeTabId: WELCOME_TAB.id });
  },

  renameTab: async (id, newTitle) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const target = get().tabs.find((t) => t.id === id);
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === id ? { ...t, title: trimmed } : t)),
    }));
    if (target?.savedScriptId && target.connectionId) {
      await get().renameSavedScript(target.connectionId, target.savedScriptId, trimmed);
    }
  },

  duplicateTab: (id) => {
    const target = get().tabs.find((t) => t.id === id);
    if (!target || target.kind !== "sql") return;
    get().openSqlTab(
      `${target.title} (Copy)`,
      target.content,
      undefined,
      target.connectionId ?? undefined,
    );
  },

  loadSavedScripts: async (connectionId) => {
    try {
      const list = await studioApi.listSavedScripts(connectionId);
      set((state) => ({
        savedScriptsByConn: { ...state.savedScriptsByConn, [connectionId]: list },
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      get().addLog("error", `Failed to load saved scripts: ${message}`);
    }
  },

  saveSqlTab: async (tabId, customTitle) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    const connId = tab?.connectionId ?? get().activeConnectionId;
    if (!tab || !connId) {
      get().addLog("warn", "Select a connection before saving an SQL script.");
      return;
    }
    const title = (customTitle ?? tab.title).trim() || "Untitled Script";
    const saved = await studioApi.saveSqlScript(
      connId,
      title,
      tab.content,
      tab.savedScriptId,
    );
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              title: saved.title,
              connectionId: connId,
              savedScriptId: saved.id,
              dirty: false,
            }
          : t,
      ),
    }));
    await get().loadSavedScripts(connId);
    get().addLog("info", `Saved SQL script "${saved.title}"`);
  },

  renameSavedScript: async (connectionId, scriptId, title) => {
    await studioApi.renameSqlScript(scriptId, title);
    set((state) => ({
      tabs: state.tabs.map((t) => (t.savedScriptId === scriptId ? { ...t, title } : t)),
    }));
    await get().loadSavedScripts(connectionId);
    get().addLog("info", `Renamed script to "${title}"`);
  },

  deleteSavedScript: async (connectionId, scriptId) => {
    await studioApi.deleteSqlScript(scriptId);
    await get().loadSavedScripts(connectionId);
    get().addLog("info", "Deleted saved SQL script");
  },

  updateTabContent: (id, content) => {
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === id ? { ...tab, content, dirty: true } : tab,
      ),
    }));
  },

  addLog: (level, message) => {
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
      level,
      message,
    };
    set((state) => ({
      logs: [...state.logs.slice(-199), entry],
    }));
  },

  selectExplorerObject: async (connectionId, schema, name, kind) => {
    set({
      selectedObject: { connectionId, schema, name, kind, details: null },
    });
    if (!get().layout.rightPanelVisible) {
      await get().updateLayout({ rightPanelVisible: true });
    }
    try {
      const details = await studioApi.getTableDetails(connectionId, schema, name);
      set({
        selectedObject: { connectionId, schema, name, kind, details },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      get().addLog("error", `Failed to inspect ${schema}.${name}: ${message}`);
    }
  },

  runSqlQuery: async (sql, explicitConnId) => {
    const connId = explicitConnId ?? get().activeConnectionId;
    if (!connId) {
      set({
        lastQueryError: "No active connection selected. Connect to a database first.",
        bottomTab: "messages",
      });
      return;
    }

    const queryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set({
      executingQueryId: queryId,
      executingConnectionId: connId,
      lastQueryError: null,
      lastQueryMessage: null,
    });
    if (!get().layout.bottomPanelVisible) {
      await get().updateLayout({ bottomPanelVisible: true });
    }

    try {
      const result = await studioApi.executeQuery(
        connId,
        queryId,
        sql,
        get().settings.defaultPageSize * 10,
      );
      const history = await studioApi.listQueryHistory(100);
      set({
        executingQueryId: null,
        executingConnectionId: null,
        lastQueryResult: result,
        lastQueryMessage: result.message,
        lastQueryError: null,
        queryHistory: history,
        bottomTab: result.columns.length > 0 ? "results" : "messages",
      });
      get().addLog("info", result.message);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const history = await studioApi
        .listQueryHistory(100)
        .catch(() => get().queryHistory);
      set({
        executingQueryId: null,
        executingConnectionId: null,
        lastQueryError: message,
        queryHistory: history,
        bottomTab: "messages",
      });
      get().addLog("error", `Query error: ${message}`);
    }
  },

  cancelActiveQuery: async () => {
    const { executingQueryId, executingConnectionId } = get();
    if (!executingQueryId || !executingConnectionId) return;
    try {
      await studioApi.cancelQuery(executingConnectionId, executingQueryId);
      get().addLog("warn", "Cancellation signal sent to PostgreSQL");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      get().addLog("error", `Cancel failed: ${message}`);
    }
  },

  loadQueryHistory: async () => {
    const queryHistory = await studioApi.listQueryHistory(100);
    set({ queryHistory });
  },

  clearQueryHistory: async () => {
    await studioApi.clearQueryHistory();
    set({ queryHistory: [] });
    get().addLog("info", "Cleared local query history");
  },
}));
