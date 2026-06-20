# Data Migration Checklist

applies-to: scope includes `db` (migrations, *.sql, *.prisma)

Database schema and migration safety. For each item whose scenario the diff
touches, cite `file:line`. Skip items the diff does not touch. Items are ordered
by blast radius: irreversible changes and data loss first, lock and rollout
hazards second.

## Reversibility (the migration changes schema)

- **No rollback path** — a forward migration with no corresponding down/rollback step.
- **No-op rollback** — a down step that does not actually undo the change.
- **Rollback breaks running code** — reverting would leave the current code reading/writing a column or table that no longer matches.

## Data loss risk (the migration drops or narrows data)

- **Dropping a populated column** — removing a column that still holds data without a deprecation period first.
- **Narrowing a column type** — a type change that truncates existing values (varchar(255) → varchar(50), int → smallint).
- **Dropping a referenced table** — removing a table without verifying no code (ORM, raw SQL, views) still references it.
- **Renaming without updating references** — renaming a column/table while callers (ORM, raw SQL, views) still use the old name.
- **NOT NULL on existing NULLs** — adding a NOT NULL constraint to a column that already contains NULL rows without backfilling first.

## Lock duration (the migration alters a large or hot table)

- **ALTER without CONCURRENTLY** — a schema change taking an exclusive lock on a large table (PostgreSQL: missing CONCURRENTLY).
- **Index build without CONCURRENTLY** — creating an index on a table with >100K rows while holding a lock.
- **Combinable locks** — multiple ALTER TABLE statements that each take a lock where one combined statement would suffice.
- **Peak-hour exclusive lock** — schema changes scheduled to run during peak traffic.

## Backfill strategy (the migration adds a column or constraint needing data)

- **NOT NULL without DEFAULT** — a new NOT NULL column with no default, requiring a backfill before the constraint can hold.
- **Computed default needs population** — a new column whose values must be batch-computed for existing rows.
- **Missing backfill** — no backfill script/task for existing records that the new schema assumes.
- **Unbatched backfill** — a backfill that updates every row in one statement (locks the table) instead of batching.

## Index creation (the migration adds or changes an index)

- **CREATE INDEX without CONCURRENTLY** — building an index on a production table while holding a write lock.
- **Duplicate index** — a new index covering the same columns as an existing one.
- **Missing FK index** — a new foreign-key column with no supporting index.

## Multi-phase safety (the migration must coordinate with a deploy)

- **Schema ahead of code** — a change that breaks the currently running code (deploy code first, then migrate).
- **Code ahead of schema** — code that assumes a column/table the migration has not added yet.
- **No deploy-boundary handling** — a change that assumes an atomic cutover; during a rolling deploy, old code and new schema coexist and crash.
- **Missing feature flag** — no flag to bridge mixed old/new code during the rollout.
