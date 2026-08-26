/**
 * @fileoverview 构建计划反证检查和不可用时的继续规则
 */

import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./gen-planning-voice-protocol.ts";

// 三个反证方向和证据记录规则
const AXES_AND_EVIDENCE = `### 3.3 The three falsification axes

| Axis | Challenge | Evidence type needed |
|------|-----------|---------------------|
| **A: Wrong direction** | The problem is real but this approach won't solve it. Bottleneck is elsewhere, a simpler path exists, or the proposed mechanism doesn't address the root cause. | Code paths, runtime measurements, existing implementations |
| **B: Wrong timing** | The thing is right but should not be done now. A dependency is not ready, a higher-priority item blocks it, or upstream changes would invalidate the result. | Dependency status, merge-base checks, git log of related changes |
| **C: Blind spots** | The approach has a failure mode the plan does not address. If this goes wrong: how, what breaks, is it visible or silent? | Failure path tracing, error handling analysis, blast radius check |

### 3.4 Evidence table

Every axis that was checked MUST produce a row:

\`\`\`
| Axis | Claim | Evidence type | Source (command / file:line) | Observed | Interpretation | Counter-interpretation |
|------|-------|--------------|------------------------------|----------|---------------|----------------------|
| A    | ...   | repo / runtime / user | exact command or path | actual output | what this tells us | what else it could mean |
\`\`\`

Rules:
- "No evidence found" is NOT positive evidence. Falsification can use absence; survival CANNOT.
- A SURVIVED claim needs: >=1 falsifier attempted and failed, AND >=1 positive source supporting it.
- Claims needing user knowledge → tag UNVERIFIABLE, become premise questions in Step 5.
- A material evidence tension is one issue, not two. If the positive source and the strongest
  counter-interpretation support different decisions and repository evidence cannot resolve the
  deciding condition, ask one AskUserQuestion. Present the conflict in this shape:
  \`Support: ...\` · \`Counter-evidence: ...\` · \`Deciding condition: ...\` · \`Recommendation: ...\`.
  Do not ask once for the supporting side and again for the counter side. If the deciding condition
  is already answered by code, runtime evidence, or the user's prior words, resolve it without a
  question and write the result into the applicable Plan sections.`;

// Claude 宿主无法完成反证检查时的继续规则
const CLAUDE_UNAVAILABLE = `If the falsification pass recorded \`source: unavailable\`: do NOT silently proceed.
Present this to the user via AskUserQuestion: "The falsification pass could not run — neither the
Claude subagent nor Codex returned usable evidence. This is unusual. The plan can proceed
unverified, but downstream reviews will flag the missing gate. Continue unverified, or retry?"
- User accepts → proceed to Step 5. Draft an \`## Unverified — Gate Not Run\` section for Step 6.2.
- User retries → rerun the pass once. If it still fails, ask again and note the second failure.
- User stops → clean up, no trace.`;

// Codex 宿主无法完成反证检查时的继续规则
const CODEX_UNAVAILABLE = `If the single-host falsification check could not complete: do NOT silently proceed.
Present this to the user via AskUserQuestion: "The falsification check could not run in this Codex
session. [external-claude-unavailable] means no cross-model fallback is available. The plan can
proceed unverified, but downstream reviews will flag the missing check. Continue unverified, or
retry?"
- User accepts → proceed to Step 5. Draft an \`## Unverified — Gate Not Run\` section for Step 6.2,
  recording both the check failure and unavailable external voice.
- User retries → repeat the single-host check once. If it still fails, ask again and note the second failure.
- User stops → clean up, no trace.`;

/**
 * 生成 Plan 阶段的独立反证检查规则
 *
 * 由 plan Skill 在形成推荐方案前消费
 * @param ctx 构建上下文
 * @returns 当前宿主的反证检查规则
 */
export function genPlanFalsificationGate(ctx: BuildContext): string {
    const isCodex = (ctx.hostName ?? "claude") === "codex";
    const who = isCodex
        ? `this Codex host, as an explicitly degraded single-host review. Keep
\`[external-claude-unavailable]\` and \`Cross-model: N/A\` visible`
        : `a fresh Claude subagent first and Codex second when available. The authoring
context does not grade its own evidence`;
    const failure = isCodex
        ? `If the inline check cannot complete, retain \`source: unavailable\` and proceed to Step 4.`
        : `**Both fail** — Tag \`[outside-voices-unavailable]\`. Record \`source: unavailable\`. Proceed to Step 4; the unavailable handling there decides whether to continue or retry.`;
    const independence = isCodex
        ? `This host grades the evidence only because the external model is unavailable. Keep the
downgrade visible and leave the final decision with the user.`
        : `The plan-authoring context MUST NOT grade its own evidence. Only returned outside-voice
findings count as independent evidence.`;

    return `## Step 3 — Falsification Gate

**Posture:** the requirement is wrong until proven otherwise.
**Who runs this:** ${who}.
**User interaction:** none, unless this step finds something or no review can run.

### 3.1 Assemble the evidence packet

Collect everything the falsification pass needs into a structured brief:

1. The user's motivation answers from Step 2.3, verbatim.
2. Code evidence from Step 1: relevant files, call chains, existing patterns, project conventions.
3. Git evidence: related commits and recent changes in the affected area.
4. Runtime measurements when applicable: file counts, timing, and resource usage.

Write the brief to a temporary evidence file and read it back in full. It becomes the complete
common-base evidence for both outside voices. Keep the plan author's conclusions out of that marked
base block; the contextual Codex prompt adds them only in its labeled context section.

### 3.2 Run the falsification pass

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, "plan-falsification")}

${failure}

${AXES_AND_EVIDENCE}
- ${independence}`;
}

/**
 * 生成 Plan 反证检查不可用时的用户决策规则
 *
 * 由 plan Skill 在反证检查未返回可用证据时消费
 * @param ctx 构建上下文
 * @returns 当前宿主的不可用处理规则
 */
export function genPlanGateUnavailable(ctx: BuildContext): string {
    return (ctx.hostName ?? "claude") === "codex"
        ? CODEX_UNAVAILABLE
        : CLAUDE_UNAVAILABLE;
}
