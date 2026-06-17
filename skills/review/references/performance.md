# Performance Checklist

applies-to: always

Efficiency defects, language-agnostic. For each item that applies to the diff,
cite `file:line`. Skip items the diff does not touch.

- **N+1 / repeated queries in a loop** — querying per item where one batched query suffices; query inside an iteration. [CWE-1049]
- **Inefficient algorithmic complexity** — O(n²) nested loops, linear scan inside a loop where a hash/set lookup fits. [CWE-407]
- **Redundant computation / no caching** — recomputing the same result, re-reading the same file/config in a loop, work that could be hoisted or memoized. [CWE-1176]
- **Unbounded resource consumption** — cache/collection/queue with no size or TTL limit; unbounded recursion. [CWE-400]
- **Missing index on filtered column** — query filtering/sorting on an unindexed column (when a database is involved). [CWE-1049]
