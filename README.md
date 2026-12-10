# Universal DB Studio

A cross-platform Universal Database Management Desktop Application built with **Tauri v2**, **Rust**, **React**, **TypeScript**, **Tailwind CSS**, and **Monaco Editor**.

## Download (macOS Apple Silicon)

Pre-built macOS `.dmg` installer is included in this repository under [`releases/`](releases/):

- **macOS (Apple Silicon / `aarch64`)**: [`releases/Universal-DB-Studio_0.1.0_aarch64.dmg`](releases/Universal-DB-Studio_0.1.0_aarch64.dmg)

> Note: Since this build is not yet Apple-notarized, if macOS Gatekeeper warns on first launch, right-click **Universal DB Studio.app** and choose **Open** (or run `xattr -cr "/Applications/Universal DB Studio.app"`).

## Key Features

- **PostgreSQL Connection Manager**: Multiple simultaneous connections, SSL modes (`disable`, `prefer`, `require`, `verify_ca`, `verify_full`), folders, favorites, read-only session mode, and OS-native secret storage via **macOS Keychain** (`keyring`).
- **SSH Tunneling**: Built-in local port forwarding (`russh`) with password, private key (+ passphrase), and SSH agent authentication, plus strict `known_hosts` host-key verification.
- **Database Explorer**: Show all databases on the server with one-click database switching, lazy-loaded schemas, tables, views, materialized views, functions/procedures, sequences, types, and extensions, plus a DBeaver-style schema object list tab and Object Inspector.
- **SQL Editor & Saved Scripts**: Monaco Editor with syntax highlighting, schema-aware SQL autocomplete, `EXPLAIN` / `EXPLAIN ANALYZE` (with confirmation), query cancellation (`pg_cancel_backend`), local query history, and per-connection **Saved SQL Scripts** with inline rename.
- **Data Browser & Transactional Editor**: Paginated table browsing (configurable page size, default `200`), column sorting and filtering, PK-safe inline cell editing, insert/duplicate/delete rows, and single-transaction `Apply` / `Revert`.
- **Schema Designer**: Visual table designer with columns, primary keys, identity columns, foreign keys, indexes, and live `CREATE TABLE` DDL preview.
- **Import & Export**: Export query results or tables to **CSV**, **TSV**, **JSON**, **SQL INSERT**, and **Excel (`.xlsx`)**; import CSV/TSV with preview and column mapping.
- **Backup & Restore**: Native `pg_dump`, `pg_restore`, and `psql` integration with tool detection, `PGPASSWORD` env isolation, and exit-status verification.
- **Server Administration**: Permissions-aware monitor for active sessions, locks, blocking PIDs, table/index sizes, cache hit ratio, and `pg_settings`.
- **Workspace UX**: Light / Dark / System themes, resizable panels, multi-tab workspace with right-click tab context menu (**Rename**, **Duplicate**, **Close Others**, **Close to the Right**, **Close All**), and Command Palette (`Cmd+K`).

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full layered architecture and trait-driven `DatabaseAdapter` design.

## Development

```bash
npm install
npm run dev:desktop
```

## Verification & Build

```bash
# Frontend
npm run lint
npm run test
npm run build

# Rust Backend
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Production macOS .dmg & .app bundle
npm run tauri build
```
