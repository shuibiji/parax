# Engineering Judgment Checklist

applies-to: always

Beyond defect-hunting: the solution-level review dimensions from Google's review
standard. Especially relevant for AI-written code, which often works but fits
poorly. For each item that applies, cite `file:line`.

- **Wrong direction / over-engineering** — does the change solve the right problem, and does it belong here; is the code more generic than it needs to be, or is functionality added that is not presently needed (solution level only — construct-level speculative generality belongs to the maintainability checklist). [Google: Design, Complexity]
- **Inconsistent with the project** — does it integrate with the codebase's existing patterns, conventions, and structure (not just "works in isolation"). [Google: Design, Consistency]
- **Misleading name** — a name that does not communicate what the item is or does, or that contradicts its actual behavior. [Google: Naming]
- **Comment accuracy and usefulness** — follow the project's comment conventions; explain non-obvious intent where needed. Check misleading explanations, parameter lists, diagrams, and TODO/FIXME notes for work already completed. [Google: Comments]
- **Documentation drift** — the change alters how users build, test, call, or release the software, but documentation and examples still describe the old contract. [Google: Documentation]
- **Reuse missed** — an existing utility/helper reinvented; code added here that belongs in a shared library. [Google: Design]

Keep the implementation simple and the confirmed requirement complete at the same time.
Necessary tests, error paths, and boundary handling remain part of the work. Reuse and
abstraction need a real purpose; more lines alone are not a defect. Report engineering
findings under the ordinary `engineering` checklist. [Google: Design; Complexity]
