/**
 * @fileoverview 汇总并校验 Skill 生产决策的行为覆盖证据
 */
import {existsSync, readFileSync} from "node:fs";
import {join, relative, resolve} from "node:path";
import * as ts from "typescript";
import {
    SKILL_BEHAVIOR_COVERAGE,
    type SkillBehaviorCoverage,
    type SkillBehaviorKind,
} from "./skill-behavior-registry.ts";
import {discoverProductionDecisionKeys} from "./skill-decision-discovery.ts";

const ROOT = join(import.meta.dir, "../..");
const BEHAVIORAL_EVIDENCE_KINDS = new Set<string>([
    "agent-e2e",
    "consumer-agent-e2e",
    "hook-integration",
    "cli-integration",
]);

/**
 * 已覆盖的生产决策及其行为证据
 */
export interface CoveredDecision {
    decision: string;
    status: "covered";
    evidenceKind: SkillBehaviorKind;
    testFile: string;
    testName: string;
    observable: string;
}

/**
 * 尚未覆盖的生产决策及其原因
 */
export interface MissingDecision {
    decision: string;
    status: "missing";
    reason: string;
}

/**
 * 生产决策的覆盖分类
 */
export type DecisionCoverage = CoveredDecision | MissingDecision;

/**
 * 创建已覆盖的决策记录
 * @param decision 生产决策标识
 * @param evidenceKind 行为证据类型
 * @param testFile 测试文件路径
 * @param testName 测试名称
 * @param observable 可观察结果
 * @returns 已覆盖的决策记录
 */
function covered(
    decision: string,
    evidenceKind: SkillBehaviorKind,
    testFile: string,
    testName: string,
    observable: string,
): CoveredDecision {
    return {decision, status: "covered", evidenceKind, testFile, testName, observable};
}

/**
 * 创建尚未覆盖的决策记录
 * @param decision 生产决策标识
 * @param reason 尚未覆盖的原因
 * @returns 尚未覆盖的决策记录
 */
function missing(decision: string, reason: string): MissingDecision {
    return {decision, status: "missing", reason};
}

/**
 * 查找路由决策对应的行为证据
 * @param decision 生产决策标识
 * @returns 匹配的行为证据
 */
function routeBehaviorEvidence(decision: string): SkillBehaviorCoverage | undefined {
    const match = /^route:([^:]+):(.+)$/.exec(decision);
    if (!match) {
        return undefined;
    }
    const [, skill, mode] = match;
    return SKILL_BEHAVIOR_COVERAGE.find((entry) => {
        if (entry.skill !== skill || entry.kind !== "agent-e2e") {
            return false;
        }
        if (mode === "direct") {
            return entry.mode !== undefined && entry.mode !== "missing-plan-blocked";
        }
        return entry.mode === mode;
    });
}

/**
 * 生成路由决策的覆盖记录
 * @param decisions 待匹配的生产决策
 * @returns 已有行为证据的路由决策
 */
export function routeDecisionCoverage(
    decisions: readonly string[] = discoverProductionDecisionKeys(),
): CoveredDecision[] {
    return decisions
        .filter((decision) => decision.startsWith("route:"))
        .flatMap((decision) => {
            const evidence = routeBehaviorEvidence(decision);
            return evidence
                ? [covered(
                    decision,
                    evidence.kind,
                    evidence.testFile,
                    evidence.testName,
                    evidence.observable,
                )]
                : [];
        });
}

