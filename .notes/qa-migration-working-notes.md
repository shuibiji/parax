# QA Audit Working Note

> Status: the gstack QA/Browse/Ship/test audit and the current ParaX mechanism audit closed on 2026-08-25. No QA production code is authorized or implemented.

The earlier browser-only ParaX draft in this file was invalid. It has been removed rather than patched. Verified facts and the single replacement proposal now live in:

- `.notes/gstack-qa-complete-audit.md` — full upstream business/runtime/test facts and verified weaknesses;
- `.notes/browser-design-alignment-audit.md` — completed local Browser/Design contract and verification evidence;
- `.notes/parax-qa-interface-audit.md` — current ParaX Plan/CASE/Browser/Design/TDD/checklist/TODO/Review/Ship facts;
- `.notes/qa-gap-matrix.md` — business-action mapping after Browser/Design alignment;
- `.notes/qa-implementation-plan.md` — unapproved scope-aware proposal.

The controlling conclusion is simple: gstack QA is intentionally browser-only, while ParaX must select the real executable boundary. Browser is valid for browser-observable behavior only. Pure backend, worker, CLI, library, migration, and mixed scopes require their own real boundary; no safe boundary remains UNVERIFIED.

The shared Browser defects found during the audit are now closed before QA implementation: the default Profile is global with explicit override, project daemon/log state remains isolated, disk Browser `session.json` is gone, metadata/content/Cookie/handoff/log/screenshot defenses are present, explicit setup probe/install/re-probe is wired, and generated Design commands write only to the bounded project `design-audits` subtree. QA now treats Browser and Design as verified dependencies instead of implementing or redefining them.

The proposal remains pending explicit user approval. Until approval, do not add QA Skills, resolvers, artifacts, tests, generated products, or Ship/Review wiring.
