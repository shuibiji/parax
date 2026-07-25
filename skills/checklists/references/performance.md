# Performance Checklist

applies-to: write-time — the plan touches backend or frontend;
review-time — SCOPE_BACKEND=true OR SCOPE_FRONTEND=true

Efficiency defects, language-agnostic. For each item that applies to the diff,
cite `file:line`. Skip items the diff does not touch.

- **N+1 / repeated data access in a loop** — a query or data/resource access per item where one batched access suffices; per-field resolution instead of batching. [CWE-1073]
- **Inefficient algorithmic complexity** — O(n²) nested loops, linear scan inside a loop where a hash/set lookup fits. [CWE-407]
- **Redundant computation** — the same expensive, deterministic work re-done (re-reading the same file/config in a loop, recomputing an invariant result) where hoisting or memoizing is the obvious fix. [CWE-1176]
- **Unbounded resource growth** — a cache/collection/queue with no size or TTL limit; unbounded recursion; a task/request spawned per input item with no concurrency cap. [CWE-400]
- **Unbounded result set** — a query, list endpoint, or read that materializes an unbounded input/result in memory, with no limit, pagination, or streaming. [CWE-770]
- **Blocking in an async context** — synchronous I/O, sleep, or CPU-heavy work on an event-loop/async path stalls every other request. [Node.js: Don't Block the Event Loop]
- **Sequential awaits that could be parallel** — independent async operations awaited one-by-one (a request waterfall) where concurrent composition fits. [MDN: Promise concurrency]
