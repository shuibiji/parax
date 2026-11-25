/**
 * @fileoverview 验证 Codex 生成技能使用宿主原生协议和安全接线
 */
import {describe, expect, test} from "bun:test";
import {getHostConfig} from "../hosts";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genImplementationParallelismAdvisory} from "../scripts/resolvers/gen-implementation-parallelism-advisory.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";
import {genShipSubagentProtocol} from "../scripts/resolvers/gen-ship-subagent-protocol.ts";
import type {BuildContext} from "../scripts/resolvers";
import {
    claudeAgentSyntaxViolations,
    generatedCodexSkillDocuments,
} from "./helpers/codex-agent-contract.ts";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const DOCUMENTS = generatedCodexSkillDocuments(ROOT);
const CLAUDE_CONTEXT: BuildContext = {
    skillName: "review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    explainLevel: "default",
    hostName: "claude",
};
const CODEX_CONTEXT: BuildContext = {...CLAUDE_CONTEXT, hostName: "codex"};

/**
 * 读取指定 Codex Skill 的生成正文
 * @param name Skill 名称
 * @returns Skill 正文
 */
function skill(name: string): string {
    const document = DOCUMENTS.find((item) => item.skill === name);
    if (!document) {
        throw new Error(`missing generated Codex skill: ${name}`);
    }
    return document.body;
}

/**
 * 统计短语在正文中的出现次数
 * @param body 待检查正文
 * @param phrase 目标短语
 * @returns 出现次数
 */
function occurrences(body: string, phrase: string): number {
    return body.split(phrase).length - 1;
}

describe("host-aware agent resolvers", () => {
    test("Plan independent review runs only on the Claude host with one Claude fallback", () => {
        const claudeReview = genPlanIndependentReview(CLAUDE_CONTEXT);
        expect(claudeReview).toContain('parax-codex.ts" run review high');
        expect(claudeReview.replace(/\s+/g, " ")).toContain("dispatch one fresh Claude subagent with the Agent tool");
        expect(claudeReview).toContain("Keep at most one usable result");
        expect(genPlanIndependentReview(CODEX_CONTEXT)).toBe("");

        const claudeSetup = genAutoplanVoiceRules(CLAUDE_CONTEXT, "setup");
        expect(claudeSetup).toContain("Keep the Claude subagent only");
        expect(claudeSetup).toContain("blind-Agent/contextual-Codex participants");
        const codexSetup = genAutoplanVoiceRules(CODEX_CONTEXT, "setup");
        expect(codexSetup).toContain("single-host review");
        expect(codexSetup).toContain("Cross-model: N/A");
        expect(codexSetup).not.toContain("blind-Agent/contextual-Codex participants");
    });

    test("review checklists and implementation parallelism follow the target host", () => {
        expect(genReviewParallelChecklists("review", "codex")).toBe("");
        expect(genImplementationParallelismAdvisory(CLAUDE_CONTEXT))
            .toContain('isolation: "worktree"');
        expect(genImplementationParallelismAdvisory(CODEX_CONTEXT))
            .toContain("separate git worktrees or parallel workspaces");
    });

    test("fragment resolvers reject missing and unknown fragment names", () => {
        expect(() => genAutoplanVoiceRules(CODEX_CONTEXT)).toThrow(
            "AUTOPLAN_VOICE_RULES requires a fragment name",
        );
        expect(() => genAutoplanVoiceRules(CODEX_CONTEXT, "missing")).toThrow(
            'unknown AUTOPLAN_VOICE_RULES fragment "missing"',
        );
        expect(() => genShipSubagentProtocol(CODEX_CONTEXT)).toThrow(
            "SHIP_SUBAGENT_PROTOCOL requires a fragment name",
        );
        expect(() => genShipSubagentProtocol(CODEX_CONTEXT, "missing")).toThrow(
            'unknown SHIP_SUBAGENT_PROTOCOL fragment "missing"',
        );
    });
});

