import * as React from "react";

interface SqlDiffViewerProps {
  sourceSql: string;
  targetSql: string;
  sourceLabel: string;
  targetLabel: string;
}

export function SqlDiffViewer({
  sourceSql,
  targetSql,
  sourceLabel,
  targetLabel,
}: SqlDiffViewerProps) {
  const srcLines = React.useMemo(() => sourceSql.split("\n"), [sourceSql]);
  const tgtLines = React.useMemo(() => targetSql.split("\n"), [targetSql]);
  const srcSet = React.useMemo(() => new Set(srcLines.map((l) => l.trim())), [srcLines]);
  const tgtSet = React.useMemo(() => new Set(tgtLines.map((l) => l.trim())), [tgtLines]);

  return (
    <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
      <div className="flex flex-col overflow-hidden rounded border bg-background">
        <div className="border-b bg-panel px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
          Source: {sourceLabel}
        </div>
        <pre className="max-h-64 overflow-auto p-2 font-mono text-[11px] leading-relaxed">
          {srcLines.map((line, idx) => {
            const added = line.trim().length > 0 && !tgtSet.has(line.trim());
            return (
              <div
                key={`src-${idx}`}
                className={
                  added
                    ? "bg-emerald-500/15 px-1 text-emerald-700 dark:text-emerald-300"
                    : "px-1"
                }
              >
                <span className="mr-2 inline-block w-6 select-none text-right text-muted-foreground/60">
                  {idx + 1}
                </span>
                {line}
              </div>
            );
          })}
        </pre>
      </div>

      <div className="flex flex-col overflow-hidden rounded border bg-background">
        <div className="border-b bg-panel px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
          Target: {targetLabel}
        </div>
        <pre className="max-h-64 overflow-auto p-2 font-mono text-[11px] leading-relaxed">
          {tgtLines.map((line, idx) => {
            const removed = line.trim().length > 0 && !srcSet.has(line.trim());
            return (
              <div
                key={`tgt-${idx}`}
                className={
                  removed
                    ? "bg-rose-500/15 px-1 text-rose-700 dark:text-rose-300"
                    : "px-1"
                }
              >
                <span className="mr-2 inline-block w-6 select-none text-right text-muted-foreground/60">
                  {idx + 1}
                </span>
                {line}
              </div>
            );
          })}
        </pre>
      </div>
    </div>
  );
}
