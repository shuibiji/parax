# QA Audit Working Note

> Status: the gstack QA/Browse/Ship/test audit and the current ParaX mechanism audit closed on 2026-08-25. No QA production code is authorized or implemented.

The earlier browser-only ParaX draft in this file was invalid. It has been removed rather than patched. Verified facts and the single replacement proposal now live in:

- `.notes/gstack-qa-complete-audit.md` — full upstream business/runtime/test facts and verified weaknesses;
- `.notes/parax-qa-interface-audit.md` — current ParaX Plan/CASE/Browser/Design/TDD/checklist/TODO/Review/Ship facts and existing defects;
- `.notes/qa-gap-matrix.md` — business-action mapping;
- `.notes/qa-implementation-plan.md` — unapproved scope-aware proposal.

The controlling conclusion is simple: gstack QA is intentionally browser-only, while ParaX must select the real executable boundary. Browser is valid for browser-observable behavior only. Pure backend, worker, CLI, library, migration, and mixed scopes require their own real boundary; no safe boundary remains UNVERIFIED.

Two current ParaX defects were verified during the audit and are named in the interface audit: explicit setup copies Playwright but does not launch-probe/install Chromium, and the Browser URL/content boundary lacks cloud-metadata blocking and untrusted-page-content handling. They are not silently treated as existing capability.

The proposal remains pending explicit user approval. Until approval, do not add QA Skills, resolvers, artifacts, tests, generated products, or Ship/Review wiring.
