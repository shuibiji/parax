# Data Migration Checklist

applies-to: write-time — the plan touches the database;
review-time — SCOPE_MIGRATIONS=true (migrations/, db/migrate/, alembic/, *.sql, *.prisma)

Database schema and migration safety, grounded in the strong_migrations dangerous-
operations catalog, PostgreSQL's locking documentation, Django's migration-
reversibility rules, and Fowler's ParallelChange (expand-contract). For each item
whose scenario the diff touches, cite `file:line`. Skip items the diff does not
touch. Items are ordered by blast radius: irreversible changes and data loss
first, lock and rollout hazards second.

## Reversibility (the migration changes schema)

- **No rollback path** — a forward migration with no corresponding down/rollback step. [Django: reversing migrations]
- **No-op rollback** — a down step that does not actually undo the change. [Django: reversing migrations]
- **Rollback breaks running code** — reverting would leave the current code reading/writing a column or table that no longer matches. [Fowler: ParallelChange]

## Data loss risk (the migration drops or narrows data)

- **Dropping a populated column** — removing a column that still holds data without a deprecation period first. [strong_migrations: removing a column]
- **Narrowing a column type** — a type change that truncates existing values (varchar(255) → varchar(50), int → smallint). [strong_migrations: changing the type of a column]
- **Dropping a referenced table or CASCADE drop** — removing a table no code was verified to have stopped using, or dropping with CASCADE so dependent views/objects are silently removed too. [strong_migrations: in-use tables; PostgreSQL: ALTER TABLE CASCADE]

## Lock duration (the migration alters a large or hot table)

- **Table-rewriting ALTER** — a schema change that rewrites the whole table (type change, volatile default, stored generated/identity column), blocking reads and writes for its duration. [strong_migrations: table-rewriting operations]
- **Splittable locks not combined** — multiple ALTER TABLE statements each taking a lock and scanning the table, where one combined statement would do a single pass under the strictest lock. [PostgreSQL: ALTER TABLE]
- **Constraint validated against every row** — adding a FK/CHECK/unique/exclusion constraint that scans and blocks the table, instead of adding it NOT VALID and running VALIDATE CONSTRAINT separately; or a NOT VALID constraint that is never validated. [strong_migrations: adding constraints; PostgreSQL: ALTER TABLE NOT VALID]

## Backfill strategy (the migration adds a column or constraint needing data)

- **NOT NULL on an existing column** — existing NULL rows violate it, and the check blocks reads/writes while every row is verified; needs DEFAULT plus backfill first. [strong_migrations: setting NOT NULL on an existing column]
- **Volatile/computed default** — a new column whose default is volatile or must be batch-computed forces a rewrite or a population pass for existing rows. [strong_migrations: adding a column with a volatile default]
- **Missing backfill** — no backfill script/task for existing records that the new schema assumes. A task that says to roll out or migrate an existing field is not complete with an expand-only schema change unless it explicitly scopes itself to the expansion phase; it still needs a separate, safe backfill step. [strong_migrations: backfilling data]
- **Unbatched backfill** — a backfill that updates every row in one statement or inside the schema-altering transaction, locking the table for the duration. [strong_migrations: backfilling data]

## Index creation (the migration adds or changes an index)

- **CREATE INDEX without CONCURRENTLY** — building an index on a production table while holding a write lock; CONCURRENTLY builds without locking out writes — but cannot run inside a transaction-wrapped migration, and a failed concurrent build leaves an invalid index to drop/rebuild. [PostgreSQL: CREATE INDEX; strong_migrations: adding an index non-concurrently]
- **Duplicate index** — a new index equivalent to an existing one (same columns, operator class, expression, predicate). [PostgreSQL wiki: duplicate indexes]
- **Missing FK index** — a foreign key does not automatically index the referencing columns; deletes/updates on the referenced table then scan the referencing table. [PostgreSQL: ddl-constraints]

## Multi-phase safety (the migration must coordinate with a deploy)

- **Renaming without updating references** — renaming a column/table/enum value while callers (ORM, raw SQL, views) still use the old name; renames need an expand-contract path. [strong_migrations: renaming a column / table / enum value]
- **Schema ahead of code** — a change that breaks the currently running code (deploy code first, then migrate). [Fowler: ParallelChange]
- **Code ahead of schema** — code that assumes a column/table the migration has not added yet. [Fowler: ParallelChange]
- **No deploy-boundary handling** — a change that assumes an atomic cutover; during a rolling deploy, old code and new schema coexist and crash. [Fowler: ParallelChange (expand → migrate → contract)]
- **Missing feature flag** — no runtime switch to bridge mixed old/new code, when the rollout needs one. [Fowler: ParallelChange]
