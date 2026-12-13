# CLAUDE.md

## Karpathy Inspired

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- For code outside your task scope, don't touch unrelated dead code unless authorized.

When cleaning up orphans within your authorized task scope:
- Remove imports, variables, functions, parameters, tests, or files that become unused or are confirmed orphans under the current contract and refactor rules.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---

## 5. Code and Comment Style

These rules are about readability only. Do not change behavior, output, or test coverage while applying them. Read the whole file before editing it, then run the relevant tests.

### 5.1 Language

- Write comments in clear, natural Chinese. Avoid translated-sounding phrases, unnecessary jargon, and change-history narration.
- Keep code, scripts, test names, logs, errors, assertion messages, fixed output, and generator-authored static text in English.
- Chinese executable strings are allowed only for real Chinese input, localization content, or language-preservation tests.
- Keep fixed Markdown headings, JSON/JSONL keys, status values, and other machine-readable structures in English. User-authored content follows the user's language.

### 5.2 Comments

- Give every source and test file one short `@fileoverview` that states its purpose.
- Start each function comment with one short Chinese summary and no ending punctuation. Add one `@param` for each parameter; omit `@param` when the function has none.
- For generators, also state the generation stage, consumer, and purpose when they are not obvious from the signature. Use the same JSDoc shape as any other function.
- Add background only when it is needed to understand the behavior. Do not restate what the code already says.

```ts
/**
 * @fileoverview 说明文件作用
 */

/**
 * 生成评审阶段使用的提问规则
 * @param consumer 使用这段规则的模块名称
 */
```

- Use one short `// 中文说明` for a constant, local variable, or important step. Use multiline JSDoc for exported APIs or context that genuinely needs more explanation.
- Place each `//` comment on its own line directly above the declaration, field, or statement it describes. Never put a comment to the right of code.
- Do not use one-line JSDoc such as `/** 说明 */`.
- Do not stack lines of `//` comments, add separator-bar comments, or record dates, investigation steps, and fix history.
- Short summaries and single-line comments have no ending punctuation. Longer business explanations may use normal punctuation.
- Comment test helpers like ordinary functions. Test names stay in English and describe the scenario directly. Do not add comments that merely repeat an obvious assertion.

### 5.3 Code Style

- Always use braces for `if`, `else`, `for`, `while`, and similar control flow. Put the body on its own lines; do not use single-line shorthand.
- When the IDE reports `Import can be shortened`, use the shortest valid import path supported by the project.
- Limit style-only changes to the code they directly affect. Do not refactor neighboring behavior while cleaning up style.