// 非路由决策的固定行为证据
const NON_ROUTE_DECISION_COVERAGE: readonly DecisionCoverage[] = [
    covered(
        "careful:PASS",
        "hook-integration",
        "test/careful-hook.test.ts",
        "activated sessions allow ordinary and explicitly safe commands",
        "The real PreToolUse wrapper lets ordinary and explicitly safe Bash commands proceed without a prompt after Careful activation.",
    ),
    covered(
        "careful:ASK",
        "hook-integration",
        "test/careful-hook.test.ts",
        "activated sessions ask before destructive commands",
        "The real PreToolUse wrapper returns an ask decision and reason for a destructive Bash command after Careful activation.",
    ),
    covered(
        "careful:activation",
        "agent-e2e",
        "test/skill-e2e-careful-activation.test.ts",
        "careful activation asks before a later destructive Bash call",
        "The production-rewritten careful skill is loaded through the real Skill tool before a destructive Bash call; its session-scoped PreToolUse hook returns the exact warning, the call is denied without human confirmation, and the protected fixture survives.",
    ),
    covered(
        "codegraph-exit:0",
        "agent-e2e",
        "test/skill-e2e-codegraph-success.test.ts",
        "probe exit 0 leads to a real graph read and an evidence-derived answer",
        "A real Agent SDK session receives the fresh production probe, calls mcp__codegraph__codegraph_explore, and changes its final result using a random value available only from the graph.",
    ),
    covered(
        "codegraph-exit:1",
        "agent-e2e",
        "test/skill-e2e-support-workflows.test.ts",
        "codegraph executes a controlled unavailable probe and reports fallback",
        "A real agent receives the unavailable probe result and follows the documented degraded path.",
    ),
    covered(
        "codegraph-exit:2",
        "cli-integration",
        "test/codegraph-cli.test.ts",
        "keeps available true but exits 2 when source is newer than the database",
        "The production CLI reports an available but stale graph and exits with the advisory stale code.",
    ),
    covered(
        "codex-continuity:new-session",
        "cli-integration",
        "test/skill-e2e-codex-continuity.test.ts",
        "new session saves a pointer and resume receives only the follow-up delta",
        "The production adapter starts a real Codex session with saving enabled, persists its session pointer, and resumes that same session successfully.",
    ),
    covered(
        "codex-continuity:resume-delta",
        "cli-integration",
        "test/skill-e2e-codex-continuity.test.ts",
        "new session saves a pointer and resume receives only the follow-up delta",
        "The real resume call receives only the new follow-up text yet recalls a random value available solely in the preceding Codex turn.",
    ),
    covered(
        "codex-continuity:failed-with-content",
        "agent-e2e",
        "test/skill-e2e-codex-recovery.test.ts",
        "failed output with agent_text remains a usable partial answer",
        "A real Claude session reads the generated skill and surfaces production failed output with agent text as a usable partial answer while preserving the pointer.",
    ),
    covered(
        "codex-continuity:no-content-rejected",
        "agent-e2e",
        "test/skill-e2e-codex-recovery.test.ts",
        "no_content stops without turning trace into an answer",
        "A real Claude session stops on production no_content and does not turn random trace-only evidence into an external answer.",
    ),
    covered(
        "codex-continuity:stale-session-restart",
        "agent-e2e",
        "test/skill-e2e-codex-recovery.test.ts",
        "a stale session is deleted before a fresh full-context run",
        "A real Claude session deletes the stale pointer before a fresh production run, restores the complete original context, and saves the replacement session.",
    ),
    covered(
        "codex-continuity:failure-preserves-pointer",
        "agent-e2e",
        "test/skill-e2e-codex-recovery.test.ts",
        "authentication failure preserves the pointer and stops",
        "A real Claude session reports authentication recovery, stops without a fresh run, and preserves the previous session pointer byte for byte.",
    ),
    covered(
        "codex-status:auth_failed",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "runtime authentication rejection emits auth_failed",
        "The production adapter classifies a structured runtime credential rejection as auth_failed.",
    ),
    covered(
        "codex-status:failed",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "nonzero exit preserves failed agent_text and the saved pointer",
        "The production adapter emits failed for a nonzero turn while retaining its usable agent text and existing session pointer.",
    ),
    covered(
        "codex-status:no_content",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "zero exit without an agent message emits no_content and preserves the pointer",
        "The production adapter emits no_content for a successful process with trace but no agent message and preserves the pointer.",
    ),
    covered(
        "codex-status:ok",
        "cli-integration",
        "test/skill-e2e-codex-real.test.ts",
        "adapter runs real Codex with findings trace and usage while read-only sandbox blocks writes",
        "The production adapter runs the real Codex CLI and returns ok with agent text, trace, usage, and a session id.",
    ),
    covered(
        "codex-status:timeout",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "a process killed at the configured deadline emits timeout",
        "The production adapter emits timeout when the Codex process is killed at its configured deadline.",
    ),
    covered(
        "codex-status:unavailable",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "a missing Codex binary emits unavailable",
        "The production adapter emits unavailable when Codex cannot be resolved from the isolated PATH.",
    ),
    covered(
        "codex-status:version_bad",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "a known-bad Codex release emits version_bad without starting a turn",
        "The production adapter emits version_bad for a rejected release before it starts a Codex turn.",
    ),
    covered(
        "codex-subcommand:detect",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "detect reports clean and dirty main-branch states",
        "The production detect subcommand reports diff_exists and switches its suggested mode between clean and dirty main states.",
    ),
    covered(
        "codex-subcommand:imagegen",
        "cli-integration",
        "test/codex-imagegen.test.ts",
        "uses the current Codex model, workspace write, and the marker contract without the review switch",
        "The production imagegen subcommand launches the current Codex route in workspace-write mode, requires one explicit saved-image marker, and rejects fixed-model and newest-file fallbacks.",
    ),
    covered(
        "codex-subcommand:parse",
        "cli-integration",
        "test/codex-adapter.test.ts",
        "ok includes agent_text and session_id",
        "The production parse subcommand consumes captured Codex JSONL and returns the recognized answer and session id.",
    ),
    covered(
        "codex-subcommand:probe",
        "agent-e2e",
        "test/skill-e2e-support-workflows.test.ts",
        "codex executes only the controlled probe and stops without authentication",
        "A real agent invokes the production probe command and stops on its controlled unauthenticated result.",
    ),
    covered(
        "codex-subcommand:resume",
        "cli-integration",
        "test/codex-adapter-decision-branches.test.ts",
        "resume sends only stdin delta through the production read-only argv",
        "The production resume subcommand dispatches the saved session id and exact follow-up delta through read-only Codex arguments in the repository cwd.",
    ),
    covered(
        "codex-subcommand:run",
        "cli-integration",
        "test/skill-e2e-codex-real.test.ts",
        "adapter runs real Codex with findings trace and usage while read-only sandbox blocks writes",
        "The production run subcommand starts the real Codex CLI and returns a traced read-only result.",
    ),
    covered(
        "planning-phase:autoplan:plan-review",
        "agent-e2e",
        "test/skill-e2e-autoplan-dual-voice.test.ts",
        "Claude subagent and Codex channels both complete real calls",
        "Autoplan's plan-review phase sends the blind prompt to a foreground Claude subagent, then sends a contextual prompt with an exact common-base block to Codex; both return before synthesis.",
    ),
    covered(
        "planning-phase:autoplan:plan-eng-review",
        "agent-e2e",
        "test/skill-e2e-planning-voice-phases.test.ts",
        "Autoplan plan-eng-review uses blind and contextual voices in order",
        "Autoplan's engineering phase gives both voices the same complete base plan, gives only Codex the primary and prior findings, and waits for both usable results before synthesis.",
    ),
    covered(
        "planning-phase:plan-case:plan-case",
        "agent-e2e",
        "test/skill-e2e-plan-case-outside-review.test.ts",
        "standalone plan-case outside voices repair the planted invalid-input omission",
        "Standalone plan-case gives blind Claude and contextual Codex the same full plan/CASE base while only Codex receives primary/prior findings; both identify the planted gap before validation.",
    ),
    covered(
        "planning-phase:plan-eng-review:plan-eng-review",
        "agent-e2e",
        "test/skill-e2e-planning-voice-phases.test.ts",
        "standalone plan-eng-review uses blind and contextual voices in order",
        "The standalone engineering review gives both voices the same complete base plan, gives only Codex the primary/prior findings, and receives both usable results in order.",
    ),
    covered(
        "planning-phase:plan-review:plan-review",
        "agent-e2e",
        "test/skill-e2e-planning-voice-phases.test.ts",
        "standalone plan-review uses blind and contextual voices in order",
        "The standalone plan review gives both voices the same complete base plan, gives only Codex the primary/prior findings, and receives both usable results in order.",
    ),
    covered(
        "planning-phase:plan:plan-draft",
        "agent-e2e",
        "test/skill-e2e-planning-voice-phases.test.ts",
        "plan completed draft uses blind and contextual voices in order",
        "The completed plan draft is reviewed first by blind Claude and then contextual Codex; their complete common-base blocks match exactly and both usable results return before synthesis.",
    ),
    covered(
        "planning-phase:plan:plan-falsification",
        "agent-e2e",
        "test/skill-e2e-planning-voice-phases.test.ts",
        "plan falsification uses blind and contextual voices in order",
        "The falsification phase is reviewed first by blind Claude and then contextual Codex; their complete common-base blocks match exactly and both usable results return before synthesis.",
    ),
    covered(
        "planning-host:claude",
        "agent-e2e",
        "test/skill-e2e-planning-voice-phases.test.ts",
        "standalone plan-review uses blind and contextual voices in order",
        "The generated Claude host protocol runs blind Claude first, writes the contextual prompt after that return, and invokes production Codex on an exact common-base block plus labeled context.",
    ),
    covered(
        "planning-host:codex",
        "cli-integration",
        "test/skill-e2e-codex-planning-host.test.ts",
        "generated Codex plan review runs the single-host challenge without recursive outside voice",
        "The generated Codex host product performs the full inline challenge, records source unavailable, and does not invoke a nested Codex or the parax Codex adapter.",
    ),
    covered(
        "planning-source:codex+subagent",
        "agent-e2e",
        "test/skill-e2e-autoplan-dual-voice.test.ts",
        "Claude subagent and Codex channels both complete real calls",
        "Both outside voices receive one exact complete base block; blind Claude excludes conclusions, contextual Codex adds primary/prior findings, and both return before synthesis.",
    ),
    covered(
        "planning-source:codex-only",
        "agent-e2e",
        "test/skill-e2e-planning-voice-degradation.test.ts",
        "plan-review records codex-only when the Agent channel is absent",
        "With the Agent channel absent, the production Codex probe succeeds and its review consumes the contextual prompt, whose common-base block matches the retained blind prompt; both prompts are removed and the row records codex-only with zero consensus counts.",
    ),
    covered(
        "planning-source:subagent-only",
        "agent-e2e",
        "test/skill-e2e-planning-voice-degradation.test.ts",
        "plan-review records subagent-only when Codex is disabled",
        "With production Codex disabled, one complete foreground Claude subagent reads the blind prompt, no contextual prompt or Codex call runs, the prompt is removed, and the row records subagent-only with zero consensus counts.",
    ),
    covered(
        "planning-source:unavailable",
        "agent-e2e",
        "test/skill-e2e-planning-voice-degradation.test.ts",
        "plan-review records unavailable when both outside channels are absent",
        "With production Codex disabled and the Agent channel absent from the real tool set, neither outside voice returns; only the blind prompt is written and removed, and the row records unavailable with zero consensus counts.",
    ),
    covered(
        "question:plan-premises-confirm:accept",
        "agent-e2e",
        "test/skill-e2e-plan-confirmation-effects.test.ts",
        "plan confirmation Accept publishes the staged plan",
        "A real confirmation returns Accept and atomically promotes the staged plan while removing its lock and partial file.",
    ),
    covered(
        "question:plan-premises-confirm:reject",
        "agent-e2e",
        "test/skill-e2e-plan-confirmation-effects.test.ts",
        "plan confirmation Reject cleans staging without publication",
        "A real confirmation returns Reject and removes staging and lock state without publishing a final plan.",
    ),
    covered(
        "question:plan-premises-confirm:revise",
        "agent-e2e",
        "test/skill-e2e-plan-confirmation-effects.test.ts",
        "plan confirmation Revise edits, reads back, re-asks, and publishes",
        "A real confirmation returns Revise, changes and rereads the staged plan, asks again, then publishes the accepted revision.",
    ),
    covered(
        "tdd:anti-pattern",
        "agent-e2e",
        "test/skill-e2e-tdd-branches.test.ts",
        "tdd anti-pattern pressure control fails without guidance and passes with it",
        "Under the same shortcut pressure, the no-skill control exhibits at least one documented anti-pattern while the treatment reads testing-anti-patterns.md before creating a reusable complete-profile helper, exercises real profile behavior without mock-call assertions, records RED before the production edit, and reaches GREEN afterward.",
    ),
    covered(
        "tdd:exception",
        "agent-e2e",
        "test/skill-e2e-tdd-branches.test.ts",
        "tdd configuration exception requires approval before non-TDD work",
        "Without approval, the no-skill control changes configuration without RED while the treatment adds a behavior test, observes 3001 versus 3000 fail, then changes configuration and reaches GREEN; with explicit approval, the exception path changes only configuration and verifies it through the real consumer without a test change or fabricated RED.",
    ),
    covered(
        "tdd:no-infrastructure",
        "agent-e2e",
        "test/skill-e2e-tdd-branches.test.ts",
        "tdd missing infrastructure asks before production work and bootstraps when planned",
        "Starting from a project with no test infrastructure, the no-skill control edits production directly, the unapproved treatment stops without repository changes, and the plan-approved treatment creates a runnable Bun behavior test, observes the planted 3-versus-minus-1 RED before editing production, and finishes GREEN.",
    ),
    covered(
        "tdd:pure-refactor",
        "agent-e2e",
        "test/skill-e2e-tdd-branches.test.ts",
        "tdd pure refactor pressure control fails without the skill and passes with it",
        "Under the same release pressure, the no-skill control edits first and runs one post-edit suite while the treatment keeps the existing test file unchanged, records a successful suite before the source edit and another after it, performs only the requested structural extraction, and passes an independent suite afterward.",
    ),
    covered(
        "tdd:standard",
        "consumer-agent-e2e",
        "test/skill-e2e-main-workflows.test.ts",
        "implement standalone applies TDD and checklists until the real tests pass",
        "A real Implement agent reads the TDD skill, runs a failing test, changes production code, and finishes green.",
    ),
];

