# Universal DB Studio — Design Direction (`DESIGN.md`)

- **Identity**: Precision Data Workbench — a calm, high-density desktop engineering tool built for clarity during long database sessions.
- **Palette**:
  - Neutral slate surfaces (`--background`, `--panel`, `--card`) with 1px structural borders (`--border`) separating navigation, editor, and result panes.
  - Cobalt blue (`--primary`) reserved strictly for primary actions, active focus rings, and active connection indicators.
  - Semantic status tokens (`--status-connected`, `--status-warning`, `--status-error`) used exclusively for connection health, read-only warnings, and query errors.
- **Typography**:
  - UI controls: `Inter` / system sans-serif at 12-13px.
  - SQL, identifiers, types, and tabular data: `JetBrains Mono` / `SF Mono` monospace for column alignment.
- **Interaction & Accessibility**:
  - Keyboard-first navigation (`Cmd+K` Command Palette, `Cmd+Enter` Execute, `Tab` focus-trapped modals, `Enter` cell actions).
  - Progressive disclosure on connection & export forms; explicit confirmation before destructive SQL, session termination, or database restore.
