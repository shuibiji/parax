# Performance Checklist

applies-to: write-time — the plan touches backend or frontend;
review-time — SCOPE_BACKEND=true OR SCOPE_FRONTEND=true

Check the actual input size, frequency, and cost. Cite `file:line`, explain the
impact, and suggest a compatible alternative. A library name, absent cache API,
or code length alone is not evidence of a performance defect.

- **N+1 / repeated data access in a loop** — a query or data/resource access per item where one batched access suffices; per-field resolution instead of batching. [CWE-1073]
- **Query and sort indexes** — new WHERE, JOIN, or ORDER BY access patterns lack a suitable index for the actual query and data size; inspect schema and migration definitions, including composite and foreign-key access. [PostgreSQL: Indexes]
- **Inefficient algorithmic complexity** — O(n²) nested loops, linear scan inside a loop where a hash/set lookup fits. [CWE-407]
- **Redundant computation** — the same expensive, deterministic work re-done (re-reading the same file/config in a loop, recomputing an invariant result) where hoisting or memoizing is the obvious fix. [CWE-1176]
- **Unbounded resource growth** — a cache/collection/queue with no size or TTL limit; unbounded recursion; a task/request spawned per input item with no concurrency cap. [CWE-400]
- **Unbounded result set** — a query, list endpoint, or read that materializes an unbounded input/result in memory, with no limit, pagination, or streaming. [CWE-770]
- **Blocking in an async context** — synchronous I/O, sleep, or CPU-heavy work on an event-loop/async path stalls every other request. [Node.js: Don't Block the Event Loop]
- **Sequential awaits that could be parallel** — independent async operations awaited one-by-one (a request waterfall) where concurrent composition fits. [MDN: Promise concurrency]

## Frontend load and rendering

- **Dependency and asset cost** — new packages, broad imports, images, and fonts add avoidable delivered bytes; inspect the actual build or a provable import path and route-level code splitting. [web.dev: Reduce JavaScript payloads; Code splitting]
- **Request waterfalls** — independent route or component requests wait sequentially without a dependency that requires it. [web.dev: Network dependency tree]
- **Repeated rendering or expensive work** — unstable values or repeated calculations cause material extra work under the actual framework; caching or memoization needs a demonstrated benefit. [web.dev: Rendering performance]
- **Layout and loading** — repeated layout reads and writes force layout work, or offscreen assets block useful loading where deferred loading is appropriate. [web.dev: Avoid layout thrashing; Lazy loading]