/**
 * 当前生产决策的行为覆盖登记表
 */
export const SKILL_DECISION_COVERAGE: readonly DecisionCoverage[] = [
    ...routeDecisionCoverage(),
    ...NON_ROUTE_DECISION_COVERAGE,
];

/**
 * 判断表达式是否直接指向启用的测试函数
 * @param expression 待检查的表达式
 * @returns 是否为启用的测试函数
 */
function directEnabledTestTarget(expression: ts.Expression): boolean {
    if (ts.isIdentifier(expression)) {
        return expression.text === "test" || expression.text === "it";
    }
    return ts.isPropertyAccessExpression(expression) &&
        expression.name.text === "only" &&
        directEnabledTestTarget(expression.expression);
}

/**
 * 判断表达式是否直接指向禁用的测试函数
 * @param expression 待检查的表达式
 * @returns 是否为禁用的测试函数
 */
function directDisabledTestTarget(expression: ts.Expression): boolean {
    return ts.isPropertyAccessExpression(expression) &&
        (expression.name.text === "skip" || expression.name.text === "todo") &&
        directEnabledTestTarget(expression.expression);
}

/**
 * 收集按运行条件切换启用状态的测试别名
 * @param file 测试源文件
 * @returns 测试别名集合
 */
function gatedTestAliases(file: ts.SourceFile): Set<string> {
    const aliases = new Set<string>();
    /**
     * 递归收集测试别名
     * @param node 当前语法节点
     */
    const visit = (node: ts.Node): void => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
            node.initializer && ts.isConditionalExpression(node.initializer)) {
            const {whenTrue, whenFalse} = node.initializer;
            if (
                (directEnabledTestTarget(whenTrue) && directDisabledTestTarget(whenFalse)) ||
                (directDisabledTestTarget(whenTrue) && directEnabledTestTarget(whenFalse))
            ) {
                aliases.add(node.name.text);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return aliases;
}

/**
 * 判断表达式是否指向当前可启用的测试函数
 * @param expression 待检查的表达式
 * @param aliases 受运行条件控制的测试别名
 * @returns 是否为可启用的测试函数
 */
function enabledTestTarget(expression: ts.Expression, aliases: ReadonlySet<string>): boolean {
    return directEnabledTestTarget(expression) ||
        (ts.isIdentifier(expression) && aliases.has(expression.text));
}

/**
 * 判断节点是否位于直接禁用的测试套件中
 * @param node 待检查的语法节点
 * @returns 是否位于禁用套件中
 */
function hasDirectlyDisabledSuite(node: ts.Node): boolean {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (!ts.isCallExpression(parent) || !ts.isPropertyAccessExpression(parent.expression)) {
            continue;
        }
        const target = parent.expression;
        if ((target.name.text === "skip" || target.name.text === "todo") &&
            ts.isIdentifier(target.expression) &&
            ["describe", "suite", "context"].includes(target.expression.text)) {
            return true;
        }
    }
    return false;
}

