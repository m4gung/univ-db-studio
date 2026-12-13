# MODULE: DATABASE COMPARE & DEPLOYMENT STUDIO
# PRIORITY: CRITICAL — FIRST CORE FEATURE

## 1. ROLE

Act as a Principal Database Architect and PostgreSQL Migration Engineer.

Build a professional Database Comparison and Deployment module inspired by:
- Navicat Structure Synchronization.
- Navicat Data Synchronization.
- DataGrip Schema Comparison.
- DBeaver database tools.
- Professional database migration systems.

This module is a core feature of Universal Database Studio.

The initial implementation must focus on PostgreSQL and macOS.

The main objective is to make database deployment from DEVELOPMENT to PRODUCTION safe, visual, traceable, and easy to manage.

Do not build only a visual comparison screen. Implement the actual comparison engine, SQL generation, validation, and deployment execution.

## 2. COMPARISON MODES

Implement two independent but integrated comparison engines.

### A. SCHEMA COMPARISON

Compare PostgreSQL database structures.

Supported objects:
- Schemas.
- Tables.
- Columns.
- Data types.
- Length, precision, scale.
- Nullable.
- Default expressions.
- Identity columns.
- Generated columns.
- Primary keys.
- Foreign keys.
- Unique constraints.
- Check constraints.
- Exclusion constraints.
- Indexes.
- Views.
- Materialized views.
- Functions.
- Procedures.
- Triggers.
- Sequences.
- Custom types.
- Enums.
- Domains.
- Extensions.
- Comments.
- Permissions and grants where supported.

Detect:
- Object exists only in source.
- Object exists only in target.
- Object definition changed.
- Object properties changed.
- Object dependency changed.

Provide clear difference classifications:

- NEW.
- MODIFIED.
- MISSING IN SOURCE.
- MISSING IN TARGET.
- IDENTICAL.
- CONFLICT.
- UNSUPPORTED.

Do not assume every database object can be synchronized safely.

### B. DATA COMPARISON

Compare actual table data between source and target.

Features:
- Compare entire schema.
- Compare selected tables.
- Compare selected columns.
- Compare individual records.
- Detect inserted rows.
- Detect modified rows.
- Detect target-only rows.
- Detect source-only rows.
- Compare NULL values correctly.
- Compare JSON and JSONB.
- Compare arrays.
- Compare timestamps.
- Handle numeric precision.
- Support composite primary keys.
- Support unique keys.
- Custom row matching configuration.

For large tables:
- Use pagination.
- Use chunked processing.
- Use streaming.
- Use configurable batch sizes.
- Avoid loading entire datasets into memory.
- Provide progress reporting.
- Support cancellation.
- Optimize comparisons using primary keys and indexed columns.

Use deterministic value comparison.

Handle PostgreSQL types correctly instead of relying exclusively on string representations.

If tables do not have reliable unique identifiers, warn the user and require explicit matching configuration.

Never assume row order is meaningful.

## 3. CONNECTION CONFIGURATION

Implement source and target selectors.

Example:

SOURCE:
Connection: Development
Database: application_dev
Schema: public

TARGET:
Connection: Production
Database: application_prod
Schema: public

Requirements:
- Source and target can use different servers.
- Source and target can use different credentials.
- Support SSH tunneling independently for both.
- Support SSL independently.
- Support different schema names through explicit mapping.
- Validate connections before comparison.
- Display server, database, and environment identity.
- Detect accidental source/target inversion.
- Support saved comparison profiles.

Default direction:
DEVELOPMENT → PRODUCTION.

Production must be treated as a protected environment.

Never automatically reverse deployment direction.

## 4. VISUAL COMPARISON INTERFACE

Build a professional comparison workspace.

Layout:

LEFT:
Source database explorer.

CENTER:
Difference list.

RIGHT:
Target database information.

Provide:
- Side-by-side SQL definition comparison.
- Diff highlighting.
- Added/removed/modified lines.
- Column-level differences.
- Data-level differences.
- Expandable object hierarchy.
- Search and filtering.
- Status filters.
- Select/deselect changes.
- Select all safe changes.
- Ignore selected differences.
- Refresh comparison.

Display clear visual indicators for each difference.

Users must understand exactly what will change.

## 5. SCHEMA DEPLOYMENT ENGINE

Generate PostgreSQL migration scripts from selected schema differences.

