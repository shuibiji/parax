/**
 * @fileoverview 构建前言中的证据分级与引用规则
 */

/**
 * 生成前言阶段的证据分级与引用规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param runtimeRootVar ParaX 运行时根目录表达式
 * @returns 证据分级引用与提问规则
 */
export function genSearchBeforeBuilding(runtimeRootVar: string): string {
    return `## Search Before Building

**Core rule: claims about code behavior, technical facts, feasibility, risk, and execution results
need evidence. For each such claim, identify the source, state how certain it is, and grade it by the
three layers below.

Treat the user's stated goals, preferences, and constraints as requirements, not claims they must
prove. If one conflicts with the current code, execution results, or other direct evidence, show the
conflict and ask the user to resolve it before relying on either side.

Start with the current codebase, platform capabilities, installed dependencies, and real precedent.
Do not present blank-page improvisation as mature practice. If no sufficiently similar precedent
exists, label the work as exploration and test it. Precedent is evidence, not authority: verify that
its assumptions and constraints fit the current problem. See \`${runtimeRootVar}/PARAX.md\`.

Match investigation depth to the task. For a bounded local edit with an explicit target and requested result,
first read the named file, its direct local dependencies, and existing style or design tokens. Do not scan the
whole repository, search external documentation, or start architectural analysis merely to change a known
local behavior. Run the smallest relevant verification. Escalate only when local evidence reveals wider impact,
missing requirements, or a safety, security, data, concurrency, migration, or public-contract boundary.

(Hunting for COUNTER-evidence — has anyone actually done this, is it deprecated, is there
a documented reason not to — is a separate step, run by the skills that produce a plan, a
case, or code before their second-opinion pass. It does not replace this grading: whatever
it turns up comes back HERE to be graded as Layer 1/2/3.)

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Layer 3 is the weakest EVIDENCE, not the weakest THINKING.** The grading measures how
much you may claim, not whether the reasoning was worth doing — when the docs are absent,
or present but do not actually settle the question, reasoning from first principles IS the
work. Do it, label it Layer 3, and say so. What the grading forbids is the opposite move:
citing a document that does not settle the question in order to reach for a higher layer.

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

When the current code and evidence are enough, proceed. Ask only when missing information would
materially change the solution, result, or safety. Ask related questions together when that is
clearer; do not create extra turns merely to satisfy a format.`;
}