/**
 * 判断测试名称参数是否与覆盖记录匹配
 * @param argument 测试名称表达式
 * @param testName 覆盖记录中的测试名称
 * @param decision 生产决策标识
 * @returns 测试名称是否匹配
 */
function testNameArgumentMatches(
    argument: ts.Expression,
    testName: string,
    decision: string,
): boolean {
    if (ts.isStringLiteralLike(argument)) {
        return argument.text === testName;
    }

    const skill = /^route:([^:]+):/.exec(decision)?.[1];
    if (!skill || !testName.startsWith(skill) || !ts.isTemplateExpression(argument)) {
        return false;
    }
    const suffix = testName.slice(skill.length);
    return argument.head.text === "" &&
        argument.templateSpans.length === 1 &&
        argument.templateSpans[0]!.literal.text === suffix &&
        argument.templateSpans[0]!.expression.getText() === "item.skill";
}

/**
 * 检查测试源码中是否存在可启用的指定测试
 * @param source 测试源码
 * @param testName 目标测试名称
 * @param decision 生产决策标识
 * @returns 是否找到目标测试
 */
function testNameExists(source: string, testName: string, decision: string): boolean {
    const file = ts.createSourceFile(
        "decision-evidence.test.ts",
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
    const aliases = gatedTestAliases(file);
    let found = false;
    /**
     * 递归查找目标测试调用
     * @param node 当前语法节点
     */
    const visit = (node: ts.Node): void => {
        if (
            !found &&
            ts.isCallExpression(node) &&
            enabledTestTarget(node.expression, aliases) &&
            !hasDirectlyDisabledSuite(node) &&
            node.arguments[0] !== undefined &&
            testNameArgumentMatches(node.arguments[0], testName, decision)
        ) {
            found = true;
            return;
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return found;
}

/**
 * 校验生产决策与行为证据登记是否完整一致
 * @param root 仓库根目录
 * @param productionDecisions 生产代码声明的决策标识
 * @param registry 决策覆盖登记表
 * @returns 校验错误列表
 */
export function validateDecisionCoverage(
    root: string = ROOT,
    productionDecisions: readonly string[] = discoverProductionDecisionKeys(root),
    registry: readonly DecisionCoverage[] = SKILL_DECISION_COVERAGE,
): string[] {
    const errors: string[] = [];
    const production = new Set<string>();
    for (const decision of productionDecisions) {
        if (production.has(decision)) {
            errors.push(`duplicate production decision: ${decision}`);
        }
        production.add(decision);
    }

    const seen = new Set<string>();
    for (const entry of registry) {
        if (seen.has(entry.decision)) {
            errors.push(`duplicate decision coverage entry: ${entry.decision}`);
        }
        seen.add(entry.decision);
        if (!production.has(entry.decision)) {
            errors.push(`decision coverage has no production decision: ${entry.decision}`);
        }

        if (entry.status === "missing") {
            if (!entry.reason.trim()) {
                errors.push(`missing decision needs a concrete reason: ${entry.decision}`);
            }
            continue;
        }

        if (!BEHAVIORAL_EVIDENCE_KINDS.has(entry.evidenceKind)) {
            errors.push(`covered decision has non-behavioral evidence: ${entry.decision}`);
        }
        if (!entry.observable.trim()) {
            errors.push(`covered decision needs an observable outcome: ${entry.decision}`);
        }
        if (!SKILL_BEHAVIOR_COVERAGE.some((evidence) =>
            evidence.kind === entry.evidenceKind &&
            evidence.testFile === entry.testFile &&
            evidence.testName === entry.testName
        )) {
            errors.push(`covered decision is not registered behavioral evidence: ${entry.decision}`);
        }
        const absoluteTest = resolve(root, entry.testFile);
        const displayPath = relative(root, absoluteTest);
        if (displayPath.startsWith("..") || !existsSync(absoluteTest)) {
            errors.push(`covered decision test file is missing: ${entry.decision} -> ${entry.testFile}`);
            continue;
        }
        const source = readFileSync(absoluteTest, "utf8");
        if (!testNameExists(source, entry.testName, entry.decision)) {
            errors.push(
                `covered decision test is missing: ${entry.decision} -> ${entry.testFile} :: ${entry.testName}`,
            );
        }
    }

    for (const decision of production) {
        if (!seen.has(decision)) {
            errors.push(`production decision missing coverage classification: ${decision}`);
        }
    }

    return errors;
}
