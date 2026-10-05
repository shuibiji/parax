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
        expect(claudeReview).toContain("codex exec");
        expect(claudeReview).toContain("dispatch one fresh Claude subagent with the Agent tool");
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

    test("ship dispatches and waits on Codex while preserving the Claude protocol", () => {
        expect(genShipSubagentProtocol(CLAUDE_CONTEXT, "coverage-dispatch"))
            .toContain('subagent_type: "general-purpose"');
        expect(genShipSubagentProtocol(CLAUDE_CONTEXT, "coverage-collect")).toBe("");
        for (const fragment of ["coverage-dispatch", "coverage-collect", "completion-dispatch", "completion-collect"]) {
            const value = genShipSubagentProtocol(CODEX_CONTEXT, fragment);
            expect(value, fragment).toContain(
                fragment.endsWith("dispatch") ? "spawn_agent" : "wait_agent",
            );
        }
        expect(genShipSubagentProtocol(CODEX_CONTEXT, "completion-standalone"))
            .toContain("do **not** call `spawn_agent`");
    });

    test("review checklists and implementation parallelism follow the target host", () => {
        const checklist = genReviewParallelChecklists("review", "codex");
        expect(checklist).toContain("spawn_agent");
        expect(checklist).toContain("wait_agent");
        expect(checklist).toContain("fork_context: false");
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
        expect(occurrences(out, "fork_context: false")).toBeGreaterThanOrEqual(2);
        for (const id of ["COVERAGE_AGENT_ID", "PLAN_AUDIT_AGENT_ID"]) {
            expect(out, id).toContain(`targets: [${id}]`);
        }
    });

    test("review waits for every parallel checklist before merging", () => {
        const out = skill("review");
        expect(out).toContain("### Selection (rules, no script)");
        expect(out).toContain("spawn_agent");
        expect(out).toContain("wait_agent");
        expect(out).toContain("fork_context: false");
        const checklistWait = out.indexOf(
            "After dispatching every LOADed checklist agent, call `wait_agent`",
        );
        const checklistMerge = out.indexOf("### Merge findings");
        expect(checklistWait).toBeGreaterThan(-1);
        expect(checklistWait).toBeLessThan(checklistMerge);
        const gapWait = out.indexOf("targets: [GAP_SWEEP_AGENT_ID]");
        const gapMerge = out.indexOf(
            "Merge its findings into the findings list before Fix-First",
        );
        expect(gapWait).toBeGreaterThan(-1);
        expect(gapWait).toBeLessThan(gapMerge);
        expect(getHostConfig("codex").suppressedResolvers)
            .not.toContain("REVIEW_PARALLEL_CHECKLISTS");
    });

    test("review-chain skills avoid substituting local Codex for external review", () => {
        const planReview = skill("plan-review");
        expect(planReview).toContain("Run fresh Claude first in the foreground");
        expect(planReview).toContain("parax-plan-review-voices.ts high codex");
        expect(planReview).toContain("synchronously in one foreground shell command without a host timeout");
        expect(planReview.replace(/\s+/g, " ")).toContain(
            "The shell command itself is the only wait path",
        );
        expect(planReview).toContain("never starts Codex as its own Outside Voice");
        expect(planReview).not.toContain("TaskOutput");
        expect(planReview).not.toContain("[external-claude-unavailable]");
        expect(planReview).not.toContain("single-host review");
        expect(planReview).not.toContain("spawn_agent");

        for (const name of ["plan-eng-review", "plan-case", "autoplan"]) {
            const out = skill(name);
            expect(out, name).toContain("[external-claude-unavailable]");
            expect(out, name).toContain("Cross-model: N/A");
            expect(out, name).toContain("single-host review");
            expect(out, name).not.toContain("spawn_agent");
        }
        const autoplan = skill("autoplan");
        expect(autoplan).not.toContain("both voices");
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
