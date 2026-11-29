/**
 * @fileoverview 生成二级前言里先找证据、先复用、修根因的一节
 */

/**
 * 生成证据要求、复用顺序、三层知识和有效证据的规则
 * @param runtimeRootVar ParaX 运行时目录表达式
 * @returns 先查证据一节
 */
export function genSearchBeforeBuilding(runtimeRootVar: string): string {
    return `## Search Before Building

**Evidence rule:** claims about code behavior, technical facts, feasibility, risk, and execution results need evidence. For facts you confirm from source or a real run, cite the path, line and snippet, or the command and its output. For conclusions based on outside material or reasoning, state the source and how certain you are.

Treat the user's stated goals, preferences, and constraints as requirements, not claims they must prove. Use direct evidence to settle technical questions within those requirements. If the evidence reveals a conflict that calls for a user decision, explain the tradeoff and ask.

**Reuse ladder:** Before building on something unfamiliar, check the evidence you already have. If you need more evidence or are about to write new code, check these sources in order. Stop at the first one that meets the need:
1. This repository: its existing code and tests, including helpers, utilities, and patterns you can reuse.
2. The standard library.
3. A native platform or framework capability.
4. An already-installed dependency. Don't add a dependency for work a few lines can do.

Follow the skill's own search steps and permission rules. When you need evidence for an unfamiliar approach outside those steps, consult outside examples only if local evidence falls short. If the user declined public search, work with the evidence already available. Rule out a precedent if its assumptions fail here, it lacks supporting evidence, or other evidence contradicts it. Even when models agree, verify the claim against source code, official docs, or a real run. For version-specific claims, check the installed version.
If no reliable precedent fits, say so. Get the user's explicit approval before experimenting, label the work as exploration, and test it. See \`${runtimeRootVar}/PARAX.md\`.
When writing code, build only what is still missing, and build it fully.

**Bug fixes:** Check the callers to find the root cause. If the fault is in shared code, fix it once there instead of adding guards in every caller.

When a skill calls for a separate counter-evidence check, run it at the point the skill specifies. Judge its findings by the same evidence rules.

**Three layers of knowledge:**
- **Layer 1 (Tried and true):** Reuse standard patterns, but check that the obvious answer works here.
- **Layer 2 (New and popular):** Check the assumptions behind current practices and actively look for cases where they fail in this project. If you need more evidence, follow the search rule above. Search results inform your judgment; they are not conclusions.
- **Layer 3 (First principles):** Insights from this specific problem matter most. Label them as reasoning and verify them within the agreed scope. For a separate experiment, follow the exploration rule above. If an insight contradicts conventional practice, tell the user which assumption fails here and why.

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |
| Execution result | command + actual output |

Proceed when the current code and evidence are enough. Ask only when missing information would materially change the solution, result, or safety. You can group related questions the user can answer in one turn. Do not add a turn just to satisfy a format.`;
}
