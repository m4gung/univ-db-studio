import type {
  AdminSnapshot,
  AppInfo,
  AppSettings,
  BackupProcessResult,
  BackupRequest,
  BrowseTableParams,
  CommitChangesResult,
  CompareEndpoint,
  CompareProfile,
  ConnectionProfile,
  ConnectionRuntimeStatus,
  ConnectionTestResult,
  DataCompareRequest,
  DataComparisonResult,
  DataSyncMode,
  DatabaseInfo,
  DeploymentOperation,
  DeploymentPlan,
  DeploymentReport,
  EngineCapabilities,
  ExportOptions,
  ExportResult,
  ExtensionInfo,
  ImportPreview,
  ImportResult,
  MigrationHistoryRecord,
  PgToolInfo,
  PreDeploymentValidationResult,
  QueryColumn,
  QueryExecutionResult,
  QueryHistoryEntry,
  RelationInfo,
  RestoreRequest,
  RoutineInfo,
  SaveConnectionRequest,
  SavedDeploymentPlanRecord,
  SavedSqlScript,
  SchemaComparisonResult,
  SchemaDiffItem,
  SchemaErdGraph,
  SchemaInfo,
  SequenceInfo,
  SshTunnelStatus,
  TableBrowseResult,
  TableDataDiffResult,
  TableDesignSpec,
  TableDetails,
  TableRowChange,
  TypeInfo,
  WorkspaceLayoutState,
} from "@/types/studio";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  defaultPageSize: 200,
  queryTimeoutSecs: 30,
  confirmDestructiveQueries: true,
  saveQueryHistory: true,
  historyRetentionDays: 30,
  editorFontSize: 13,
};

