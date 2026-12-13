import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  GitCompare,
  History,
  Loader2,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { SqlDiffViewer } from "@/components/compare/SqlDiffViewer";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type {
  CompareEndpoint,
  CompareProfile,
  DataComparisonResult,
  DataSyncMode,
  DeploymentOperation,
  DeploymentPlan,
  DeploymentReport,
  DiffStatus,
  EnvironmentTier,
  MigrationHistoryRecord,
  PreDeploymentValidationResult,
  SavedDeploymentPlanRecord,
  SchemaComparisonResult,
} from "@/types/studio";

type SubView = "schema" | "data" | "plan" | "history";
type PipelineMode = "dev_to_prod" | "dev_to_staging_to_prod";

function inferEnv(name: string, host: string, tags: string[], readOnly: boolean): EnvironmentTier {
  const combined = `${name} ${host} ${tags.join(" ")}`.toLowerCase();
  if (combined.includes("prod") || combined.includes("prd") || combined.includes("live")) {
    return "production";
  }
  if (combined.includes("stag") || combined.includes("stg") || combined.includes("uat")) {
    return "staging";
  }
  if (
    combined.includes("dev") ||
    combined.includes("local") ||
    host === "localhost" ||
    host === "127.0.0.1"
  ) {
    return "development";
  }
  return readOnly ? "production" : "custom";
}

function envBadgeClass(env: EnvironmentTier): string {
  switch (env) {
    case "production":
      return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
    case "staging":
      return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
    case "development":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    default:
      return "border-border bg-panel text-muted-foreground";
  }
}

function statusBadgeClass(status: DiffStatus): string {
  switch (status) {
    case "new":
    case "missing_in_target":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "modified":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
    case "missing_in_source":
    case "conflict":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
    case "identical":
      return "bg-muted text-muted-foreground";
    default:
      return "bg-secondary text-secondary-foreground";
  }
}

