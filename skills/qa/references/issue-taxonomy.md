# QA Issue Taxonomy

Use the narrowest label that describes the executed failure:

- `functional`: observable behavior or state differs from the requirement.
- `contract`: HTTP, RPC, CLI, or public API input/output contract differs.
- `data-integrity`: persisted data, migration result, ordering, or idempotency is wrong.
- `security`: authorization, confidentiality, integrity, unsafe target, or secret handling fails.
- `reliability`: retry, timeout, recovery, queue, or terminal-state behavior fails.
- `accessibility`: executed keyboard, semantic, focus, or assistive behavior fails.
- `visual`: an exact approved-target comparison exits FAIL.
- `performance`: an approved deterministic budget or benchmark fails. Do not use QA for load testing.
- `environment`: the required boundary cannot run in the selected environment. This is normally UNVERIFIED,
  not a product defect, unless the environment requirement itself was executed and failed.

Every issue names its execution record, assertion, expected result, actual result, impact, and evidence path.
Source inspection may explain a failure but never creates one without executable proof.

## Severity

- `critical`: blocks a core flow, loses data, or crashes the application.
- `high`: breaks a major function with no workaround.
- `medium`: affects use but has a workaround.
- `low`: a minor or cosmetic detail with little impact on use.
