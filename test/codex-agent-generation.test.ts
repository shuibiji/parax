import {describe, expect, test} from "bun:test";
import {getHostConfig} from "../hosts/index.ts";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genImplementationParallelismAdvisory} from "../scripts/resolvers/gen-implementation-parallelism-advisory.ts";
import {
    genPlanFalsificationGate,
    genPlanGateUnavailable,
} from "../scripts/resolvers/gen-plan-falsification-gate.ts";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";
import {genShipSubagentProtocol} from "../scripts/resolvers/gen-ship-subagent-protocol.ts";
import type {BuildContext} from "../scripts/resolvers/index.ts";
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

function skill(name: string): string {
    const document = DOCUMENTS.find((item) => item.skill === name);
    if (!document) {
        throw new Error(`missing generated Codex skill: ${name}`);
    }
    return document.body;
}

function occurrences(body: string, phrase: string): number {
    return body.split(phrase).length - 1;
}

describe("宿主感知代理 resolver", () => {
    test("所有规划复核在 Claude 共用双声，在 Codex 明确 single-host", () => {
        const claudeGate = genPlanFalsificationGate(CLAUDE_CONTEXT);
        expect(claudeGate).toContain("Claude subagent (Agent tool, foreground)");
        expect(claudeGate).toContain("planning-voice-plan-falsification-blind-<unique>.md");
        expect(claudeGate).toContain("planning-voice-plan-falsification-contextual-<unique>.md");

        const codexGate = genPlanFalsificationGate(CODEX_CONTEXT);
        expect(codexGate).toContain("[external-claude-unavailable]");
        expect(codexGate).toContain("Cross-model: N/A");
        expect(codexGate).not.toContain("Agent tool");
        expect(genPlanGateUnavailable(CODEX_CONTEXT))
            .toContain("no cross-model fallback is available");

        const claudeSetup = genAutoplanVoiceRules(CLAUDE_CONTEXT, "setup");
        expect(claudeSetup).toContain("Keep the Claude subagent only");
        expect(claudeSetup).toContain("blind-Agent/contextual-Codex participants");
        const codexSetup = genAutoplanVoiceRules(CODEX_CONTEXT, "setup");
        expect(codexSetup).toContain("single-host review");
        expect(codexSetup).toContain("Cross-model: N/A");
        expect(codexSetup).not.toContain("blind-Agent/contextual-Codex participants");
    });

    test("ship 的 Codex 分支派发并等待，Claude 分支保持原协议", () => {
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

    test("review 清单和实现并行建议按宿主生成", () => {
        const checklist = genReviewParallelChecklists("review", "codex");
        expect(checklist).toContain("spawn_agent");
        expect(checklist).toContain("wait_agent");
        expect(checklist).toContain("fork_context: false");
        expect(genImplementationParallelismAdvisory(CLAUDE_CONTEXT))
            .toContain('isolation: "worktree"');
        expect(genImplementationParallelismAdvisory(CODEX_CONTEXT))
            .toContain("separate git worktrees or parallel workspaces");
    });

    test("带片段参数的 resolver 拒绝缺失或未知片段", () => {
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

describe("Codex 生成技能使用宿主原生代理协议", () => {
    test("automatically checks all 24 currently generated Codex skills", () => {
        expect(DOCUMENTS).toHaveLength(24);
        const violations = DOCUMENTS.flatMap((document) =>
            claudeAgentSyntaxViolations(document.body).map((violation) => ({
                skill: document.skill,
                ...violation,
            })),
        );
        expect(violations).toEqual([]);
    });

    test("Agent Skills 规范名称不会被误判成 Claude 工具调用", () => {
        expect(claudeAgentSyntaxViolations([
            "Follows the Agent Skills standard.",
            "See agentskills.io/specification.",
        ].join("\n"))).toEqual([]);
    });

    test("每一种禁止的 Claude 参数都能被检查发现", () => {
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

    test("ship 的两个独立审计会派发、等待，并使用新上下文", () => {
        const out = skill("ship");
        expect(occurrences(out, "spawn_agent")).toBeGreaterThanOrEqual(2);
        expect(occurrences(out, "wait_agent")).toBeGreaterThanOrEqual(2);
        expect(occurrences(out, "fork_context: false")).toBeGreaterThanOrEqual(2);
        for (const id of ["COVERAGE_AGENT_ID", "PLAN_AUDIT_AGENT_ID"]) {
            expect(out, id).toContain(`targets: [${id}]`);
        }
    });

    test("review 恢复并行清单，并在合并前等待所有结果", () => {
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

    test("五个规划技能明说外部 Claude 不可用，不拿本地 Codex 冒充", () => {
        for (const name of ["plan", "plan-review", "plan-eng-review", "plan-case", "autoplan"]) {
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

    test("plan 的宿主感知段只生成一份", () => {
        const out = skill("plan");
        expect(occurrences(out, "## Step 3 — Falsification Gate")).toBe(1);
        expect(occurrences(out, "### 3.3 The three falsification axes")).toBe(1);
        expect(occurrences(out, "### 3.4 Evidence table")).toBe(1);
    });

    test("plan-eng-review 只给宿主中立的并行工作区建议", () => {
        const out = skill("plan-eng-review");
        expect(out).toContain("separate git worktrees or parallel workspaces");
        expect(out).not.toContain('isolation: "worktree"');
    });
});