const DEFAULT_WORKSPACE: WorkspaceLayoutState = {
  sidebarWidth: 268,
  sidebarVisible: true,
  bottomPanelHeight: 240,
  bottomPanelVisible: true,
  rightPanelVisible: false,
  windowWidth: 1360,
  windowHeight: 860,
  lastActiveConnectionId: null,
};

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export const studioApi = {
  async getAppInfo(): Promise<AppInfo> {
    if (isTauriRuntime()) {
      return invokeTauri<AppInfo>("get_app_info");
    }
    return {
      name: "Universal DB Studio",
      version: "0.1.0",
      platform: "macos",
      arch: "aarch64",
    };
  },

  async getSupportedDrivers(): Promise<EngineCapabilities[]> {
    if (isTauriRuntime()) {
      return invokeTauri<EngineCapabilities[]>("get_supported_drivers");
    }
    return [
      {
        engine: "postgresql",
        displayName: "PostgreSQL",
        defaultPort: 5432,
        queryModel: "sql",
        implemented: false,
        supportsDatabases: true,
        supportsSchemas: true,
        supportsTransactions: true,
        supportsExplain: true,
        supportsSsl: true,
        supportsSshTunnel: true,
        supportsNativeBackup: true,
      },
    ];
  },

  async loadSettings(): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return invokeTauri<AppSettings>("load_settings");
    }
    const raw = localStorage.getItem("univ-db-studio:settings");
    return raw ? (JSON.parse(raw) as AppSettings) : DEFAULT_SETTINGS;
  },

  async saveSettings(settings: AppSettings): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("save_settings", { settings });
    }
    localStorage.setItem("univ-db-studio:settings", JSON.stringify(settings));
  },

  async loadWorkspaceState(): Promise<WorkspaceLayoutState> {
    if (isTauriRuntime()) {
      return invokeTauri<WorkspaceLayoutState>("load_workspace_state");
    }
    const raw = localStorage.getItem("univ-db-studio:workspace");
    return raw ? (JSON.parse(raw) as WorkspaceLayoutState) : DEFAULT_WORKSPACE;
  },

  async saveWorkspaceState(workspace: WorkspaceLayoutState): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("save_workspace_state", { workspace });
    }
    localStorage.setItem("univ-db-studio:workspace", JSON.stringify(workspace));
  },

  async listConnections(): Promise<ConnectionProfile[]> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionProfile[]>("list_connections");
    }
    const raw = localStorage.getItem("univ-db-studio:connections");
    return raw ? (JSON.parse(raw) as ConnectionProfile[]) : [];
  },

  async saveConnection(request: SaveConnectionRequest): Promise<ConnectionProfile> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionProfile>("save_connection", { request });
    }
    const existing = await studioApi.listConnections();
    const saved: ConnectionProfile = {
      ...request.profile,
      id: request.profile.id || `conn-${Date.now()}`,
      hasSavedPassword: request.clearSavedPassword
        ? false
        : Boolean(request.password) || request.profile.hasSavedPassword,
    };
    const next = existing.some((c) => c.id === saved.id)
      ? existing.map((c) => (c.id === saved.id ? saved : c))
      : [...existing, saved];
    localStorage.setItem("univ-db-studio:connections", JSON.stringify(next));
    return saved;
  },

  async deleteConnection(connectionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("delete_connection", { connectionId });
    }
    const existing = await studioApi.listConnections();
    const next = existing.filter((c) => c.id !== connectionId);
    localStorage.setItem("univ-db-studio:connections", JSON.stringify(next));
  },

  async duplicateConnection(connectionId: string): Promise<ConnectionProfile> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionProfile>("duplicate_connection", { connectionId });
    }
    const existing = await studioApi.listConnections();
    const source = existing.find((c) => c.id === connectionId);
    if (!source) throw new Error("Connection not found");
    const copy: ConnectionProfile = {
      ...source,
      id: `conn-${Date.now()}`,
      name: `${source.name} (Copy)`,
      hasSavedPassword: false,
    };
    localStorage.setItem(
      "univ-db-studio:connections",
      JSON.stringify([...existing, copy]),
    );
    return copy;
  },

  async testConnection(
    profile: ConnectionProfile,
    password?: string,
    sshPassword?: string,
    sshPassphrase?: string,
  ): Promise<ConnectionTestResult> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionTestResult>("test_connection", {
        profile,
        password,
        sshPassword,
        sshPassphrase,
      });
    }
    throw new Error("Live PostgreSQL connection requires the Tauri desktop runtime.");
  },

  async connectDatabase(
    connectionId: string,
    passwordOverride?: string,
  ): Promise<ConnectionRuntimeStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionRuntimeStatus>("connect_database", {
        connectionId,
        passwordOverride,
      });
    }
    throw new Error("Live PostgreSQL connection requires the Tauri desktop runtime.");
  },

  async disconnectDatabase(connectionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("disconnect_database", { connectionId });
    }
  },

  async listConnectionStatuses(): Promise<ConnectionRuntimeStatus[]> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionRuntimeStatus[]>("list_connection_statuses");
    }
    return [];
  },

  async trustSshHostKey(host: string, port: number, opensshKey: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("trust_ssh_host_key", { host, port, opensshKey });
    }
  },

  async listSshTunnels(): Promise<SshTunnelStatus[]> {
    if (isTauriRuntime()) {
      return invokeTauri<SshTunnelStatus[]>("list_ssh_tunnels");
    }
    return [];
  },

  async listDatabases(connectionId: string): Promise<DatabaseInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<DatabaseInfo[]>("list_databases", { connectionId });
    }
    return [];
  },

  async listSchemas(connectionId: string): Promise<SchemaInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<SchemaInfo[]>("list_schemas", { connectionId });
    }
    return [];
  },

  async listRelations(connectionId: string, schema: string): Promise<RelationInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<RelationInfo[]>("list_relations", { connectionId, schema });
    }
    return [];
  },

  async getTableDetails(
    connectionId: string,
    schema: string,
    table: string,
  ): Promise<TableDetails> {
    if (isTauriRuntime()) {
      return invokeTauri<TableDetails>("get_table_details", {
        connectionId,
        schema,
        table,
      });
    }
    return { schema, table, columns: [], indexes: [], constraints: [] };
  },

  async listRoutines(connectionId: string, schema: string): Promise<RoutineInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<RoutineInfo[]>("list_routines", { connectionId, schema });
    }
    return [];
  },

  async listSequences(connectionId: string, schema: string): Promise<SequenceInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<SequenceInfo[]>("list_sequences", { connectionId, schema });
    }
    return [];
  },

  async listTypes(connectionId: string, schema: string): Promise<TypeInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<TypeInfo[]>("list_types", { connectionId, schema });
    }
    return [];
  },

  async listExtensions(connectionId: string): Promise<ExtensionInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<ExtensionInfo[]>("list_extensions", { connectionId });
    }
    return [];
  },

  async refreshMetadata(connectionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("refresh_metadata", { connectionId });
    }
  },

  async switchDatabase(
    connectionId: string,
    database: string,
  ): Promise<ConnectionRuntimeStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<ConnectionRuntimeStatus>("switch_database", {
        connectionId,
        database,
      });
    }
    throw new Error("Switching database requires the Tauri desktop runtime.");
  },

  async executeQuery(
    connectionId: string,
    queryId: string,
    sql: string,
    maxRows?: number,
  ): Promise<QueryExecutionResult> {
    if (isTauriRuntime()) {
      return invokeTauri<QueryExecutionResult>("execute_query", {
        connectionId,
        queryId,
        sql,
        maxRows,
      });
    }
    throw new Error("Live SQL execution requires the Tauri desktop runtime.");
  },

  async cancelQuery(connectionId: string, queryId: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return invokeTauri<boolean>("cancel_query", { connectionId, queryId });
    }
    return false;
  },

  async listQueryHistory(limit = 100): Promise<QueryHistoryEntry[]> {
    if (isTauriRuntime()) {
      return invokeTauri<QueryHistoryEntry[]>("list_query_history", { limit });
    }
    return [];
  },

  async clearQueryHistory(): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("clear_query_history");
    }
  },

  async browseTableData(
    connectionId: string,
    params: BrowseTableParams,
  ): Promise<TableBrowseResult> {
    if (isTauriRuntime()) {
      return invokeTauri<TableBrowseResult>("browse_table_data", {
        connectionId,
        params,
      });
    }
    throw new Error("Live table browsing requires the Tauri desktop runtime.");
  },

  async commitTableChanges(
    connectionId: string,
    schema: string,
    table: string,
    changes: TableRowChange[],
  ): Promise<CommitChangesResult> {
    if (isTauriRuntime()) {
      return invokeTauri<CommitChangesResult>("commit_table_changes", {
        connectionId,
        schema,
        table,
        changes,
      });
    }
    throw new Error("Live table editing requires the Tauri desktop runtime.");
  },

  async previewCreateTableDdl(spec: TableDesignSpec): Promise<string> {
    if (isTauriRuntime()) {
      return invokeTauri<string>("preview_create_table_ddl", { spec });
    }
    const cols = spec.columns
      .map(
        (c) =>
          `  "${c.name}" ${c.dataType}${c.lengthOrPrecision ? `(${c.lengthOrPrecision})` : ""}${c.nullable ? "" : " NOT NULL"}`,
      )
      .join(",\n");
    return `CREATE TABLE "${spec.schema}"."${spec.tableName}" (\n${cols}\n);`;
  },

  async executeSchemaDdl(connectionId: string, ddl: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("execute_schema_ddl", { connectionId, ddl });
    }
    throw new Error("Executing DDL requires the Tauri desktop runtime.");
  },

  async exportQueryResults(
    columns: QueryColumn[],
    rows: unknown[][],
    options: ExportOptions,
  ): Promise<ExportResult> {
    if (isTauriRuntime()) {
      return invokeTauri<ExportResult>("export_query_results", {
        columns,
        rows,
        options,
      });
    }
    throw new Error("File export requires the Tauri desktop runtime.");
  },

  async previewImportCsv(filePath: string, delimiter?: string): Promise<ImportPreview> {
    if (isTauriRuntime()) {
      return invokeTauri<ImportPreview>("preview_import_csv", {
        filePath,
        delimiter,
      });
    }
    throw new Error("CSV preview requires the Tauri desktop runtime.");
  },

  async importCsvIntoTable(
    connectionId: string,
    schema: string,
    table: string,
    filePath: string,
    columnMapping: Record<string, string>,
    delimiter?: string,
  ): Promise<ImportResult> {
    if (isTauriRuntime()) {
      return invokeTauri<ImportResult>("import_csv_into_table", {
        connectionId,
        schema,
        table,
        filePath,
        delimiter,
        columnMapping,
      });
    }
    throw new Error("CSV import requires the Tauri desktop runtime.");
  },

  async detectPgTools(): Promise<PgToolInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<PgToolInfo[]>("detect_pg_tools");
    }
    return [];
  },

  async runDatabaseBackup(
    connectionId: string,
    request: BackupRequest,
  ): Promise<BackupProcessResult> {
    if (isTauriRuntime()) {
      return invokeTauri<BackupProcessResult>("run_database_backup", {
        connectionId,
        request,
      });
    }
    throw new Error("Database backup requires the Tauri desktop runtime.");
  },

  async runDatabaseRestore(
    connectionId: string,
    request: RestoreRequest,
  ): Promise<BackupProcessResult> {
    if (isTauriRuntime()) {
      return invokeTauri<BackupProcessResult>("run_database_restore", {
        connectionId,
        request,
      });
    }
    throw new Error("Database restore requires the Tauri desktop runtime.");
  },

  async getAdminSnapshot(connectionId: string): Promise<AdminSnapshot> {
    if (isTauriRuntime()) {
      return invokeTauri<AdminSnapshot>("get_admin_snapshot", { connectionId });
    }
    throw new Error("Administration monitoring requires the Tauri desktop runtime.");
  },

  async adminCancelBackend(connectionId: string, pid: number): Promise<boolean> {
    if (isTauriRuntime()) {
      return invokeTauri<boolean>("admin_cancel_backend", { connectionId, pid });
    }
    return false;
  },

  async adminTerminateBackend(connectionId: string, pid: number): Promise<boolean> {
    if (isTauriRuntime()) {
      return invokeTauri<boolean>("admin_terminate_backend", { connectionId, pid });
    }
    return false;
  },

  async listSavedScripts(connectionId: string): Promise<SavedSqlScript[]> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedSqlScript[]>("list_saved_scripts", { connectionId });
    }
    const raw = localStorage.getItem("univ-db-studio:scripts");
    const all = raw ? (JSON.parse(raw) as SavedSqlScript[]) : [];
    return all.filter((s) => s.connectionId === connectionId);
  },

  async saveSqlScript(
    connectionId: string,
    title: string,
    sqlText: string,
    id?: string,
  ): Promise<SavedSqlScript> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedSqlScript>("save_sql_script", {
        id: id ?? null,
        connectionId,
        title,
        sqlText,
      });
    }
    const raw = localStorage.getItem("univ-db-studio:scripts");
    const all = raw ? (JSON.parse(raw) as SavedSqlScript[]) : [];
    const script: SavedSqlScript = {
      id: id ?? `script-${Date.now()}`,
      connectionId,
      title,
      sqlText,
      updatedAt: new Date().toISOString(),
    };
    const next = all.some((s) => s.id === script.id)
      ? all.map((s) => (s.id === script.id ? script : s))
      : [script, ...all];
    localStorage.setItem("univ-db-studio:scripts", JSON.stringify(next));
    return script;
  },

  async renameSqlScript(id: string, title: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("rename_sql_script", { id, title });
    }
    const raw = localStorage.getItem("univ-db-studio:scripts");
    const all = raw ? (JSON.parse(raw) as SavedSqlScript[]) : [];
    localStorage.setItem(
      "univ-db-studio:scripts",
      JSON.stringify(all.map((s) => (s.id === id ? { ...s, title } : s))),
    );
  },

  async deleteSqlScript(id: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("delete_sql_script", { id });
    }
    const raw = localStorage.getItem("univ-db-studio:scripts");
    const all = raw ? (JSON.parse(raw) as SavedSqlScript[]) : [];
    localStorage.setItem(
      "univ-db-studio:scripts",
      JSON.stringify(all.filter((s) => s.id !== id)),
    );
  },

  async compareSchemas(
    sourceConnectionId: string,
    sourceSchema: string,
    targetConnectionId: string,
    targetSchema: string,
  ): Promise<[CompareEndpoint, CompareEndpoint, SchemaComparisonResult]> {
    if (isTauriRuntime()) {
      return invokeTauri<[CompareEndpoint, CompareEndpoint, SchemaComparisonResult]>(
        "compare_schemas_cmd",
        {
          sourceConnectionId,
          sourceSchema,
          targetConnectionId,
          targetSchema,
        },
      );
    }
    throw new Error("Database Compare requires desktop Tauri runtime.");
  },

  async compareData(request: DataCompareRequest): Promise<DataComparisonResult> {
    if (isTauriRuntime()) {
      return invokeTauri<DataComparisonResult>("compare_data_cmd", { request });
    }
    throw new Error("Data Compare requires desktop Tauri runtime.");
  },

  async cancelDataCompare(jobId: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return invokeTauri<boolean>("cancel_data_compare_cmd", { jobId });
    }
    return false;
  },

  async generateDataSyncSql(
    targetSchema: string,
    tableResult: TableDataDiffResult,
    mode: DataSyncMode,
    selectedDiffIds: string[],
    allowDelete: boolean,
  ): Promise<string[]> {
    if (isTauriRuntime()) {
      return invokeTauri<string[]>("generate_data_sync_sql_cmd", {
        targetSchema,
        tableResult,
        mode,
        selectedDiffIds,
        allowDelete,
      });
    }
    return [];
  },

  async buildDeploymentPlan(params: {
    name: string;
    stage: string;
    promotedFromPlanId: string | null;
    sourceConnectionId: string;
    sourceSchema: string;
    targetConnectionId: string;
    targetSchema: string;
    migrationTrackingSchema: string;
    targetFingerprintAtPlan: string;
    selectedSchemaItems: SchemaDiffItem[];
    dataOperations: DeploymentOperation[];
  }): Promise<DeploymentPlan> {
    if (isTauriRuntime()) {
      return invokeTauri<DeploymentPlan>("build_deployment_plan_cmd", params);
    }
    throw new Error("Deployment Plan requires desktop Tauri runtime.");
  },

  async validateDeploymentPlan(plan: DeploymentPlan): Promise<PreDeploymentValidationResult> {
    if (isTauriRuntime()) {
      return invokeTauri<PreDeploymentValidationResult>("validate_deployment_plan_cmd", { plan });
    }
    throw new Error("Validation requires desktop Tauri runtime.");
  },

  async executeDeploymentPlan(params: {
    plan: DeploymentPlan;
    confirmedTargetDatabase: string;
    backupReference: string | null;
    confirmDestructive: boolean;
  }): Promise<DeploymentReport> {
    if (isTauriRuntime()) {
      return invokeTauri<DeploymentReport>("execute_deployment_plan_cmd", { request: params });
    }
    throw new Error("Deployment execution requires desktop Tauri runtime.");
  },

  async listMigrationHistory(
    connectionId: string,
    trackingSchema: string,
  ): Promise<MigrationHistoryRecord[]> {
    if (isTauriRuntime()) {
      return invokeTauri<MigrationHistoryRecord[]>("list_migration_history_cmd", {
        connectionId,
        trackingSchema,
      });
    }
    return [];
  },

  async listCompareProfiles(): Promise<CompareProfile[]> {
    if (isTauriRuntime()) {
      return invokeTauri<CompareProfile[]>("list_compare_profiles_cmd");
    }
    return [];
  },

  async saveCompareProfile(profile: CompareProfile): Promise<CompareProfile> {
    if (isTauriRuntime()) {
      return invokeTauri<CompareProfile>("save_compare_profile_cmd", { profile });
    }
    return profile;
  },

  async deleteCompareProfile(id: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("delete_compare_profile_cmd", { id });
    }
  },

  async listDeploymentPlans(): Promise<SavedDeploymentPlanRecord[]> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedDeploymentPlanRecord[]>("list_deployment_plans_cmd");
    }
    return [];
  },

  async saveDeploymentPlan(record: SavedDeploymentPlanRecord): Promise<SavedDeploymentPlanRecord> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedDeploymentPlanRecord>("save_deployment_plan_cmd", { record });
    }
    return record;
  },

  async deleteDeploymentPlan(id: string): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("delete_deployment_plan_cmd", { id });
    }
  },

  async exportDeploymentReport(
    outputPath: string,
    format: "html" | "json" | "sql",
    report: DeploymentReport,
  ): Promise<void> {
    if (isTauriRuntime()) {
      return invokeTauri<void>("export_deployment_report_cmd", {
        outputPath,
        format,
        report,
      });
    }
  },

  async exportDeploymentPackage(
    outputDir: string,
    plan: DeploymentPlan,
    validation: PreDeploymentValidationResult | null,
  ): Promise<string[]> {
    if (isTauriRuntime()) {
      return invokeTauri<string[]>("export_deployment_package_cmd", {
        outputDir,
        plan,
        validation,
      });
    }
    return [];
  },

  async getSchemaErd(connectionId: string, schema: string): Promise<SchemaErdGraph> {
    if (isTauriRuntime()) {
      return invokeTauri<SchemaErdGraph>("get_schema_erd", { connectionId, schema });
    }
    return { schema, tables: [], edges: [] };
  },
};
