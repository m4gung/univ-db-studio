# Universal DB Studio — Architecture & Implementation Plan

## 1. Environment Summary
- **Target OS (Phase 1)**: macOS (Apple Silicon `arm64`, macOS 26.5.1)
- **Future OS Targets**: Windows 10/11, Linux
- **Toolchain**:
  - Rust `1.100.1` / Cargo `1.100.1`
  - Node.js `v26.0.0` / npm `12.2.3`
  - Tauri v2 (`@tauri-apps/cli`, `@tauri-apps/api`)
  - PostgreSQL CLI tools (`psql`, `pg_dump`, `pg_restore` 18.4 via Homebrew)

## 2. Layered System Architecture

```
Frontend (React 19 + TypeScript + Vite + Tailwind CSS + Zustand + Monaco Editor)
    │
    │  Tauri v2 Commands (invoke) & Events
    ▼
Rust Application Core (src-tauri/src/)
    ├── commands/       Tauri IPC handlers (input validation, error mapping)
    ├── connection/     Multi-connection PgPool manager bound to SSH tunnel lifecycles
    ├── database/
    │   ├── traits.rs   DatabaseAdapter, EngineCapabilities, QueryModel
    │   ├── registry.rs DriverRegistry (engine capability discovery)
    │   └── postgres/   PostgreSQL Adapter (SQLx, SSL modes, handshake)
    ├── ssh/            SshTunnelManager (russh local port forwarding, known_hosts verification)
    ├── metadata/       PostgreSQL catalog introspection + per-connection MetadataCache
    ├── query/          Streaming row-capped QueryEngine, pg_cancel_backend, read-only guard
    ├── data/           PK-safe parameterized TableData browser & transactional cell/row editor
    ├── schema/         Visual DDL generator (CREATE/ALTER TABLE, FK, indexes) & transactional executor
    ├── export/         CSV, TSV, JSON, SQL INSERT, XLSX export & transactional CSV import
    ├── backup/         Native pg_dump, pg_restore, psql runner with PGPASSWORD env isolation
    ├── admin/          Permissions-aware sessions, locks, table/index sizes, cache hit ratio, pg_settings
    ├── security/       OS Keychain CredentialStore (keyring) & URI secret redaction
    └── storage/        Local settings/workspace JSON + SQLite (profiles, query_history, saved_sql_scripts)
```

## 3. Critical Architectural Decisions

1. **Trait-Driven `DatabaseAdapter` + Capability Detection (`src-tauri/src/database/traits.rs`)**
   - Every engine implements `DatabaseAdapter` and exposes `EngineCapabilities` (`query_model: Sql | Document | KeyValue | Search`).
   - Generic UI components query capabilities rather than switching on engine names, ensuring future MySQL, SQLite, or MongoDB adapters plug in cleanly.

2. **Zero-Plaintext Credential Policy (`src-tauri/src/security/`)**
   - Passwords, SSH passwords, and private key passphrases are never stored in SQLite, JSON settings, or logs.
   - macOS Keychain (`keyring` crate) stores secrets keyed by `<connection-id>:<secret-kind>`, abstracted behind `CredentialStore`.

3. **SSH Tunnel Lifecycle Bound to Connection (`src-tauri/src/ssh/`)**
   - Opening a connection with SSH enabled allocates an ephemeral local port (`127.0.0.1:0` or custom port), verifies the host key against `known_hosts` (never auto-trusting unknown hosts), and forwards PostgreSQL + `pg_dump`/`pg_restore` traffic through `127.0.0.1:<local_port>`.
   - Closing or replacing the connection tears down its tunnel task cleanly.

4. **Bounded Memory & Transactional Safety (`src-tauri/src/query/`, `data/`, `schema/`)**
   - Query execution caps rows per run (`truncated` flag) and supports backend cancellation via `pg_cancel_backend`.
   - Table cell/row edits require Primary Key identification, use parameterized SQL (`$1, $2, ...`), and execute inside a single `BEGIN ... COMMIT` transaction.

5. **Per-Connection Metadata & Script Persistence (`src-tauri/src/storage/`)**
   - SQLite `metadata.db` stores connection profiles, query execution history, and per-connection saved SQL scripts (`saved_sql_scripts`), with configurable page size (default `200`) and layout persistence.

## 4. Implementation Roadmap (Phases 0–11)

- [x] **Phase 0**: Environment verification, architecture design, Tauri v2 + React + TS + Rust scaffold, linting & test harness.
- [x] **Phase 1**: Desktop Foundation — main shell, top toolbar, collapsible/resizable sidebar, multi-tab workspace, bottom panel, dark/light/system theme, settings dialog, window persistence.
- [x] **Phase 2**: PostgreSQL Connection — connection dialog, Keychain credential manager, test connection, SQLx PostgreSQL adapter, multiple connections, profile persistence.
- [x] **Phase 3**: SSH Tunneling — SSH config, password & key & agent auth, known_hosts verification, local port forwarding, tunnel lifecycle & diagnostics.
- [x] **Phase 4**: Database Explorer — lazy tree (schemas, tables, views, materialized views, functions, sequences, types, extensions), DBeaver-style schema object list, object inspector, metadata cache.
- [x] **Phase 5**: SQL Editor — Monaco Editor, schema-aware autocomplete, query execution, cancellation, result grid, query history, EXPLAIN / EXPLAIN ANALYZE, saved SQL scripts per connection.
- [x] **Phase 6**: Data Management — table browser, PK-safe cell editing, insert/update/delete, filtering, sorting, pagination (default 200 rows/page), Apply/Revert with transactions, right-click SQL/JSON copy.
- [x] **Phase 7**: Schema Designer — visual table designer, CREATE/ALTER DDL preview, indexes, FKs, constraints.
- [x] **Phase 8**: Import / Export — CSV, TSV, JSON, SQL INSERT, XLSX export + transactional CSV import with column mapping.
- [x] **Phase 9**: Backup / Restore — `pg_dump`, `pg_restore`, `psql` integration with binary detection and exit status verification.
- [x] **Phase 10**: Administration — sessions, locks, table/index sizes, cache hit ratio, server settings, permissions-aware controls.
- [x] **Phase 11**: Production Hardening — release binary build, security & Antislop UI audit + fixes, documentation.
