import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/common/Button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { useStudioStore } from "@/stores/useStudioStore";
import type { AppSettings, ThemeMode } from "@/types/studio";

export function SettingsDialog() {
  const { settings, settingsOpen, setSettingsOpen, updateSettings } = useStudioStore();
  const [draft, setDraft] = React.useState<AppSettings>(settings);
  const [error, setError] = React.useState<string | null>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, settingsOpen);

  React.useEffect(() => {
    if (settingsOpen) {
      setDraft(settings);
      setError(null);
    }
  }, [settingsOpen, settings]);

  if (!settingsOpen) {
    return null;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (draft.defaultPageSize < 1 || draft.defaultPageSize > 10000) {
      setError("Default page size must be between 1 and 10,000.");
      return;
    }
    if (draft.queryTimeoutSecs < 1) {
      setError("Query timeout must be at least 1 second.");
      return;
    }
    try {
      await updateSettings(draft);
      setSettingsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md rounded-lg border bg-card text-card-foreground shadow-lg"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="settings-title" className="text-sm font-semibold">
            Studio Settings
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close Settings"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-4 text-xs">
          <div className="space-y-1.5">
            <label htmlFor="theme-select" className="block font-medium">
              Appearance Theme
            </label>
            <select
              id="theme-select"
              value={draft.theme}
              onChange={(e) => setDraft({ ...draft, theme: e.target.value as ThemeMode })}
              className="h-8 w-full rounded-md border bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="system">Follow System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="page-size" className="block font-medium">
                Default Page Size
              </label>
              <input
                id="page-size"
                type="number"
                min={1}
                max={10000}
                value={draft.defaultPageSize}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaultPageSize: Number(e.target.value),
                  })
                }
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="query-timeout" className="block font-medium">
                Query Timeout (sec)
              </label>
              <input
                id="query-timeout"
                type="number"
                min={1}
                max={3600}
                value={draft.queryTimeoutSecs}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    queryTimeoutSecs: Number(e.target.value),
                  })
                }
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.confirmDestructiveQueries}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    confirmDestructiveQueries: e.target.checked,
                  })
                }
                className="rounded border-input"
              />
              <span>Confirm destructive queries (DROP, TRUNCATE, DELETE)</span>
            </label>

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.saveQueryHistory}
                onChange={(e) =>
                  setDraft({ ...draft, saveQueryHistory: e.target.checked })
                }
                className="rounded border-input"
              />
              <span>Save local query execution history</span>
            </label>
          </div>

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSettingsOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Save Settings</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
