# Engineering Judgment Checklist

applies-to: always

Beyond defect-hunting: the engineering-quality dimensions every major review
standard checks. Especially relevant for AI-written code, which often works but
fits poorly. For each item that applies, cite `file:line`.

- **Wrong direction / over-engineering** — does the implementation solve the right problem; is it more complex than it needs to be; is functionality added that is not needed now. [Google: Design, Complexity]
- **Inconsistent with the project** — does it follow the codebase's existing patterns, conventions, and structure (not just "works in isolation"). [Google: Consistency; SmartBear; Microsoft]
- **Comment quality** — do comments explain *why*, not restate *what*; any filler/obvious comments that better code would obviate. [Google: Comments; Microsoft]
- **Documentation drift** — was relevant documentation/README updated to match the change. [Google: Documentation; Microsoft]
- **Reuse missed** — was an existing utility/helper reinvented; check adjacent files and shared modules before accepting new code. [Google: Design]
