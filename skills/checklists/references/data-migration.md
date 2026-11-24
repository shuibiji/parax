# Data Migration Checklist

applies-to: write-time — the plan touches the database;
review-time — SCOPE_MIGRATIONS=true (migrations/, db/migrate/, alembic/, *.sql, *.prisma)

Database schema and migration safety, grounded in the strong_migrations dangerous-
operations catalog, PostgreSQL's locking documentation, Django's migration-
reversibility rules, and Fowler's ParallelChange (expand-contract). Apply the checks
to the migration being planned or examined. Cite `file:line` for each finding.
Use operations supported by the actual database and version. Evaluate
data preservation and rollback first, then locks, backfills, and rollout compatibility.

## Reversibility (the migration changes schema)

- **No rollback path** — there is no effective reversal or recovery plan that preserves required data and remains compatible with running code. A down step must actually restore the intended state. [Django: reversing migrations; Fowler: ParallelChange]
- **No-op rollback** — a down step that does not actually undo the change. [Django: reversing migrations]
- **Rollback breaks running code** — reverting would leave the current code reading/writing a column or table that no longer matches. [Fowler: ParallelChange]

## Data loss risk (the migration drops or narrows data)

- **Dropping a populated column** — removing a column before preserving data the project still needs or while a deployed consumer still uses it. [strong_migrations: removing a column]
- **Narrowing a column type** — a type change that truncates existing values (varchar(255) → varchar(50), int → smallint). [strong_migrations: changing the type of a column]
- **Dropping a referenced table or CASCADE drop** — dropping a table before confirming that no callers still use it, or using CASCADE and unintentionally removing dependent views or other objects. [strong_migrations: in-use tables; PostgreSQL: ALTER TABLE CASCADE]

## Lock duration (the migration alters a large or hot table)

- **Table-rewriting ALTER** — a schema change that rewrites the whole table (type change, volatile default, stored generated/identity column), blocking reads and writes for its duration. [strong_migrations: table-rewriting operations]
- **Splittable locks not combined** — multiple ALTER TABLE statements each taking a lock and scanning the table, where one combined statement would do a single pass under the strictest lock. [PostgreSQL: ALTER TABLE]
- **Blocking constraint validation** — check the scan cost and whether the lock conflicts with the workload. PostgreSQL can validate a foreign-key or CHECK constraint added with NOT VALID while ordinary writes continue; unique and exclusion constraints require their own supported strategy. A deferred validation must eventually run. [strong_migrations: adding constraints; PostgreSQL: ALTER TABLE]

## Backfill strategy (the migration adds a column or constraint needing data)

- **NOT NULL with existing nulls** — existing rows violate the proposed constraint or its validation holds a long lock. Backfill existing values safely and use an appropriate default for new writes when required; setting a default alone does not fix old rows. [strong_migrations: setting NOT NULL on an existing column]
- **Volatile/computed default** — a new column whose default is volatile or must be batch-computed forces a rewrite or a population pass for existing rows. [strong_migrations: adding a column with a volatile default]
- **Missing backfill** — no backfill script/task for existing records that the new schema assumes. A task that says to roll out or migrate an existing field is not complete with an expand-only schema change unless it explicitly scopes itself to the expansion phase; it still needs a separate, safe backfill step. [strong_migrations: backfilling data]
- **Unbatched backfill** — a bulk update holds conflicting locks longer than the workload allows. Check the affected rows and transaction duration, including whether the backfill shares a transaction with the schema change. [strong_migrations: backfilling data]

## Index creation (the migration adds or changes an index)

- **Blocking index build or wrong transaction boundary** — an index build holds a write lock that the production workload cannot tolerate. PostgreSQL CREATE INDEX CONCURRENTLY avoids that write lock but cannot run inside a transaction block, and a failed build may leave an invalid index to repair. Apply the target database's supported operation. [PostgreSQL: CREATE INDEX; strong_migrations: adding an index non-concurrently]
- **Duplicate index** — a new index equivalent to an existing one (same columns, operator class, expression, predicate). [PostgreSQL wiki: duplicate indexes]
- **Missing FK index** — in PostgreSQL a foreign key does not automatically index the referencing columns; deletes/updates on the referenced table may scan it. Check the target database and actual query needs. [PostgreSQL: ddl-constraints]
- **Wrong index coverage** — a partial index omits rows needed by actual queries, or a full index is unnecessary for the intended predicate and workload. [PostgreSQL: Partial Indexes]

## Multi-phase safety (the migration must coordinate with a deploy)

- **Renaming without updating references** — renaming a column, table, or enum value while callers (ORM, raw SQL, views) still use the old name. Use a staged rename when old and new callers must coexist. [strong_migrations: renaming a column / table / enum value]
- **Schema ahead of code** — a change that breaks the currently running code (deploy code first, then migrate). [Fowler: ParallelChange]
- **Code ahead of schema** — code that assumes a column/table the migration has not added yet. [Fowler: ParallelChange]
- **No deploy-boundary handling** — a change that assumes an atomic cutover; during a rolling deploy, old code and new schema coexist and crash. [Fowler: ParallelChange (expand → migrate → contract)]
- **Missing feature flag** — no runtime switch to bridge mixed old/new code, when the rollout needs one. [Fowler: ParallelChange]