describe("Codex generated skills use the native agent protocol", () => {
    test("automatically checks all 27 supported Codex skills", () => {
        expect(DOCUMENTS).toHaveLength(27);
        expect(DOCUMENTS.map(({skill}) => skill)).toContain("case-review");
        const violations = DOCUMENTS.flatMap((document) =>
            claudeAgentSyntaxViolations(document.body).map((violation) => ({
                skill: document.skill,
                ...violation,
            })),
        );
        expect(violations).toEqual([]);
    });

    test("uses the Codex model family instead of the Claude behavior patch", () => {
        expect((getHostConfig("codex") as {defaultModel?: string}).defaultModel).toBe("gpt");
        for (const document of DOCUMENTS) {
            expect(document.body, document.skill)
                .not.toContain("## Model-Specific Behavioral Patch (claude)");
        }
    });

    test("generates the Codex safety skills with real Hook activation", () => {
        expect(DOCUMENTS.map(({skill}) => skill)).toEqual(expect.arrayContaining([
            "careful",
            "freeze",
            "unfreeze",
        ]));
        const careful = skill("careful");
        const freeze = skill("freeze");
        const unfreeze = skill("unfreeze");
        expect(careful).toContain("parax-codex-safety.ts careful-enable");
        expect(careful).toContain("one-time approval token");
        expect(freeze).toContain("hosts/codex/hooks/safety-hook");
        expect(freeze).toContain("PreToolUse(apply_patch)");
        expect(freeze).toContain('parax-freeze.ts" activate');
        expect(freeze).toContain("hookSpecificOutput.additionalContext");
        expect(freeze).not.toContain("Otherwise use AskUserQuestion");
        expect(unfreeze).toContain("hosts/codex/hooks/safety-hook");
        expect(unfreeze).toContain("$parax-freeze");
        for (const document of [careful, freeze, unfreeze]) {
            expect(document).not.toContain("Claude Code only");
            expect(document).not.toContain("hosts/claude/hooks");
            expect(document).not.toContain("hooks/hooks.json");
        }
    });

    test("Agent Skills standard names are not treated as Claude tool calls", () => {
        expect(claudeAgentSyntaxViolations([
            "Follows the Agent Skills standard.",
            "See agentskills.io/specification.",
        ].join("\n"))).toEqual([]);
    });

    test("detects every forbidden Claude parameter", () => {
        const bad = [
            "Use the Agent tool.",
            '`subagent_type: "general-purpose"`',
            '`agent_type: "general-purpose"`',
            '`isolation: "worktree"`',
            "Set run_in_background to false.",
            "Do not call an Agent here.",
            "Use a Claude sub-agent.",
        ];
        const found = bad.flatMap((line) => claudeAgentSyntaxViolations(line));
        expect(found.map((item) => item.kind).sort()).toEqual([
            "agent-tool",
            "subagent-type",
            "agent-type",
            "worktree-isolation",
            "background-parameter",
            "call-agent",
            "claude-subagent",
        ].sort());
    });

    test("ship dispatches and waits for both independent audits with fresh context", () => {
        const out = skill("ship");
        expect(occurrences(out, "spawn_agent")).toBeGreaterThanOrEqual(2);
        expect(occurrences(out, "wait_agent")).toBeGreaterThanOrEqual(2);
        expect(occurrences(out, 'fork_turns: "none"')).toBeGreaterThanOrEqual(2);
        for (const task of ["COVERAGE_AGENT_TASK", "PLAN_AUDIT_AGENT_TASK"]) {
            expect(out, task).toContain(`\`Sender\` matches \`${task}\``);
        }
    });

    test("review has no checklist round, simplification check or gap sweep on Codex", () => {
        const out = skill("review");
        for (const marker of ["### Selection (rules, no script)", "### Merge findings", "### Gap sweep (conditional)", "simplification.md"]) {
            expect(out, marker).not.toContain(marker);
        }
    });

    test("review-chain skills avoid substituting local Codex for external review", () => {
        expect(skill("plan-review")).toContain("On the Codex host use `outsideVoice:null`");
        expect(skill("plan-eng-review")).toContain("Codex proceeds to Required Outputs without a single outside opinion or record");
        for (const name of ["plan-review", "plan-eng-review"]) {
            expect(skill(name)).not.toContain("parax-plan-review-voices.ts");
        }
        expect(skill("plan-review").split("spawn_agent")).toHaveLength(2);
        expect(skill("plan-review")).toMatch(/### Spec Review\s+After the first strict readback, dispatch one reviewer with `spawn_agent`/);
        expect(skill("plan-eng-review")).not.toContain("spawn_agent");
        for (const name of ["plan-case-review", "autoplan"]) {
            const out = skill(name);
            expect(out, name).toContain("[external-claude-unavailable]");
            expect(out, name).toContain("Cross-model: N/A");
            expect(out, name).toContain("single-host review");
            expect(out, name).not.toContain("spawn_agent");
        }
        const autoplan = skill("autoplan");
        expect(autoplan).toContain("this host has only the single-host review");
        expect(autoplan).not.toContain("blind-Agent/contextual-Codex participants");
        expect(autoplan).toContain("Intake → cross-model availability");
    });

    test("plan goes from premises to alternatives without an independent review", () => {
        const out = skill("plan");
        const premise = "## Phase 3: Premise Challenge";
        const alternatives = "## Phase 4: Alternatives Generation";
        expect(occurrences(out, premise)).toBe(1);
        expect(occurrences(out, alternatives)).toBe(1);
        expect(out.indexOf(premise)).toBeLessThan(out.indexOf(alternatives));
        expect(out).not.toContain("## Independent Review (optional)");
        expect(out).not.toContain("SECOND OPINION (Codex):");
    });

    test("plan engineering review uses host-neutral workspace guidance", () => {
        const out = skill("plan-eng-review");
        expect(out).toContain("separate git worktrees or parallel workspaces");
        expect(out).not.toContain('isolation: "worktree"');
    });
});
