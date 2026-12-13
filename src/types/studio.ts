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
  "welcome" | "sql" | "table" | "designer" | "backup" | "admin" | "object" | "compare" | "erd";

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

export interface TableFilterCondition {
  column: string;
  operator: string;
  value?: string | null;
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
  filters?: TableFilterCondition[];
  filterLogic?: "and" | "or";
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

export type EnvironmentTier = "development" | "staging" | "production" | "custom";

export interface CompareEndpoint {
  connectionId: string;
  connectionName: string;
  database: string;
  schema: string;
  environment: EnvironmentTier;
  serverVersion: string | null;
  host: string;
  port: number;
  readOnly: boolean;
}

export interface CompareProfile {
  id: string;
  name: string;
  pipelineMode: string;
  sourceConnectionId: string;
  sourceDatabase: string;
  sourceSchema: string;
  targetConnectionId: string;
  targetDatabase: string;
  targetSchema: string;
  stagingConnectionId: string | null;
  stagingDatabase: string | null;
  stagingSchema: string | null;
  migrationTrackingSchema: string;
  updatedAt: string;
}

export type DiffStatus =
  | "new"
  | "modified"
  | "missing_in_source"
  | "missing_in_target"
  | "identical"
  | "conflict"
  | "unsupported";

export type RiskLevel = "safe" | "caution" | "destructive";

export interface ColumnDiffDetail {
  columnName: string;
  status: DiffStatus;
  sourceSummary: string | null;
  targetSummary: string | null;
  changes: string[];
}

export interface SchemaDiffItem {
  id: string;
  objectType: string;
  objectName: string;
  parentName: string | null;
  status: DiffStatus;
  riskLevel: RiskLevel;
  isDestructive: boolean;
  selectedByDefault: boolean;
  cannotRunInTx: boolean;
  reversible: boolean;
  sourceSql: string;
  targetSql: string;
  migrationSql: string[];
  rollbackSql: string[];
  rollbackNote: string | null;
  warnings: string[];
  expandContractHint: string | null;
  dependsOn: string[];
  columnDiffs: ColumnDiffDetail[];
}

export interface SchemaComparisonSummary {
  totalItems: number;
  newCount: number;
  modifiedCount: number;
  missingInSourceCount: number;
  identicalCount: number;
  conflictCount: number;
  unsupportedCount: number;
  destructiveCount: number;
  circularDependencies: string[];
}

export interface SchemaComparisonResult {
  sourceSchema: string;
  targetSchema: string;
  sourceFingerprint: string;
  targetFingerprint: string;
  comparedAt: string;
  items: SchemaDiffItem[];
  summary: SchemaComparisonSummary;
}

export type DataSyncMode =
  | "insert_missing"
  | "update_changed"
  | "insert_and_update"
  | "full_sync"
  | "selected_only";

export interface TableCompareSpec {
  tableName: string;
  keyColumns: string[];
  compareColumns: string[];
}

export interface DataCompareRequest {
  jobId?: string;
  sourceConnectionId: string;
  targetConnectionId: string;
  sourceSchema: string;
  targetSchema: string;
  tables: TableCompareSpec[];
  batchSize?: number;
  maxRowsPerTable?: number;
  sampleOnly?: boolean;
}

export interface CellDiff {
  column: string;
  sourceValue: unknown;
  targetValue: unknown;
}

export interface RowDiffItem {
  id: string;
  kind: "source_only" | "modified" | "target_only";
  keyValues: Record<string, unknown>;
  sourceRow: Record<string, unknown> | null;
  targetRow: Record<string, unknown> | null;
  changedCells: CellDiff[];
}

export interface TableDataDiffResult {
  tableName: string;
  keyColumns: string[];
  comparedColumns: string[];
  requiresKeyConfig: boolean;
  warning: string | null;
  isApproximate: boolean;
  sourceRowsScanned: number;
  targetRowsScanned: number;
  sourceOnlyCount: number;
  modifiedCount: number;
  targetOnlyCount: number;
  identicalCount: number;
  diffs: RowDiffItem[];
}

export interface DataComparisonResult {
  sourceSchema: string;
  targetSchema: string;
  sampleOnly: boolean;
  comparedAt: string;
  tables: TableDataDiffResult[];
}

export interface DeploymentOperation {
  id: string;
  order: number;
  category: string;
  objectType: string;
  objectName: string;
  sqlStatements: string[];
  rollbackSql: string[];
  rollbackNote: string | null;
  isDestructive: boolean;
  cannotRunInTx: boolean;
  reversible: boolean;
  estimatedAffectedRows: number | null;
  warnings: string[];
  enabled: boolean;
}

export interface DeploymentPlan {
  id: string;
  name: string;
  stage: string;
  promotedFromPlanId: string | null;
  source: CompareEndpoint;
  target: CompareEndpoint;
  migrationTrackingSchema: string;
  targetFingerprintAtPlan: string;
  migrationChecksum: string;
  sqlChecksum: string;
  transactionStrategy: string;
  lockTimeoutMs: number;
  statementTimeoutMs: number;
  operations: DeploymentOperation[];
  createdAt: string;
}

export interface ValidationCheckItem {
  id: string;
  label: string;
  passed: boolean;
  severity: "pass" | "warn" | "error";
  detail: string;
}

export interface PreDeploymentValidationResult {
  planId: string;
  canDeploy: boolean;
  isStale: boolean;
  duplicateDetected: boolean;
  checksumMismatch: boolean;
  requiresTypedConfirmation: boolean;
  destructiveCount: number;
  currentTargetFingerprint: string;
  checks: ValidationCheckItem[];
}

export interface OperationExecutionOutcome {
  operationId: string;
  objectName: string;
  status: "succeeded" | "failed" | "skipped";
  error: string | null;
}

export interface PostDeploymentVerification {
  verified: boolean;
  remainingDiffCount: number;
  notes: string[];
}

export interface DeploymentReport {
  deploymentId: string;
  planId: string;
  deploymentName: string;
  stage: string;
  sourceSummary: string;
  targetSummary: string;
  status: "succeeded" | "partial" | "failed";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  executedBy: string;
  migrationChecksum: string;
  sqlChecksum: string;
  backupReference: string | null;
  succeededCount: number;
  failedCount: number;
  skippedCount: number;
  outcomes: OperationExecutionOutcome[];
  verification: PostDeploymentVerification;
  rollbackSqlScript: string;
  rollbackLimitations: string[];
}

export interface MigrationHistoryRecord {
  migrationId: string;
  deploymentName: string;
  sourceEnvironment: string;
  targetEnvironment: string;
  migrationChecksum: string;
  sqlChecksum: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  executedBy: string;
  errorDetails: string | null;
  backupReference: string | null;
}

export interface SavedDeploymentPlanRecord {
  id: string;
  name: string;
  stage: string;
  sourceConnectionId: string;
  targetConnectionId: string;
  planJson: string;
  promotedFromPlanId: string | null;
  status: string;
  updatedAt: string;
}

export interface ErdColumnNode {
  name: string;
  dataType: string;
  isNullable: boolean;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
}

export interface ErdTableNode {
  schema: string;
  name: string;
  rowEstimate: number | null;
  columns: ErdColumnNode[];
}

export interface ErdRelationEdge {
  constraintName: string;
  fromSchema: string;
  fromTable: string;
  fromColumns: string[];
  toSchema: string;
  toTable: string;
  toColumns: string[];
}

export interface SchemaErdGraph {
  schema: string;
  tables: ErdTableNode[];
  edges: ErdRelationEdge[];
}