export function CompareDeployTab() {
  const { connections, connectionStatuses, connectDatabase, addLog } = useStudioStore();

  const [subView, setSubView] = React.useState<SubView>("schema");
  const [pipelineMode, setPipelineMode] = React.useState<PipelineMode>("dev_to_staging_to_prod");
  const [activeStage, setActiveStage] = React.useState<"dev_to_staging" | "staging_to_prod" | "dev_to_prod">(
    "dev_to_staging",
  );

  // Connection & schema selectors
  const [sourceConnId, setSourceConnId] = React.useState<string>("");
  const [sourceSchema, setSourceSchema] = React.useState("public");
  const [stagingConnId, setStagingConnId] = React.useState<string>("");
  const [stagingSchema, setStagingSchema] = React.useState("public");
  const [targetConnId, setTargetConnId] = React.useState<string>("");
  const [targetSchema, setTargetSchema] = React.useState("public");
  const [trackingSchema, setTrackingSchema] = React.useState("public");

  // Profiles & saved plans
  const [profiles, setProfiles] = React.useState<CompareProfile[]>([]);
  const [profileName, setProfileName] = React.useState("Dev to Prod Pipeline");
  const [savedPlans, setSavedPlans] = React.useState<SavedDeploymentPlanRecord[]>([]);

  // Schema compare state
  const [comparingSchema, setComparingSchema] = React.useState(false);
  const [sourceEndpoint, setSourceEndpoint] = React.useState<CompareEndpoint | null>(null);
  const [targetEndpoint, setTargetEndpoint] = React.useState<CompareEndpoint | null>(null);
  const [schemaResult, setSchemaResult] = React.useState<SchemaComparisonResult | null>(null);
  const [selectedSchemaIds, setSelectedSchemaIds] = React.useState<Record<string, boolean>>({});
  const [ignoredSchemaIds, setIgnoredSchemaIds] = React.useState<Record<string, boolean>>({});
  const [activeDiffId, setActiveDiffId] = React.useState<string | null>(null);
  const [statusFilter, setStatusFilter] = React.useState<"all" | DiffStatus>("all");
  const [searchTerm, setSearchTerm] = React.useState("");

  // Data compare state
  const [selectedDataTables, setSelectedDataTables] = React.useState<Record<string, boolean>>({});
  const [customKeyCols, setCustomKeyCols] = React.useState<Record<string, string>>({});
  const [batchSize, setBatchSize] = React.useState(500);
  const [sampleOnly, setSampleOnly] = React.useState(true);
  const [comparingData, setComparingData] = React.useState(false);
  const [dataJobId, setDataJobId] = React.useState<string | null>(null);
  const [dataResult, setDataResult] = React.useState<DataComparisonResult | null>(null);
  const [syncMode, setSyncMode] = React.useState<DataSyncMode>("insert_and_update");
  const [allowDataDelete, setAllowDataDelete] = React.useState(false);
  const [selectedDataDiffIds, setSelectedDataDiffIds] = React.useState<Record<string, boolean>>({});
  const [queuedDataOps, setQueuedDataOps] = React.useState<DeploymentOperation[]>([]);

  // Plan, validation & deploy state
  const [plan, setPlan] = React.useState<DeploymentPlan | null>(null);
  const [validation, setValidation] = React.useState<PreDeploymentValidationResult | null>(null);
  const [validating, setValidating] = React.useState(false);
  const [deploying, setDeploying] = React.useState(false);
  const [confirmedTargetDb, setConfirmedTargetDb] = React.useState("");
  const [confirmDestructive, setConfirmDestructive] = React.useState(false);
  const [backupPath, setBackupPath] = React.useState("");
  const [backupScope, setBackupScope] = React.useState<"schema_only" | "full">("schema_only");
  const [runningBackup, setRunningBackup] = React.useState(false);
  const [backupRef, setBackupRef] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<DeploymentReport | null>(null);
  const [history, setHistory] = React.useState<MigrationHistoryRecord[]>([]);
  const [errorBanner, setErrorBanner] = React.useState<string | null>(null);

  // Initialize sensible defaults from saved connections
  React.useEffect(() => {
    if (connections.length === 0) return;
    if (!sourceConnId) {
      const dev = connections.find(
        (c) => inferEnv(c.name, c.host, c.tags, c.readOnly) === "development",
      );
      setSourceConnId((dev ?? connections[0]).id);
    }
    if (!stagingConnId) {
      const stg = connections.find(
        (c) => inferEnv(c.name, c.host, c.tags, c.readOnly) === "staging",
      );
      if (stg) setStagingConnId(stg.id);
    }
    if (!targetConnId) {
      const prod = connections.find(
        (c) => inferEnv(c.name, c.host, c.tags, c.readOnly) === "production",
      );
      const fallback = connections.find((c) => c.id !== sourceConnId) ?? connections[0];
      setTargetConnId((prod ?? fallback).id);
    }
  }, [connections, sourceConnId, stagingConnId, targetConnId]);

  React.useEffect(() => {
    void studioApi.listCompareProfiles().then(setProfiles).catch(() => {});
    void studioApi.listDeploymentPlans().then(setSavedPlans).catch(() => {});
  }, []);

  const effectiveSourceConnId =
    pipelineMode === "dev_to_staging_to_prod" && activeStage === "staging_to_prod"
      ? stagingConnId || sourceConnId
      : sourceConnId;
  const effectiveSourceSchema =
    pipelineMode === "dev_to_staging_to_prod" && activeStage === "staging_to_prod"
      ? stagingSchema || sourceSchema
      : sourceSchema;
  const effectiveTargetConnId =
    pipelineMode === "dev_to_staging_to_prod" && activeStage === "dev_to_staging"
      ? stagingConnId || targetConnId
      : targetConnId;
  const effectiveTargetSchema =
    pipelineMode === "dev_to_staging_to_prod" && activeStage === "dev_to_staging"
      ? stagingSchema || targetSchema
      : targetSchema;

  const effSourceConn = connections.find((c) => c.id === effectiveSourceConnId);
  const effTargetConn = connections.find((c) => c.id === effectiveTargetConnId);
  const effTargetEnv: EnvironmentTier = effTargetConn
    ? inferEnv(effTargetConn.name, effTargetConn.host, effTargetConn.tags, effTargetConn.readOnly)
    : "custom";

  const ensureConnected = async (connId: string) => {
    if (!connId) throw new Error("Select both source and target connections.");
    const st = connectionStatuses[connId]?.state;
    if (st !== "connected") {
      await connectDatabase(connId);
    }
  };

  const handleRunSchemaCompare = async () => {
    setErrorBanner(null);
    setComparingSchema(true);
    try {
      await ensureConnected(effectiveSourceConnId);
      await ensureConnected(effectiveTargetConnId);
      const [srcEp, tgtEp, res] = await studioApi.compareSchemas(
        effectiveSourceConnId,
        effectiveSourceSchema.trim() || "public",
        effectiveTargetConnId,
        effectiveTargetSchema.trim() || "public",
      );
      setSourceEndpoint(srcEp);
      setTargetEndpoint(tgtEp);
      setSchemaResult(res);
      const initialSel: Record<string, boolean> = {};
      for (const item of res.items) {
        if (item.selectedByDefault && !ignoredSchemaIds[item.id]) {
          initialSel[item.id] = true;
        }
      }
      setSelectedSchemaIds(initialSel);
      const firstDiff = res.items.find((i) => i.status !== "identical") ?? res.items[0];
      setActiveDiffId(firstDiff?.id ?? null);
      addLog(
        "info",
        `Schema comparison finished: ${res.summary.newCount} new, ${res.summary.modifiedCount} modified, ${res.summary.missingInSourceCount} target-only.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setComparingSchema(false);
    }
  };

  const handleSelectSafeChanges = () => {
    if (!schemaResult) return;
    const next: Record<string, boolean> = {};
    for (const item of schemaResult.items) {
      if (
        item.status !== "identical" &&
        !item.isDestructive &&
        item.migrationSql.length > 0 &&
        !ignoredSchemaIds[item.id]
      ) {
        next[item.id] = true;
      }
    }
    setSelectedSchemaIds(next);
  };

  const handleBuildPlan = async (promotedFromPlanId: string | null = null) => {
    if (!schemaResult) return;
    setErrorBanner(null);
    try {
      const selectedItems = schemaResult.items.filter(
        (i) => selectedSchemaIds[i.id] && !ignoredSchemaIds[i.id] && i.migrationSql.length > 0,
      );
      const stage =
        pipelineMode === "dev_to_staging_to_prod" ? activeStage : "dev_to_prod";
      const built = await studioApi.buildDeploymentPlan({
        name: `${effSourceConn?.name ?? "Source"} to ${effTargetConn?.name ?? "Target"} (${new Date().toISOString().slice(0, 10)})`,
        stage,
        promotedFromPlanId,
        sourceConnectionId: effectiveSourceConnId,
        sourceSchema: effectiveSourceSchema,
        targetConnectionId: effectiveTargetConnId,
        targetSchema: effectiveTargetSchema,
        migrationTrackingSchema: trackingSchema.trim() || "public",
        targetFingerprintAtPlan: schemaResult.targetFingerprint,
        selectedSchemaItems: selectedItems,
        dataOperations: queuedDataOps,
      });
      setPlan(built);
      setValidation(null);
      setConfirmedTargetDb("");
      setConfirmDestructive(false);
      setSubView("plan");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunDataCompare = async () => {
    const tablesToCompare = Object.entries(selectedDataTables)
      .filter(([, checked]) => checked)
      .map(([tableName]) => ({
        tableName,
        keyColumns: (customKeyCols[tableName] ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        compareColumns: [],
      }));
    if (tablesToCompare.length === 0) {
      setErrorBanner("Select at least one table for data comparison.");
      return;
    }
    setErrorBanner(null);
    setComparingData(true);
    const jobId = `dcmp-${Date.now()}`;
    setDataJobId(jobId);
    try {
      await ensureConnected(effectiveSourceConnId);
      await ensureConnected(effectiveTargetConnId);
      const res = await studioApi.compareData({
        jobId,
        sourceConnectionId: effectiveSourceConnId,
        targetConnectionId: effectiveTargetConnId,
        sourceSchema: effectiveSourceSchema,
        targetSchema: effectiveTargetSchema,
        tables: tablesToCompare,
        batchSize,
        sampleOnly,
      });
      setDataResult(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setComparingData(false);
      setDataJobId(null);
    }
  };

  const handleAddDataSyncToPlan = async () => {
    if (!dataResult) return;
    setErrorBanner(null);
    try {
      const selectedIds = Object.entries(selectedDataDiffIds)
        .filter(([, v]) => v)
        .map(([k]) => k);
      const newOps: DeploymentOperation[] = [];
      let order = 1;
      for (const tbl of dataResult.tables) {
        const sqls = await studioApi.generateDataSyncSql(
          effectiveTargetSchema,
          tbl,
          syncMode,
          selectedIds,
          allowDataDelete,
        );
        if (sqls.length === 0) continue;
        const hasDeletes = sqls.some((s) => s.startsWith("DELETE "));
        newOps.push({
          id: `data:${tbl.tableName}:${Date.now()}`,
          order: order++,
          category: "data",
          objectType: "table_data",
          objectName: tbl.tableName,
          sqlStatements: sqls,
          rollbackSql: [],
          rollbackNote: "Data synchronization statements are not automatically reversed without a snapshot.",
          isDestructive: hasDeletes,
          cannotRunInTx: false,
          reversible: false,
          estimatedAffectedRows: sqls.length,
          warnings: hasDeletes
            ? ["Includes DELETE statements for target-only rows."]
            : [],
          enabled: true,
        });
      }
      if (newOps.length === 0) {
        setErrorBanner("No data synchronization SQL statements generated for the current selection.");
        return;
      }
      setQueuedDataOps(newOps);
      addLog("info", `Queued ${newOps.length} data synchronization operation(s) for deployment plan.`);
      if (schemaResult) {
        await handleBuildPlan();
      } else {
        setSubView("plan");
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleValidatePlan = async () => {
    if (!plan) return;
    setErrorBanner(null);
    setValidating(true);
    try {
      const res = await studioApi.validateDeploymentPlan(plan);
      setValidation(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setValidating(false);
    }
  };

  const handleRunPreDeployBackup = async () => {
    if (!plan) return;
    setErrorBanner(null);
    setRunningBackup(true);
    try {
      const defaultPath =
        backupPath.trim() ||
        `/tmp/${plan.target.database}_${backupScope}_${Date.now()}.sql`;
      const res = await studioApi.runDatabaseBackup(plan.target.connectionId, {
        outputPath: defaultPath,
        scope: backupScope,
        format: "plain_sql",
        compressionLevel: null,
        tables: [],
      });
      if (!res.success) {
        setErrorBanner(`Backup failed (exit ${res.exitCode}): ${res.stderr || res.message}`);
      } else {
        setBackupPath(defaultPath);
        setBackupRef(`${defaultPath} (${new Date().toISOString()})`);
        addLog("info", `Pre-deployment pg_dump backup saved to ${defaultPath}`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningBackup(false);
    }
  };

  const handleExecuteDeployment = async () => {
    if (!plan) return;
    setErrorBanner(null);
    setDeploying(true);
    try {
      const res = await studioApi.executeDeploymentPlan({
        plan,
        confirmedTargetDatabase: confirmedTargetDb,
        backupReference: backupRef,
        confirmDestructive,
      });
      setReport(res);
      setSubView("history");
      await handleLoadHistory();
      addLog(
        res.status === "succeeded" ? "info" : "error",
        `Deployment '${res.deploymentName}' finished with status: ${res.status}`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setDeploying(false);
    }
  };

  const handlePromoteToProduction = async () => {
    if (!stagingConnId || !targetConnId) {
      setErrorBanner("Select both Staging and Production connections to promote.");
      return;
    }
    const prevPlanId = plan?.id ?? null;
    setActiveStage("staging_to_prod");
    setPlan(null);
    setValidation(null);
    setReport(null);
    setSubView("schema");
    addLog(
      "info",
      `Promoted pipeline to Stage 2 (Staging -> Production)${prevPlanId ? ` from plan ${prevPlanId}` : ""}. Re-compare Staging vs Production before deploying.`,
    );
  };

  const handleLoadHistory = async () => {
    if (!effectiveTargetConnId) return;
    try {
      await ensureConnected(effectiveTargetConnId);
      const rows = await studioApi.listMigrationHistory(
        effectiveTargetConnId,
        trackingSchema.trim() || "public",
      );
      setHistory(rows);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveProfile = async () => {
    const saved = await studioApi.saveCompareProfile({
      id: `cmp-${Date.now()}`,
      name: profileName.trim() || "Compare Profile",
      pipelineMode,
      sourceConnectionId: sourceConnId,
      sourceDatabase: connections.find((c) => c.id === sourceConnId)?.database ?? "",
      sourceSchema,
      targetConnectionId: targetConnId,
      targetDatabase: connections.find((c) => c.id === targetConnId)?.database ?? "",
      targetSchema,
      stagingConnectionId: stagingConnId || null,
      stagingDatabase: connections.find((c) => c.id === stagingConnId)?.database ?? null,
      stagingSchema: stagingSchema || null,
      migrationTrackingSchema: trackingSchema || "public",
      updatedAt: new Date().toISOString(),
    });
    setProfiles((prev) => [saved, ...prev]);
  };

  const handleSavePlanRecord = async () => {
    if (!plan) return;
    const saved = await studioApi.saveDeploymentPlan({
      id: plan.id,
      name: plan.name,
      stage: plan.stage,
      sourceConnectionId: plan.source.connectionId,
      targetConnectionId: plan.target.connectionId,
      planJson: JSON.stringify(plan),
      promotedFromPlanId: plan.promotedFromPlanId,
      status: report?.status ?? "draft",
      updatedAt: new Date().toISOString(),
    });
    setSavedPlans((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
    addLog("info", `Saved deployment plan '${plan.name}'.`);
  };

  const handleExportReport = async (format: "html" | "json" | "sql") => {
    if (!report) return;
    try {
      let path = `/tmp/deployment-report-${report.deploymentId}.${format}`;
      try {
        const dialog = await import("@tauri-apps/plugin-dialog");
        const picked = await dialog.save({
          defaultPath: `deployment-report-${report.deploymentName}.${format}`,
        });
        if (!picked) return;
        path = picked;
      } catch {
        // Fallback path when dialog plugin is unavailable
      }
      await studioApi.exportDeploymentReport(path, format, report);
      addLog("info", `Exported ${format.toUpperCase()} deployment report to ${path}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportPackage = async () => {
    if (!plan) return;
    try {
      let dir = `/tmp/deployment-package-${plan.id}`;
      try {
        const dialog = await import("@tauri-apps/plugin-dialog");
        const picked = await dialog.open({ directory: true, multiple: false });
        if (typeof picked === "string") dir = picked;
      } catch {
        // Fallback path
      }
      const files = await studioApi.exportDeploymentPackage(dir, plan, validation);
      addLog("info", `Exported deployment package (${files.length} files) to ${dir}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredItems = React.useMemo(() => {
    if (!schemaResult) return [];
    return schemaResult.items.filter((item) => {
      if (ignoredSchemaIds[item.id]) return false;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (
        searchTerm.trim() &&
        !item.objectName.toLowerCase().includes(searchTerm.toLowerCase()) &&
        !item.objectType.toLowerCase().includes(searchTerm.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [schemaResult, ignoredSchemaIds, statusFilter, searchTerm]);

  const activeDiff =
    schemaResult?.items.find((i) => i.id === activeDiffId) ?? filteredItems[0] ?? null;

  const availableTables = React.useMemo(() => {
    if (!schemaResult) return [];
    return schemaResult.items
      .filter((i) => i.objectType === "table" && i.status !== "missing_in_source")
      .map((i) => i.objectName);
  }, [schemaResult]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      {/* Top Pipeline & Environment Header */}
      <div className="shrink-0 border-b bg-panel px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <GitCompare className="h-4 w-4 text-primary" />
            <h1 className="text-sm font-semibold">Database Compare & Deployment Studio</h1>
            <select
              aria-label="Pipeline Mode"
              value={pipelineMode}
              onChange={(e) => {
                const mode = e.target.value as PipelineMode;
                setPipelineMode(mode);
                setActiveStage(mode === "dev_to_staging_to_prod" ? "dev_to_staging" : "dev_to_prod");
              }}
              className="rounded border bg-background px-2 py-1 text-xs"
            >
              <option value="dev_to_staging_to_prod">Pipeline: Dev -&gt; Staging -&gt; Production</option>
              <option value="dev_to_prod">Direct: Dev -&gt; Production</option>
            </select>

            {pipelineMode === "dev_to_staging_to_prod" && (
              <div className="flex items-center rounded border bg-background p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveStage("dev_to_staging")}
                  className={`rounded px-2 py-0.5 ${
                    activeStage === "dev_to_staging"
                      ? "bg-primary text-primary-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  1. Dev -&gt; Staging
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStage("staging_to_prod")}
                  className={`rounded px-2 py-0.5 ${
                    activeStage === "staging_to_prod"
                      ? "bg-rose-600 text-white font-medium"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  2. Staging -&gt; Prod
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Load Compare Profile"
              value=""
              onChange={(e) => {
                const p = profiles.find((x) => x.id === e.target.value);
                if (!p) return;
                setSourceConnId(p.sourceConnectionId);
                setSourceSchema(p.sourceSchema);
                setTargetConnId(p.targetConnectionId);
                setTargetSchema(p.targetSchema);
                if (p.stagingConnectionId) setStagingConnId(p.stagingConnectionId);
                if (p.stagingSchema) setStagingSchema(p.stagingSchema);
                setTrackingSchema(p.migrationTrackingSchema);
              }}
              className="max-w-44 rounded border bg-background px-2 py-1 text-xs"
            >
              <option value="">Load Profile...</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder="Profile name"
              className="w-32 rounded border bg-background px-2 py-1 text-xs"
            />
            <Button size="sm" variant="outline" onClick={() => void handleSaveProfile()}>
              <Save className="h-3.5 w-3.5" />
              <span>Save Profile</span>
            </Button>
          </div>
        </div>

        {/* Source -> (Staging) -> Target Selector Bar */}
        <div className="mt-2.5 grid grid-cols-1 gap-2 lg:grid-cols-12">
          <div className="flex items-center gap-1.5 rounded border bg-background p-1.5 lg:col-span-4">
            <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              SOURCE
            </span>
            <select
              aria-label="Source Connection"
              value={sourceConnId}
              onChange={(e) => setSourceConnId(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.database})
                </option>
              ))}
            </select>
            <input
              aria-label="Source Schema"
              value={sourceSchema}
              onChange={(e) => setSourceSchema(e.target.value)}
              className="w-20 rounded border bg-panel px-1.5 py-0.5 font-mono text-[11px]"
              placeholder="schema"
            />
          </div>

          {pipelineMode === "dev_to_staging_to_prod" && (
            <div className="flex items-center gap-1.5 rounded border bg-background p-1.5 lg:col-span-4">
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                STAGING
              </span>
              <select
                aria-label="Staging Connection"
                value={stagingConnId}
                onChange={(e) => setStagingConnId(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-xs outline-none"
              >
                <option value="">Select Staging...</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.database})
                  </option>
                ))}
              </select>
              <input
                aria-label="Staging Schema"
                value={stagingSchema}
                onChange={(e) => setStagingSchema(e.target.value)}
                className="w-20 rounded border bg-panel px-1.5 py-0.5 font-mono text-[11px]"
                placeholder="schema"
              />
            </div>
          )}

          <div
            className={`flex items-center gap-1.5 rounded border p-1.5 ${
              pipelineMode === "dev_to_staging_to_prod" ? "lg:col-span-4" : "lg:col-span-6"
            } ${
              effTargetEnv === "production"
                ? "border-rose-500/60 bg-rose-500/5"
                : "bg-background"
            }`}
          >
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${envBadgeClass(
                effTargetEnv,
              )}`}
            >
              TARGET ({effTargetEnv.toUpperCase()})
            </span>
            <select
              aria-label="Target Connection"
              value={targetConnId}
              onChange={(e) => setTargetConnId(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.database})
                </option>
              ))}
            </select>
            <input
              aria-label="Target Schema"
              value={targetSchema}
              onChange={(e) => setTargetSchema(e.target.value)}
              className="w-20 rounded border bg-panel px-1.5 py-0.5 font-mono text-[11px]"
              placeholder="schema"
            />
          </div>
        </div>

        {/* Active Stage Direction + Sub-View Tabs */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                ["schema", "1. Schema Compare"],
                ["data", "2. Data Compare"],
                ["plan", "3. Plan & Deploy"],
                ["history", "4. History & Report"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setSubView(key);
                  if (key === "history") void handleLoadHistory();
                }}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  subView === key
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              Active Direction:{" "}
              <strong className="text-foreground">
                {effSourceConn?.name ?? "?"}.{effectiveSourceSchema}
              </strong>{" "}
              <ArrowRight className="inline h-3 w-3" />{" "}
              <strong
                className={
                  effTargetEnv === "production" ? "text-rose-600 dark:text-rose-400" : "text-foreground"
                }
              >
                {effTargetConn?.name ?? "?"}.{effectiveTargetSchema}
              </strong>
            </span>
            <Button
              size="sm"
              onClick={() => void handleRunSchemaCompare()}
              disabled={comparingSchema || !effectiveSourceConnId || !effectiveTargetConnId}
            >
              {comparingSchema ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Compare Now</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Production Protection Banner */}
      {effTargetEnv === "production" && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-500/40 bg-rose-500/10 px-4 py-1.5 text-xs text-rose-800 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              <strong>Production Protection Active:</strong> Compare-only mode by default. Deployment
              requires pre-flight validation, explicit confirmation of database{" "}
              <code className="font-mono font-semibold">{effTargetConn?.database}</code>, and
              recommended pg_dump backup.
            </span>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="flex shrink-0 items-center justify-between border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {subView === "schema" && (
          <div className="flex h-full min-h-[420px] flex-col gap-3">
            {!schemaResult ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed bg-card p-8 text-center">
                <Database className="h-8 w-8 text-muted-foreground" />
                <h2 className="mt-3 text-sm font-semibold">Ready to Compare PostgreSQL Schemas</h2>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Select your Source and Target connections above, then click Compare Now to inspect
                  tables, columns, constraints, indexes, views, functions, triggers, and types.
                </p>
              </div>
            ) : (
              <>
                {/* Summary & Actions Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-card px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      New: <strong>{schemaResult.summary.newCount}</strong>
                    </span>
                    <span>
                      Modified: <strong>{schemaResult.summary.modifiedCount}</strong>
                    </span>
                    <span>
                      Target-Only: <strong>{schemaResult.summary.missingInSourceCount}</strong>
                    </span>
                    <span>
                      Identical: <strong>{schemaResult.summary.identicalCount}</strong>
                    </span>
                    {schemaResult.summary.destructiveCount > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">
                        Destructive: <strong>{schemaResult.summary.destructiveCount}</strong>
                      </span>
                    )}
                    {schemaResult.summary.circularDependencies.length > 0 && (
                      <span className="text-amber-600">
                        Circular Deps: {schemaResult.summary.circularDependencies.join(", ")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={handleSelectSafeChanges}>
                      Select All Safe Changes
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedSchemaIds({})}
                    >
                      Deselect All
                    </Button>
                    <Button size="sm" onClick={() => void handleBuildPlan()}>
                      Build Deployment Plan
                    </Button>
                  </div>
                </div>

                {/* 3-Pane Comparison Workspace */}
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
                  {/* Left: Filters + Object Explorer */}
                  <div className="flex min-h-0 flex-col rounded border bg-card lg:col-span-3">
                    <div className="border-b p-2 space-y-1.5">
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Search objects..."
                        className="w-full rounded border bg-background px-2 py-1 text-xs"
                      />
                      <select
                        aria-label="Filter by Diff Status"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value as "all" | DiffStatus)}
                        className="w-full rounded border bg-background px-2 py-1 text-xs"
                      >
                        <option value="all">All Statuses</option>
                        <option value="new">New</option>
                        <option value="modified">Modified</option>
                        <option value="missing_in_source">Target-Only (Drop)</option>
                        <option value="conflict">Conflict</option>
                        <option value="identical">Identical</option>
                      </select>
                    </div>
                    <div className="flex-1 overflow-y-auto divide-y">
                      {filteredItems.map((item) => (
                        <div
                          key={item.id}
                          className={`flex items-start gap-2 px-2.5 py-2 text-xs cursor-pointer ${
                            activeDiff?.id === item.id ? "bg-accent" : "hover:bg-accent/50"
                          }`}
                          onClick={() => setActiveDiffId(item.id)}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${item.objectName}`}
                            checked={Boolean(selectedSchemaIds[item.id])}
                            disabled={item.migrationSql.length === 0}
                            onChange={(e) => {
                              e.stopPropagation();
                              setSelectedSchemaIds((prev) => ({
                                ...prev,
                                [item.id]: e.target.checked,
                              }));
                            }}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate font-medium">{item.objectName}</span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${statusBadgeClass(
                                  item.status,
                                )}`}
                              >
                                {item.status}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between text-[11px] text-muted-foreground">
                              <span>{item.objectType}</span>
                              {item.isDestructive && (
                                <span className="text-rose-600 dark:text-rose-400 font-medium">
                                  destructive
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Right 9 cols: Diff Inspector + Side-by-Side SQL */}
                  <div className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded border bg-card p-3 lg:col-span-9">
                    {activeDiff ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold">{activeDiff.objectName}</span>
                              <span className="rounded border px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                                {activeDiff.objectType}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${statusBadgeClass(
                                  activeDiff.status,
                                )}`}
                              >
                                {activeDiff.status}
                              </span>
                            </div>
                            {activeDiff.dependsOn.length > 0 && (
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                Depends on: {activeDiff.dependsOn.join(", ")}
                              </p>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setIgnoredSchemaIds((prev) => ({ ...prev, [activeDiff.id]: true }))
                            }
                          >
                            Ignore Difference
                          </Button>
                        </div>

                        {activeDiff.warnings.length > 0 && (
                          <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                            {activeDiff.warnings.map((w, idx) => (
                              <div key={idx} className="flex items-center gap-1.5">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                <span>{w}</span>
                              </div>
                            ))}
                            {activeDiff.expandContractHint && (
                              <p className="mt-1 text-[11px] opacity-90">
                                Safe Strategy: {activeDiff.expandContractHint}
                              </p>
                            )}
                          </div>
                        )}

                        {activeDiff.columnDiffs.length > 0 && (
                          <div className="rounded border">
                            <div className="border-b bg-panel px-2.5 py-1.5 text-xs font-medium">
                              Column-Level Differences
                            </div>
                            <div className="divide-y text-xs">
                              {activeDiff.columnDiffs.map((col) => (
                                <div
                                  key={col.columnName}
                                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
                                >
                                  <span className="font-mono font-medium">{col.columnName}</span>
                                  <span className="text-muted-foreground">
                                    {col.changes.join(" | ")}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <SqlDiffViewer
                          sourceSql={activeDiff.sourceSql}
                          targetSql={activeDiff.targetSql}
                          sourceLabel={`${sourceEndpoint?.connectionName ?? "Source"}.${effectiveSourceSchema}`}
                          targetLabel={`${targetEndpoint?.connectionName ?? "Target"}.${effectiveTargetSchema}`}
                        />

                        {activeDiff.migrationSql.length > 0 && (
                          <div className="rounded border bg-background">
                            <div className="border-b bg-panel px-2.5 py-1.5 text-xs font-medium">
                              Generated Migration SQL
                            </div>
                            <pre className="max-h-48 overflow-auto p-2.5 font-mono text-[11px]">
                              {activeDiff.migrationSql.join("\n")}
                            </pre>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Select an object on the left to inspect its SQL differences.
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {subView === "data" && (
          <div className="space-y-3">
            <div className="rounded border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Table Data Comparison & Synchronization</h2>
                  <p className="text-xs text-muted-foreground">
                    Chunked key-based comparison. Run Schema Compare first to populate tables, or
                    select tables below.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex items-center gap-1">
                    <span>Batch Size:</span>
                    <input
                      type="number"
                      min={50}
                      max={5000}
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value) || 500)}
                      className="w-20 rounded border bg-background px-1.5 py-1"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={sampleOnly}
                      onChange={(e) => setSampleOnly(e.target.checked)}
                    />
                    <span>Sample Mode (max 1,000 rows/table)</span>
                  </label>
                  {comparingData && dataJobId ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => void studioApi.cancelDataCompare(dataJobId)}
                    >
                      Cancel
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void handleRunDataCompare()}>
                      Compare Selected Tables
                    </Button>
                  )}
                </div>
              </div>

              {availableTables.length > 0 ? (
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {availableTables.map((tbl) => (
                    <div key={tbl} className="flex items-center gap-2 rounded border bg-background p-2 text-xs">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedDataTables[tbl])}
                        onChange={(e) =>
                          setSelectedDataTables((prev) => ({ ...prev, [tbl]: e.target.checked }))
                        }
                      />
                      <span className="font-mono font-medium">{tbl}</span>
                      <input
                        type="text"
                        placeholder="PK override (e.g. id)"
                        value={customKeyCols[tbl] ?? ""}
                        onChange={(e) =>
                          setCustomKeyCols((prev) => ({ ...prev, [tbl]: e.target.value }))
                        }
                        className="ml-auto w-32 rounded border bg-panel px-1.5 py-0.5 text-[11px]"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs text-muted-foreground">
                  Click Compare Now first to discover tables in the selected schema.
                </p>
              )}
            </div>

            {dataResult && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-card p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5">
                      <span>Sync Mode:</span>
                      <select
                        value={syncMode}
                        onChange={(e) => setSyncMode(e.target.value as DataSyncMode)}
                        className="rounded border bg-background px-2 py-1"
                      >
                        <option value="insert_missing">Insert Missing Rows</option>
                        <option value="update_changed">Update Changed Rows</option>
                        <option value="insert_and_update">Insert & Update</option>
                        <option value="full_sync">Full Sync</option>
                        <option value="selected_only">Selected Rows Only</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
                      <input
                        type="checkbox"
                        checked={allowDataDelete}
                        onChange={(e) => setAllowDataDelete(e.target.checked)}
                      />
                      <span>Allow DELETE of Target-Only Rows (disabled by default)</span>
                    </label>
                  </div>
                  <Button size="sm" onClick={() => void handleAddDataSyncToPlan()}>
                    Add Data Sync to Plan
                  </Button>
                </div>

                {dataResult.tables.map((tbl) => (
                  <div key={tbl.tableName} className="rounded border bg-card p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                      <div>
                        <span className="font-mono text-sm font-semibold">{tbl.tableName}</span>
                        <span className="ml-2 text-muted-foreground">
                          Key: {tbl.keyColumns.join(", ") || "None"}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span>Source-Only: {tbl.sourceOnlyCount}</span>
                        <span>Modified: {tbl.modifiedCount}</span>
                        <span>Target-Only: {tbl.targetOnlyCount}</span>
                        <span>Identical: {tbl.identicalCount}</span>
                      </div>
                    </div>
                    {tbl.warning && (
                      <div className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-800 dark:text-amber-200">
                        {tbl.warning}
                      </div>
                    )}
                    {tbl.diffs.length > 0 && (
                      <div className="mt-2 max-h-64 overflow-auto divide-y rounded border">
                        {tbl.diffs.slice(0, 100).map((d) => (
                          <div key={d.id} className="flex items-start gap-2 px-2.5 py-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedDataDiffIds[d.id])}
                              onChange={(e) =>
                                setSelectedDataDiffIds((prev) => ({
                                  ...prev,
                                  [d.id]: e.target.checked,
                                }))
                              }
                            />
                            <span className="rounded bg-panel px-1.5 py-0.5 font-mono text-[10px] uppercase">
                              {d.kind}
                            </span>
                            <span className="font-mono text-[11px]">
                              {JSON.stringify(d.keyValues)}
                            </span>
                            {d.changedCells.length > 0 && (
                              <span className="text-muted-foreground">
                                {d.changedCells
                                  .map(
                                    (c) =>
                                      `${c.column}: ${JSON.stringify(c.targetValue)} -> ${JSON.stringify(c.sourceValue)}`,
                                  )
                                  .join(", ")}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {subView === "plan" && (
          <div className="space-y-3">
            {!plan ? (
              <div className="rounded-lg border bg-card p-6 text-center text-xs">
                <p className="text-muted-foreground">
                  No active deployment plan yet. Build a plan from Schema Compare or reopen a saved
                  plan below.
                </p>
                {savedPlans.length > 0 && (
                  <div className="mt-4 space-y-1.5 text-left max-w-xl mx-auto">
                    <div className="font-medium">Saved Deployment Plans</div>
                    {savedPlans.map((sp) => (
                      <div
                        key={sp.id}
                        className="flex items-center justify-between rounded border bg-background px-3 py-2"
                      >
                        <div>
                          <div className="font-medium">{sp.name}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {sp.stage} | Status: {sp.status}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setPlan(JSON.parse(sp.planJson) as DeploymentPlan);
                              setValidation(null);
                            }}
                          >
                            Open
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void studioApi.deleteDeploymentPlan(sp.id).then(() =>
                                setSavedPlans((prev) => prev.filter((x) => x.id !== sp.id)),
                              )
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-card p-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <input
                        value={plan.name}
                        onChange={(e) => setPlan({ ...plan, name: e.target.value })}
                        className="rounded border bg-background px-2 py-1 text-sm font-semibold"
                      />
                      <span className="rounded border bg-panel px-2 py-0.5 font-mono text-[11px]">
                        {plan.stage}
                      </span>
                    </div>
                    <div className="text-muted-foreground">
                      Checksum: <code className="font-mono">{plan.migrationChecksum.slice(0, 12)}</code>{" "}
                      | Strategy: {plan.transactionStrategy}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => void handleSavePlanRecord()}>
                      <Save className="h-3.5 w-3.5" />
                      <span>Save Plan</span>
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void handleExportPackage()}>
                      <Download className="h-3.5 w-3.5" />
                      <span>Export Package</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleValidatePlan()}
                      disabled={validating}
                    >
                      {validating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      <span>Run Pre-Deployment Validation</span>
                    </Button>
                  </div>
                </div>

                {/* Operations List */}
                <div className="rounded border bg-card">
                  <div className="border-b bg-panel px-3 py-2 text-xs font-medium">
                    Planned Operations ({plan.operations.filter((o) => o.enabled).length} enabled)
                  </div>
                  <div className="divide-y">
                    {plan.operations.map((op, idx) => (
                      <div key={op.id} className="p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 font-medium">
                            <input
                              type="checkbox"
                              checked={op.enabled}
                              onChange={(e) => {
                                const nextOps = plan.operations.map((o, i) =>
                                  i === idx ? { ...o, enabled: e.target.checked } : o,
                                );
                                setPlan({ ...plan, operations: nextOps });
                                setValidation(null);
                              }}
                            />
                            <span className="font-mono text-muted-foreground">#{op.order}</span>
                            <span>{op.objectName}</span>
                            <span className="rounded border px-1.5 py-0.5 text-[10px] uppercase">
                              {op.objectType}
                            </span>
                            {op.isDestructive && (
                              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                DESTRUCTIVE
                              </span>
                            )}
                          </label>
                        </div>
                        <textarea
                          rows={Math.min(6, Math.max(2, op.sqlStatements.join("\n").split("\n").length))}
                          value={op.sqlStatements.join("\n")}
                          onChange={(e) => {
                            const lines = e.target.value
                              .split("\n")
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const nextOps = plan.operations.map((o, i) =>
                              i === idx ? { ...o, sqlStatements: lines } : o,
                            );
                            setPlan({ ...plan, operations: nextOps });
                            setValidation(null);
                          }}
                          className="w-full rounded border bg-background p-2 font-mono text-[11px]"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Pre-Deployment Backup + Validation + Execute */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <div className="rounded border bg-card p-3 text-xs space-y-2.5">
                    <h3 className="font-semibold">Pre-Deployment Backup (pg_dump)</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={backupScope}
                        onChange={(e) =>
                          setBackupScope(e.target.value as "schema_only" | "full")
                        }
                        className="rounded border bg-background px-2 py-1"
                      >
                        <option value="schema_only">Schema Only</option>
                        <option value="full">Full Database</option>
                      </select>
                      <input
                        type="text"
                        value={backupPath}
                        onChange={(e) => setBackupPath(e.target.value)}
                        placeholder="/tmp/pre_deploy_backup.sql"
                        className="min-w-0 flex-1 rounded border bg-background px-2 py-1 font-mono text-[11px]"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleRunPreDeployBackup()}
                        disabled={runningBackup}
                      >
                        {runningBackup ? "Backing up..." : "Run Backup"}
                      </Button>
                    </div>
                    {backupRef && (
                      <p className="text-emerald-700 dark:text-emerald-300">
                        Backup recorded: {backupRef}
                      </p>
                    )}
                  </div>

                  <div className="rounded border bg-card p-3 text-xs space-y-2.5">
                    <h3 className="font-semibold">Execute Deployment</h3>
                    {validation && (
                      <div className="space-y-1">
                        {validation.checks.map((chk) => (
                          <div key={chk.id} className="flex items-start gap-1.5">
                            {chk.severity === "pass" ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            ) : chk.severity === "warn" ? (
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                            ) : (
                              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                            )}
                            <div>
                              <span className="font-medium">{chk.label}: </span>
                              <span className="text-muted-foreground">{chk.detail}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {validation?.requiresTypedConfirmation && (
                      <div className="space-y-2 rounded border border-rose-500/40 bg-rose-500/10 p-2.5">
                        <label className="block font-medium text-rose-800 dark:text-rose-200">
                          Type exact target database name (
                          <code className="font-mono">{plan.target.database}</code>) to confirm:
                        </label>
                        <input
                          type="text"
                          value={confirmedTargetDb}
                          onChange={(e) => setConfirmedTargetDb(e.target.value)}
                          className="w-full rounded border bg-background px-2 py-1 font-mono"
                        />
                        {validation.destructiveCount > 0 && (
                          <label className="flex items-center gap-1.5 text-rose-800 dark:text-rose-200">
                            <input
                              type="checkbox"
                              checked={confirmDestructive}
                              onChange={(e) => setConfirmDestructive(e.target.checked)}
                            />
                            <span>
                              I explicitly confirm {validation.destructiveCount} destructive
                              operation(s).
                            </span>
                          </label>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant={plan.target.environment === "production" ? "destructive" : "default"}
                        disabled={
                          deploying ||
                          !validation ||
                          !validation.canDeploy ||
                          (validation.requiresTypedConfirmation &&
                            confirmedTargetDb.trim() !== plan.target.database) ||
                          (validation.destructiveCount > 0 && !confirmDestructive)
                        }
                        onClick={() => void handleExecuteDeployment()}
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{deploying ? "Deploying..." : "Execute Deployment"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {subView === "history" && (
          <div className="space-y-4">
            {report && (
              <div className="rounded border bg-card p-3 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                  <div>
                    <h2 className="text-sm font-semibold">
                      Deployment Report: {report.deploymentName} ({report.status.toUpperCase()})
                    </h2>
                    <p className="text-muted-foreground">
                      {report.sourceSummary} -&gt; {report.targetSummary} | Duration:{" "}
                      {report.durationMs}ms | Verified: {report.verification.verified ? "Yes" : "No"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {pipelineMode === "dev_to_staging_to_prod" &&
                      activeStage === "dev_to_staging" &&
                      report.status === "succeeded" && (
                        <Button size="sm" onClick={() => void handlePromoteToProduction()}>
                          Promote to Production
                        </Button>
                      )}
                    <Button size="sm" variant="outline" onClick={() => void handleExportReport("html")}>
                      Export HTML
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void handleExportReport("json")}>
                      Export JSON
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void handleExportReport("sql")}>
                      Export Rollback SQL
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4">
                  <span>Succeeded: {report.succeededCount}</span>
                  <span>Failed: {report.failedCount}</span>
                  <span>Skipped: {report.skippedCount}</span>
                  <span>Remaining Diffs: {report.verification.remainingDiffCount}</span>
                </div>

                {report.rollbackLimitations.length > 0 && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-800 dark:text-amber-200">
                    <strong>Rollback Limitations:</strong>{" "}
                    {report.rollbackLimitations.join(" | ")}
                  </div>
                )}
              </div>
            )}

            <div className="rounded border bg-card">
              <div className="flex items-center justify-between border-b bg-panel px-3 py-2 text-xs">
                <div className="flex items-center gap-2 font-medium">
                  <History className="h-3.5 w-3.5" />
                  <span>Target Migration History ({trackingSchema}._uds_migrations)</span>
                </div>
                <Button size="sm" variant="ghost" onClick={() => void handleLoadHistory()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh</span>
                </Button>
              </div>
              {history.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground">
                  No migration history recorded on target yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-panel text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Deployment</th>
                        <th className="px-3 py-2">Path</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Checksum</th>
                        <th className="px-3 py-2">Executed By</th>
                        <th className="px-3 py-2">Started</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {history.map((h) => (
                        <tr key={h.migrationId}>
                          <td className="px-3 py-2 font-medium">{h.deploymentName}</td>
                          <td className="px-3 py-2">
                            {h.sourceEnvironment} -&gt; {h.targetEnvironment}
                          </td>
                          <td className="px-3 py-2">{h.status}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">
                            {h.migrationChecksum.slice(0, 12)}
                          </td>
                          <td className="px-3 py-2">{h.executedBy}</td>
                          <td className="px-3 py-2 text-muted-foreground">{h.startedAt}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
