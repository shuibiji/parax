# Maintainability Checklist

applies-to: always

Check the actual maintenance cost and project contract, using Fowler's refactoring
catalog. Cite the relevant code and explain what becomes harder or incorrect.
Apply the rules to the confirmed writing scope or actual review target.

- **Mixed responsibilities** — a function, class, or module combines responsibilities that must change independently or makes a concrete behavior difficult to follow. Length alone does not establish this. [Fowler: Long Method; Large Class]
- **Parameters and data clumps** — repeated groups of parameters or primitive values obscure a meaningful domain concept; use a suitable existing representation when it improves the actual call contract. [Fowler: Long Parameter List; Data Clumps; Primitive Obsession]
- **Primitive obsession / magic values** — thresholds, retry limits, URLs, ports, hostnames, or repeated configuration must be named or shared when their meaning, change coupling, or project conventions require it. Harmless repetition that aids reading is acceptable. [Fowler: Primitive Obsession; Duplicate Code]
- **String coupling** — an error message used as a query key or branch condition makes a wording change alter behavior. Check the actual producer and consumers. [Fowler: Primitive Obsession]
- **Duplicated behavior or setup** — repeated logic, configuration, test setup, or conditional chains must change together and are already causing divergence or unnecessary maintenance. Choose a helper or table only when it improves that concrete responsibility. [Fowler: Duplicate Code; Switch Statements]
- **Dead code** — unread variables, unused imports, functions without a production use, and commented-out code. Trace real callers, public interfaces, and framework registration before deciding; test-only calls do not establish production reachability, while test helpers are judged by their test callers. [Fowler: Dead Code; CWE-561; CWE-563]
- **No-op or derivable state** — redundant state or operations obscure the intended update or can diverge from their source. Harmless no-ops are suppressed. [CWE-1164]
- **Missing conditional side effects** — a branch omits required state, related records, logging, or events, or a log claims an action occurred when it was skipped. Verify each applicable success, error, and edge path. [CWE-670; Google: Functionality]
- **Coupling and message chains** — code reaches into another module's internals or depends on a chain of implementation details rather than its public contract. [Fowler: Feature Envy; Inappropriate Intimacy; Message Chains]
- **Unneeded generality** — an abstraction, extension point, or option has no confirmed consumer or requirement. Give the actual unnecessary structure and impact. [Fowler: Speculative Generality]

Return confirmed maintenance findings under the ordinary `maintainability` checklist.
A correction that removes code does not make this a completed simplification check.
