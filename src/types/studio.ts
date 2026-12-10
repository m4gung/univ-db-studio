export type ThemeMode = "light" | "dark" | "system";

export type EngineType =
  | "postgresql"
  | "mysql"
  | "mariadb"
  | "sqlite"
  | "sql_server"
  | "oracle"
  | "cockroachdb"
  | "tidb"
  | "mongodb"
  | "redis"
  | "elasticsearch";

export type QueryModel = "sql" | "document" | "key_value" | "search";

export interface EngineCapabilities {
  engine: EngineType;
  displayName: string;
  defaultPort: number;
  queryModel: QueryModel;
  implemented: boolean;
  supportsDatabases: boolean;
  supportsSchemas: boolean;
  supportsTransactions: boolean;
  supportsExplain: boolean;
  supportsSsl: boolean;
  supportsSshTunnel: boolean;
  supportsNativeBackup: boolean;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
}

export interface AppSettings {
  theme: ThemeMode;
  defaultPageSize: number;
  queryTimeoutSecs: number;
  confirmDestructiveQueries: boolean;
  saveQueryHistory: boolean;
  historyRetentionDays: number;
  editorFontSize: number;
}

export interface WorkspaceLayoutState {
  sidebarWidth: number;
  sidebarVisible: boolean;
  bottomPanelHeight: number;
  bottomPanelVisible: boolean;
  rightPanelVisible: boolean;
  windowWidth: number;
  windowHeight: number;
  lastActiveConnectionId: string | null;
}

export type WorkspaceTabKind =
  "welcome" | "sql" | "table" | "designer" | "backup" | "admin" | "object";

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: WorkspaceTabKind;
  content: string;
  connectionId: string | null;
  schema?: string;
  tableName?: string;
  savedScriptId?: string;
  dirty: boolean;
}

export type BottomPanelTab = "results" | "messages" | "history" | "logs";

export interface LogEntry {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  message: string;
}

export type SslMode = "disable" | "prefer" | "require" | "verify_ca" | "verify_full";

export type SshAuthMethod = "password" | "private_key" | "agent";

export interface SshTunnelConfig {
  enabled: boolean;
  sshHost: string;
  sshPort: number;
  sshUsername: string;
  authMethod: SshAuthMethod;
  privateKeyPath: string | null;
  localPort: number | null;
  keepaliveIntervalSecs: number;
  connectTimeoutSecs: number;
  hasSavedPassword: boolean;
  hasSavedPassphrase: boolean;
}

export interface SshTunnelStatus {
  connectionId: string;
  state: ConnectionState;
  localPort: number | null;
  sshTarget: string;
  remoteTarget: string;
  activeChannels: number;
  errorMessage: string | null;
}

export interface HostKeyPromptInfo {
  hostEntry: string;
  algorithm: string;
  fingerprint: string;
  opensshKey: string;
}

export interface ConnectionProfile {
  id: string;
  name: string;
  engine: EngineType;
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: SslMode;
  connectTimeoutSecs: number;
  applicationName: string;
  readOnly: boolean;
  folder: string | null;
  color: string | null;
  isFavorite: boolean;
  tags: string[];
  extraParams: Record<string, string>;
  hasSavedPassword: boolean;
  sshTunnel?: SshTunnelConfig | null;
}

export interface SaveConnectionRequest {
  profile: ConnectionProfile;
  password?: string;
  clearSavedPassword?: boolean;
  sshPassword?: string;
  sshPassphrase?: string;
}

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export interface ConnectionRuntimeStatus {
  connectionId: string;
  state: ConnectionState;
  serverVersion: string | null;
  activeDatabase: string;
  readOnly: boolean;
  sshLocalPort?: number | null;
  errorMessage: string | null;
}

export interface ConnectionTestResult {
  success: boolean;
  latencyMs: number;
  serverVersion: string | null;
  message: string;
}

export interface DatabaseInfo {
  name: string;
  owner: string;
  encoding: string;
  sizeBytes: number | null;
}

export interface SchemaInfo {
  name: string;
  owner: string;
}

export type RelationKind = "table" | "view" | "materialized_view";

export interface RelationInfo {
  schema: string;
  name: string;
  kind: RelationKind;
  rowEstimate: number | null;
  sizeBytes: number | null;
  comment: string | null;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  isNullable: boolean;
  columnDefault: string | null;
  isPrimaryKey: boolean;
  ordinalPosition: number;
  comment: string | null;
}

export interface IndexInfo {
  name: string;
  isUnique: boolean;
  isPrimary: boolean;
  definition: string;
}

export interface ConstraintInfo {
  name: string;
  constraintType: string;
  definition: string;
}

export interface TableDetails {
  schema: string;
  table: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  constraints: ConstraintInfo[];
}

export interface RoutineInfo {
  schema: string;
  name: string;
  kind: string;
  returnType: string;
  arguments: string;
}