Support:
- CREATE TABLE.
- ALTER TABLE.
- ADD COLUMN.
- ALTER COLUMN.
- DROP COLUMN.
- CREATE INDEX.
- DROP INDEX.
- ADD CONSTRAINT.
- DROP CONSTRAINT.
- CREATE VIEW.
- CREATE OR REPLACE VIEW.
- CREATE FUNCTION.
- CREATE PROCEDURE.
- CREATE TRIGGER.
- CREATE SEQUENCE.
- ALTER SEQUENCE.
- CREATE TYPE.
- ALTER TYPE where supported.
- DROP objects with explicit confirmation.
- GRANT and REVOKE where configured.

Generate deployment SQL based on actual PostgreSQL object definitions.

### Dependency Resolution

Implement dependency-aware execution ordering.

Examples:
1. Create required types.
2. Create tables.
3. Create columns.
4. Create required sequences.
5. Create constraints.
6. Create indexes.
7. Create functions.
8. Create views.
9. Create triggers.

Actual execution order must be calculated from object dependencies, not blindly hardcoded.

Handle circular dependencies where possible and report unresolved dependencies.

### Safe Schema Changes

- Never automatically drop production objects.
- Destructive operations must be explicitly selected.
- Detect column type conversions that may lose data.
- Detect NOT NULL changes that may fail.
- Detect default changes.
- Detect foreign key violations.
- Detect duplicate values before unique index creation.
- Warn about locking and table rewrites.
- Identify operations that cannot run inside a transaction.
- Support configurable lock and statement timeouts.
- Generate SQL with proper identifier quoting.
- Use schema-qualified object names.

Provide alternative migration strategies for potentially dangerous operations.

For example, use a staged expand-and-contract approach for incompatible production schema changes.

## 6. DATA SYNCHRONIZATION ENGINE

Generate data synchronization operations.

Supported actions:
- INSERT.
- UPDATE.
- DELETE.
- UPSERT where appropriate.

Users can choose synchronization behavior:

A. Insert missing rows.
B. Update changed rows.
C. Insert and update.
D. Full synchronization.
E. Selected rows only.

Important:
- DELETE must be disabled by default.
- Never perform destructive synchronization implicitly.
- Show affected row estimates.
- Show before and after values.
- Support transaction-based batches.
- Support configurable conflict resolution.
- Detect concurrent modifications where possible.
- Use parameterized queries.
- Respect foreign key dependencies.
- Provide detailed failure reports.

For full synchronization, explicitly explain whether target-only rows will be deleted.

## 7. DEPLOYMENT PLAN GENERATOR

After comparison, create a deployment plan.

Every plan must include:

- Source connection.
- Target connection.
- Source database.
- Target database.
- Selected schema objects.
- Selected data tables.
- Planned operations.
- Execution order.
- SQL statements.
- Destructive operation warnings.
- Estimated affected rows where available.
- Dependencies.
- Transaction strategy.
- Validation results.

Allow users to:
- Edit SQL.
- Remove individual operations.
- Reorder only when dependencies allow.
- Save plan.
- Reopen plan.
- Export SQL.
- Export report.
- Generate a deployment package.

A deployment package should contain:
- Migration SQL.
- Data synchronization scripts where applicable.
- Manifest.
- Comparison metadata.
- Execution instructions.
- Validation report.

Do not include credentials in deployment packages.

## 8. PRE-DEPLOYMENT VALIDATION

Before executing any deployment:

1. Revalidate source connection.
2. Revalidate target connection.
3. Verify target environment identity.
4. Recheck relevant object definitions.
5. Detect target changes since comparison.
6. Verify object dependencies.
7. Check permissions.
8. Validate SQL syntax where possible.
9. Check data constraints.
10. Detect potential data loss.
11. Verify backup strategy.
12. Calculate execution order.

If target state changed after comparison, mark the deployment plan as stale and require re-comparison or explicit reconciliation.

Never deploy a stale plan silently.

## 9. PRODUCTION SAFETY

Implement a dedicated Production Protection System.

Requirements:
- Environment labels.
- Production connection warning.
- Red visual indicator for production.
- Explicit confirmation.
- Typed confirmation for destructive operations.
- Read-only comparison mode.
- Separate comparison and deployment permissions where possible.
- Deployment audit history.
- SQL preview before execution.
- Backup recommendation.
- No implicit DROP or DELETE.
- No automatic deployment after comparison.

Default behavior:
COMPARE ONLY.

Deployment requires explicit user action.

For production deployments, require confirmation of the exact target database and deployment plan.

## 10. BACKUP AND RECOVERY

Integrate PostgreSQL backup tools.

