import * as React from "react";
import {
  Download,
  KeyRound,
  Link2,
  Loader2,
  Maximize2,
  RefreshCw,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { ErdTableNode, SchemaErdGraph } from "@/types/studio";

interface ErdDiagramTabProps {
  connectionId: string | null;
  initialSchema?: string;
}

interface NodePos {
  x: number;
  y: number;
}

const CARD_WIDTH = 240;
const HEADER_HEIGHT = 34;
const ROW_HEIGHT = 22;

function cardHeight(tbl: ErdTableNode): number {
  return HEADER_HEIGHT + Math.max(1, tbl.columns.length) * ROW_HEIGHT + 8;
}

function autoLayout(tables: ErdTableNode[]): Record<string, NodePos> {
  const cols = Math.max(2, Math.ceil(Math.sqrt(tables.length)));
  const gapX = 90;
  const gapY = 60;
  const positions: Record<string, NodePos> = {};

  // Track max height per row
  const rowHeights: number[] = [];
  tables.forEach((tbl, idx) => {
    const r = Math.floor(idx / cols);
    const h = cardHeight(tbl);
    rowHeights[r] = Math.max(rowHeights[r] ?? 0, h);
  });

  tables.forEach((tbl, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    let y = 40;
    for (let i = 0; i < r; i++) {
      y += (rowHeights[i] ?? 180) + gapY;
    }
    positions[tbl.name] = {
      x: 40 + c * (CARD_WIDTH + gapX),
      y,
    };
  });
  return positions;
}

export function ErdDiagramTab({ connectionId, initialSchema }: ErdDiagramTabProps) {
  const { connections, connectionStatuses, activeConnectionId, openTableTab, addLog } =
    useStudioStore();

  const effectiveConnId = connectionId || activeConnectionId || connections[0]?.id || "";
  const [selectedConnId, setSelectedConnId] = React.useState(effectiveConnId);
  const [schemaName, setSchemaName] = React.useState(initialSchema || "public");
  const [schemas, setSchemas] = React.useState<string[]>([]);
  const [graph, setGraph] = React.useState<SchemaErdGraph | null>(null);
  const [positions, setPositions] = React.useState<Record<string, NodePos>>({});
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [selectedTable, setSelectedTable] = React.useState<string | null>(null);
  const viewportRef = React.useRef<HTMLDivElement>(null);

  const dragRef = React.useRef<{
    kind: "node" | "pan";
    tableName?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  React.useEffect(() => {
    if (effectiveConnId && !selectedConnId) {
      setSelectedConnId(effectiveConnId);
    }
  }, [effectiveConnId, selectedConnId]);

  const loadErd = React.useCallback(async () => {
    if (!selectedConnId) return;
    const status = connectionStatuses[selectedConnId]?.state;
    if (status !== "connected") {
      setError("Connect to the selected database first to generate its ERD.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const schemaList = await studioApi.listSchemas(selectedConnId);
      setSchemas(schemaList.map((s) => s.name));
      const res = await studioApi.getSchemaErd(selectedConnId, schemaName || "public");
      setGraph(res);
      setPositions(autoLayout(res.tables));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      addLog("error", `ERD load failed: ${msg}`);
    } finally {
      setLoading(false);
    }
  }, [selectedConnId, connectionStatuses, schemaName, addLog]);

  React.useEffect(() => {
    void loadErd();
  }, [loadErd]);

  const handleMouseMove = (e: React.MouseEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === "node" && drag.tableName) {
      const dx = (e.clientX - drag.startX) / zoom;
      const dy = (e.clientY - drag.startY) / zoom;
      setPositions((prev) => ({
        ...prev,
        [drag.tableName!]: {
          x: Math.max(20, drag.origX + dx),
          y: Math.max(20, drag.origY + dy),
        },
      }));
    } else if (drag.kind === "pan" && viewportRef.current) {
      viewportRef.current.scrollLeft = drag.origX - (e.clientX - drag.startX);
      viewportRef.current.scrollTop = drag.origY - (e.clientY - drag.startY);
    }
  };

  const jumpToTable = (tableName: string) => {
    setSelectedTable(tableName);
    const pos = positions[tableName];
    const vp = viewportRef.current;
    if (!pos || !vp) return;
    vp.scrollTo({
      left: Math.max(0, pos.x * zoom - vp.clientWidth / 2 + (CARD_WIDTH * zoom) / 2),
      top: Math.max(0, pos.y * zoom - vp.clientHeight / 3),
      behavior: "smooth",
    });
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const handleExportSvg = () => {
    if (!graph) return;
    const maxX =
      Math.max(800, ...graph.tables.map((t) => (positions[t.name]?.x ?? 0) + CARD_WIDTH + 60));
    const maxY =
      Math.max(600, ...graph.tables.map((t) => (positions[t.name]?.y ?? 0) + cardHeight(t) + 60));

    const edgePaths = graph.edges
      .map((edge) => {
        const fromPos = positions[edge.fromTable];
        const toPos = positions[edge.toTable];
        if (!fromPos || !toPos) return "";
        const x1 = fromPos.x + CARD_WIDTH / 2;
        const y1 = fromPos.y + HEADER_HEIGHT / 2;
        const x2 = toPos.x + CARD_WIDTH / 2;
        const y2 = toPos.y + HEADER_HEIGHT / 2;
        const cx = (x1 + x2) / 2;
        return `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="#3b82f6" stroke-width="1.5" />`;
      })
      .join("\n");

    const tableBoxes = graph.tables
      .map((t) => {
        const p = positions[t.name] ?? { x: 20, y: 20 };
        const h = cardHeight(t);
        const cols = t.columns
          .map(
            (c, i) =>
              `<text x="${p.x + 10}" y="${p.y + HEADER_HEIGHT + 16 + i * ROW_HEIGHT}" font-size="11" font-family="monospace" fill="#1e293b">${c.isPrimaryKey ? "PK " : c.isForeignKey ? "FK " : ""}${c.name}: ${c.dataType}</text>`,
          )
          .join("");
        return `<g><rect x="${p.x}" y="${p.y}" width="${CARD_WIDTH}" height="${h}" rx="6" fill="#ffffff" stroke="#94a3b8" /><rect x="${p.x}" y="${p.y}" width="${CARD_WIDTH}" height="${HEADER_HEIGHT}" rx="6" fill="#f1f5f9" /><text x="${p.x + 10}" y="${p.y + 21}" font-size="12" font-weight="bold" font-family="sans-serif" fill="#0f172a">${t.name}</text>${cols}</g>`;
      })
      .join("\n");

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}"><rect width="100%" height="100%" fill="#f8fafc" />${edgePaths}${tableBoxes}</svg>`;
    const blob = new Blob([svg], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `erd-${graph.schema}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const query = search.trim().toLowerCase();
  const canvasWidth = React.useMemo(() => {
    if (!graph || graph.tables.length === 0) return 1200;
    return Math.max(
      1200,
      ...graph.tables.map((t) => (positions[t.name]?.x ?? 40) + CARD_WIDTH + 120),
    );
  }, [graph, positions]);
  const canvasHeight = React.useMemo(() => {
    if (!graph || graph.tables.length === 0) return 800;
    return Math.max(
      800,
      ...graph.tables.map((t) => (positions[t.name]?.y ?? 40) + cardHeight(t) + 120),
    );
  }, [graph, positions]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-panel px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="ERD Connection"
            value={selectedConnId}
            onChange={(e) => setSelectedConnId(e.target.value)}
            className="rounded border bg-background px-2 py-1"
          >
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.database})
              </option>
            ))}
          </select>

          <select
            aria-label="ERD Schema"
            value={schemaName}
            onChange={(e) => setSchemaName(e.target.value)}
            className="rounded border bg-background px-2 py-1"
          >
            {(schemas.length > 0 ? schemas : [schemaName]).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Highlight table..."
              className="h-7 w-40 rounded border bg-background pl-7 pr-2 text-xs"
            />
          </div>

          {graph && graph.tables.length > 0 && (
            <select
              aria-label="Jump to table"
              value=""
              onChange={(e) => {
                if (e.target.value) jumpToTable(e.target.value);
              }}
              className="h-7 max-w-44 rounded border bg-background px-2 text-xs"
            >
              <option value="">Jump to table...</option>
              {graph.tables.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          )}

          <Button size="sm" variant="outline" onClick={() => void loadErd()} disabled={loading}>
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Refresh</span>
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          {graph && (
            <span className="mr-2 text-muted-foreground">
              {graph.tables.length} tables, {graph.edges.length} relationships
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
            title="Zoom Out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <span className="w-11 text-center font-mono text-[11px]">{Math.round(zoom * 100)}%</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(2))))}
            title="Zoom In"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setZoom(1);
              viewportRef.current?.scrollTo({ left: 0, top: 0, behavior: "smooth" });
              if (graph) setPositions(autoLayout(graph.tables));
            }}
            title="Reset Layout & Zoom"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Auto Layout</span>
          </Button>
          <Button size="sm" variant="secondary" onClick={handleExportSvg} disabled={!graph}>
            <Download className="h-3.5 w-3.5" />
            <span>Export SVG</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div className="m-4 rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      ) : !graph || graph.tables.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          {loading ? "Loading schema ERD..." : `No tables found in schema '${schemaName}'.`}
        </div>
      ) : (
        <div
          ref={viewportRef}
          className="relative min-h-0 flex-1 overflow-auto bg-muted/30 cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            if (viewportRef.current) {
              dragRef.current = {
                kind: "pan",
                startX: e.clientX,
                startY: e.clientY,
                origX: viewportRef.current.scrollLeft,
                origY: viewportRef.current.scrollTop,
              };
            }
          }}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
        >
          <div
            style={{
              width: canvasWidth * zoom,
              height: canvasHeight * zoom,
            }}
            className="relative"
          >
            <div
              style={{
                width: canvasWidth,
                height: canvasHeight,
                transform: `scale(${zoom})`,
                transformOrigin: "0 0",
              }}
              className="relative"
            >
            {/* Relationship Lines */}
            <svg className="pointer-events-none absolute inset-0 h-full w-full">
              {graph.edges.map((edge) => {
                const fromPos = positions[edge.fromTable];
                const toPos = positions[edge.toTable];
                if (!fromPos || !toPos) return null;
                const fromTbl = graph.tables.find((t) => t.name === edge.fromTable);
                const toTbl = graph.tables.find((t) => t.name === edge.toTable);
                const fromColIdx = Math.max(
                  0,
                  fromTbl?.columns.findIndex((c) => c.name === edge.fromColumns[0]) ?? 0,
                );
                const toColIdx = Math.max(
                  0,
                  toTbl?.columns.findIndex((c) => c.name === edge.toColumns[0]) ?? 0,
                );

                const fromRight = fromPos.x + CARD_WIDTH;
                const fromLeft = fromPos.x;
                const toRight = toPos.x + CARD_WIDTH;
                const toLeft = toPos.x;

                const x1 = fromPos.x < toPos.x ? fromRight : fromLeft;
                const x2 = fromPos.x < toPos.x ? toLeft : toRight;
                const y1 = fromPos.y + HEADER_HEIGHT + fromColIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
                const y2 = toPos.y + HEADER_HEIGHT + toColIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
                const cx = (x1 + x2) / 2;
                const isHighlighted =
                  selectedTable === edge.fromTable || selectedTable === edge.toTable;

                return (
                  <g key={`${edge.fromTable}.${edge.constraintName}`}>
                    <path
                      d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={isHighlighted ? "#2563eb" : "#64748b"}
                      strokeWidth={isHighlighted ? 2.2 : 1.3}
                      strokeOpacity={isHighlighted ? 1 : 0.65}
                    />
                    <circle cx={x1} cy={y1} r={3} fill={isHighlighted ? "#2563eb" : "#64748b"} />
                    <circle cx={x2} cy={y2} r={3.5} fill={isHighlighted ? "#2563eb" : "#64748b"} />
                  </g>
                );
              })}
            </svg>

            {/* Draggable Table Cards */}
            {graph.tables.map((tbl) => {
              const pos = positions[tbl.name] ?? { x: 40, y: 40 };
              const matchesSearch = query ? tbl.name.toLowerCase().includes(query) : false;
              const isSelected = selectedTable === tbl.name;

              return (
                <div
                  key={tbl.name}
                  style={{ left: pos.x, top: pos.y, width: CARD_WIDTH }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setSelectedTable(tbl.name);
                    dragRef.current = {
                      kind: "node",
                      tableName: tbl.name,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: pos.x,
                      origY: pos.y,
                    };
                  }}
                  onDoubleClick={() => openTableTab(selectedConnId, tbl.schema, tbl.name)}
                  className={`absolute select-none rounded-md border bg-card shadow-sm transition-shadow cursor-move ${
                    isSelected
                      ? "border-primary ring-2 ring-primary/30"
                      : matchesSearch
                        ? "border-amber-500 ring-2 ring-amber-500/30"
                        : "border-border"
                  }`}
                  title="Drag to arrange, double-click to open table data"
                >
                  <div className="flex h-[34px] items-center justify-between border-b bg-panel px-2.5">
                    <span className="truncate font-semibold text-xs">{tbl.name}</span>
                    {tbl.rowEstimate !== null && (
                      <span className="text-[10px] font-mono text-muted-foreground">
                        ~{tbl.rowEstimate}
                      </span>
                    )}
                  </div>
                  <div className="py-1">
                    {tbl.columns.map((col) => (
                      <div
                        key={col.name}
                        className="flex h-[22px] items-center justify-between gap-1.5 px-2.5 text-[11px]"
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          {col.isPrimaryKey ? (
                            <KeyRound className="h-3 w-3 shrink-0 text-amber-500" />
                          ) : col.isForeignKey ? (
                            <Link2 className="h-3 w-3 shrink-0 text-blue-500" />
                          ) : (
                            <span className="w-3 shrink-0" />
                          )}
                          <span className="truncate font-mono">{col.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {col.dataType}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
