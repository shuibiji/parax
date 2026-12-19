<!-- AUTO-GENERATED from ship/sections/changelog.md.tmpl — do not edit directly -->
## Step 13: CHANGELOG (auto-generate)

1. Read `CHANGELOG.md` header to know the format. If the repo has no CHANGELOG.md,
   create one with a plain `# Changelog` header.

2. **First, enumerate every commit against the remote base merged in Step 3:**
   ```bash
   git log <comparison-ref>..HEAD --oneline
   ```
   Copy the full list. Count the commits. You will use this as a checklist.

3. **Read the full diff** to understand what each commit actually changed:
   ```bash
   git diff <comparison-ref>...HEAD
   ```

Include authorized pending changes and verified repairs from the scoped staged, unstaged, and untracked files that Step 15 will commit. Exclude unrelated work.

4. **Group commits by theme** before writing anything. Common themes:
   - New features / capabilities
   - Performance improvements
   - Bug fixes
   - Dead code removal / cleanup
   - Infrastructure / tooling / tests
   - Refactoring

5. **Write the CHANGELOG entry** covering ALL groups:
   - If existing CHANGELOG entries on the branch already cover some commits, replace
     them with one unified entry for the actual release version; update the existing same-version section without duplication
   - Categorize changes into applicable sections:
     - `### Added` — new features
     - `### Changed` — changes to existing functionality
     - `### Fixed` — bug fixes
     - `### Removed` — removed features
   - Write concise, descriptive bullet points
   - Insert after the file header, dated today
   - Format: `## [X.Y.Z] - YYYY-MM-DD`
   - **Voice:** Lead with what the user can now **do** that they couldn't before. Use
     plain language, not implementation details. Never mention internal tracking or
     contributor-facing details.

6. **Cross-check:** Compare your CHANGELOG entry against the commit list from step 2.
   Every substantive commit must map to at least one bullet point. Exclude release-only metadata from the bullets. Cover the authorized pending changes and verified repairs from step 3 as well. For N commits spanning K themes of substantive changes, reflect all K themes.

**Do NOT ask the user to describe changes.** Infer from the diff and commit history.

---