export interface SequenceInfo {
  schema: string;
  name: string;
  dataType: string;
}

export interface TypeInfo {
  schema: string;
  name: string;
  kind: string;
}

export interface ExtensionInfo {
  name: string;
  version: string;
  schema: string;
  comment: string | null;
}

export interface SelectedExplorerObject {
  connectionId: string;
  schema: string;
  name: string;
  kind: RelationKind;
  details: TableDetails | null;
}

export interface QueryColumn {
  name: string;
  typeName: string;
}

export interface QueryExecutionResult {
  queryId: string;
  columns: QueryColumn[];
  rows: unknown[][];
  rowCount: number;
  rowsAffected: number;
  truncated: boolean;
  durationMs: number;
  message: string;
}

export interface QueryHistoryEntry {
  id: string;
  connectionId: string;
  connectionName: string;
  sqlText: string;
  status: "success" | "error" | string;
  durationMs: number;
  rowCount: number;
  errorMessage: string | null;
  executedAt: string;
}

export interface BrowseTableParams {
  schema: string;
  table: string;
  page: number;
  pageSize: number;
  sortColumn?: string | null;
  sortAsc?: boolean | null;
  filterColumn?: string | null;
  filterOperator?: string | null;
  filterValue?: string | null;
}

export interface TableBrowseResult {
  columns: ColumnInfo[];
  primaryKeyColumns: string[];
  grid: QueryExecutionResult;
  totalRows: number;
  page: number;
  pageSize: number;
}

export type TableRowChange =
  | {
      kind: "update";
      pkValues: Record<string, unknown>;
      updates: Record<string, unknown>;
    }
  | {
      kind: "insert";
      values: Record<string, unknown>;
    }
  | {
      kind: "delete";
      pkValues: Record<string, unknown>;
    };

export interface CommitChangesResult {
  appliedCount: number;
  message: string;
}

export interface ColumnDesign {
  name: string;
  dataType: string;
  lengthOrPrecision: string | null;
  nullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
  isUnique: boolean;
  isIdentity: boolean;
  comment: string | null;
}

export interface ForeignKeyDesign {
  name: string;
  column: string;
  refSchema: string;
  refTable: string;
  refColumn: string;
  onDelete: string;
}

export interface CheckConstraintDesign {
  name: string;
  expression: string;
}

export interface IndexDesign {
  name: string;
  columns: string[];
  unique: boolean;
}

export interface TableDesignSpec {
  schema: string;
  tableName: string;
  columns: ColumnDesign[];
  foreignKeys: ForeignKeyDesign[];
  checkConstraints: CheckConstraintDesign[];
  indexes: IndexDesign[];
  comment: string | null;
}

export type ExportFormat = "csv" | "tsv" | "json" | "sql_insert" | "xlsx";

export interface ExportOptions {
  format: ExportFormat;
  includeHeader: boolean;
  nullRepresentation: string;
  tableName: string | null;
  filePath: string;
}

export interface ExportResult {
  rowsExported: number;
  filePath: string;
}

export interface ImportPreview {
  headers: string[];
  sampleRows: string[][];
  totalRows: number;
}

export interface ImportResult {
  rowsImported: number;
  message: string;
}

export interface PgToolInfo {
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
}

export type BackupScope = "full" | "schema_only" | "data_only";
export type BackupFormat = "custom" | "plain_sql";

export interface BackupRequest {
  outputPath: string;
  scope: BackupScope;
  format: BackupFormat;
  compressionLevel: number | null;
  tables: string[];
}

export interface RestoreRequest {
  inputPath: string;
  cleanBeforeRestore: boolean;
  singleTransaction: boolean;
}

export interface BackupProcessResult {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  message: string;
}

export interface SessionInfo {
  pid: number;
  username: string;
  database: string;
  state: string;
  waitEvent: string | null;
  query: string;
  durationSecs: number;
  clientAddr: string | null;
}

export interface LockInfo {
  pid: number;
  relation: string | null;
  mode: string;
  granted: boolean;
  blockingPids: number[];
}

export interface DatabaseStatsSummary {
  database: string;
  numBackends: number;
  cacheHitRatio: number;
  sizeBytes: number | null;
  xactCommit: number;
  xactRollback: number;
}

export interface TableStatInfo {
  schema: string;
  table: string;
  totalBytes: number;
  indexBytes: number;
  liveRows: number;
  seqScan: number;
  idxScan: number | null;
}

export interface ServerSettingInfo {
  name: string;
  setting: string;
  unit: string | null;
  category: string;
}

export interface AdminSnapshot {
  serverVersion: string;
  databaseStats: DatabaseStatsSummary | null;
  sessions: SessionInfo[];
  locks: LockInfo[];
  tableStats: TableStatInfo[];
  settings: ServerSettingInfo[];
}

export interface SavedSqlScript {
  id: string;
  connectionId: string;
  title: string;
  sqlText: string;
  updatedAt: string;
}