Before deployment:
- Offer pg_dump backup.
- Allow schema-only backup.
- Allow full database backup.
- Allow selected table backup where feasible.
- Verify backup process exit status.
- Record backup file location.
- Record backup timestamp.

Recovery:
- Generate rollback SQL when possible.
- Save pre-deployment definitions.
- Save affected row snapshots where appropriate.
- Provide restore instructions.
- Clearly identify operations that cannot be automatically reversed.

Never claim a deployment is recoverable simply because a rollback SQL file exists.

## 11. MIGRATION TRACKING

Implement deployment history.

Store metadata in the target database using a dedicated migration tracking schema/table, configurable by the user.

Track:
- Migration ID.
- Deployment name.
- Source environment.
- Target environment.
- Migration checksum.
- SQL script checksum.
- Execution status.
- Start time.
- Finish time.
- Executed by.
- Error details.
- Backup reference.

Prevent accidental duplicate execution of an already-applied migration.

Detect checksum mismatches.

Allow users to inspect migration history.

Do not modify existing migration history silently.

## 12. POST-DEPLOYMENT VERIFICATION

After deployment:

- Re-run schema comparison.
- Verify expected objects.
- Verify selected data changes.
- Check migration status.
- Report failed operations.
- Report skipped operations.
- Report successful operations.
- Report partial deployments.
- Generate deployment summary.

A deployment must not be marked successful if critical operations failed.

## 13. DEPLOYMENT REPORT

Generate a detailed report containing:

- Deployment ID.
- Date and time.
- Source.
- Target.
- Objects created.
- Objects modified.
- Objects removed.
- Rows inserted.
- Rows updated.
- Rows deleted.
- Failed operations.
- Skipped operations.
- Execution duration.
- Backup information.
- Verification status.

Allow export as:
- HTML.
- PDF.
- JSON.
- SQL.

## 14. PERFORMANCE

Optimize comparison for large production databases.

Implement:
- Metadata caching.
- Incremental comparison where reliable.
- Primary-key-based row comparison.
- Chunked processing.
- Streaming.
- Configurable parallelism.
- Cancellation.
- Query timeout.
- Connection timeout.
- Progress tracking.
- Memory limits.
- Efficient diff algorithms.

Do not block the UI.

Do not execute unrestricted SELECT queries against production tables.

Provide sampling and full-comparison modes where appropriate, and clearly distinguish approximate results from complete comparisons.

## 15. TESTING REQUIREMENTS

Create integration tests using real PostgreSQL instances.

Test cases:

SCHEMA:
- New table.
- Removed table.
- New column.
- Removed column.
- Changed data type.
- Changed default.
- Changed nullability.
- Changed primary key.
- Changed foreign key.
- Changed index.
- Changed view.
- Changed function.
- Changed trigger.
- Circular dependencies.

DATA:
- New rows.
- Modified rows.
- Target-only rows.
- NULL differences.
- Composite primary keys.
- JSONB differences.
- Numeric precision.
- Timestamp differences.
- Large tables.
- Concurrent updates.
- Foreign key constraints.

DEPLOYMENT:
- Successful deployment.
- Failed deployment.
- Partial deployment.
- Duplicate deployment prevention.
- Stale plan detection.
- Rollback limitations.
- Production confirmation.
- Backup failure.
- Connection loss during execution.
- Interrupted synchronization.

## 16. IMPLEMENTATION PRIORITY

This module must be developed before implementing advanced database administration features.

Priority order:

1. PostgreSQL source and target connections.
2. Schema introspection.
3. Schema comparison engine.
4. Visual schema diff.
5. SQL migration generation.
6. Deployment plan.
7. SQL preview and validation.
8. Safe schema deployment.
9. Migration history.
10. Data comparison engine.
11. Data synchronization.
12. Backup and recovery integration.
13. Deployment reporting.
14. Advanced optimization.

Do not skip security or integration testing.

## 17. ACCEPTANCE CRITERIA

The module is considered production-ready only when:

- It can connect to two independent PostgreSQL databases.
- It can compare different PostgreSQL environments.
- It detects schema differences accurately.
- It detects data differences accurately.
- It generates valid SQL for supported changes.
- It handles object dependencies.
- It previews deployment operations.
- It prevents unintended destructive changes.
- It supports safe deployment.
- It detects stale deployment plans.
- It records migration history.
- It supports post-deployment verification.
- It generates deployment reports.
- It passes real PostgreSQL integration tests.

Start with schema comparison and schema deployment.

Then implement data comparison and data synchronization.

Never claim features are complete without actual integration tests.