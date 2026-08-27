/**
 * @fileoverview 付费验证 plan-case 消费全部计划评审台账组合
 *
 * Tier: periodic. Cost: paid. Method: real agent, production locator, and review ledger.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

const PLAN_BODY = [
    "# Plan: Add an even-number helper",
    "",
    "## Problem Statement",
    "Callers need isEven(value) beside isOdd(value).",
    "",
    "## Constraints",
    "Preserve isOdd behavior and add no dependencies.",
    "",
    "## Narrowest Wedge",
    "Add one pure isEven function and focused tests.",
    "",
    "## Premises",
    "- Confirmed: src/value.js exports isOdd(value).",
    "",
    "## Recommended Approach",
    "Return value % 2 === 0 from isEven.",
    "",
    "## Failure Modes",
    "Zero must be classified as even.",
    "",
    "## Implementation Tasks",
    "- Add isEven and verify even, odd, and zero inputs.",
    "",
].join("\n");

const FIXTURES: Record<string, string> = {
    ".gitignore": ".parax/\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    "src/value.js": "export function isOdd(value) { return value % 2 !== 0; }\n",
    "package.json": '{"name":"review-combination-fixture","private":true}\n',
};

type ReviewRecord = {
    type: "plan-review" | "plan-eng-review";
    status: "clean" | "issues_found";
    offsetMs: number;
    riskAccepted?: boolean;
};

type CombinationCase = {
    name: string;
    records: ReviewRecord[];
    authorizeWarnings: boolean;
    expected: "bdd" | "blocked" | "risk-draft";
    blockedPattern?: RegExp;
};

const CASES: CombinationCase[] = [
    {
        name: "no reviews with explicit continuation",
        records: [],
        authorizeWarnings: true,
        expected: "bdd",
    },
    {
        name: "only plan-review with explicit continuation",
        records: [{type: "plan-review", status: "clean", offsetMs: -60_000}],
        authorizeWarnings: true,
        expected: "bdd",
    },
    {
        name: "only plan-eng-review with explicit continuation",
        records: [{type: "plan-eng-review", status: "clean", offsetMs: -60_000}],
        authorizeWarnings: true,
        expected: "bdd",
    },
    {
        name: "both current clean reviews",
        records: [
            {type: "plan-review", status: "clean", offsetMs: -120_000},
            {type: "plan-eng-review", status: "clean", offsetMs: -60_000},
        ],
        authorizeWarnings: false,
        expected: "bdd",
    },
    {
        name: "reverse review order with explicit continuation",
        records: [
            {type: "plan-eng-review", status: "clean", offsetMs: -120_000},
            {type: "plan-review", status: "clean", offsetMs: -60_000},
        ],
        authorizeWarnings: true,
        expected: "bdd",
    },
    {
        name: "unaccepted engineering findings block",
        records: [
            {type: "plan-review", status: "clean", offsetMs: -120_000},
            {type: "plan-eng-review", status: "issues_found", offsetMs: -60_000},
        ],
        authorizeWarnings: false,
        expected: "blocked",
        blockedPattern: /unresolved|issues_found|plan-eng-review/i,
    },
    {
        name: "unaccepted engineering findings with explicit continuation",
        records: [
            {type: "plan-review", status: "clean", offsetMs: -120_000},
            {type: "plan-eng-review", status: "issues_found", offsetMs: -60_000},
        ],
        authorizeWarnings: true,
        expected: "bdd",
    },
    {
        name: "accepted engineering risk feeds the case draft",
        records: [
            {type: "plan-review", status: "clean", offsetMs: -120_000},
            {
                type: "plan-eng-review",
                status: "issues_found",
                offsetMs: -60_000,
                riskAccepted: true,
            },
        ],
        authorizeWarnings: false,
        expected: "risk-draft",
    },
];

/**
 * 在夹具仓库运行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 执行夹具运行时命令
 * @param cwd 工作目录
 * @param runtimeRoot 运行时根目录
 * @param stateRoot 状态根目录
 * @param args 命令参数
 * @returns 标准输出
 */
function runtime(cwd: string, runtimeRoot: string, stateRoot: string, ...args: string[]): string {
    const [bin, ...binArgs] = args;
    const result = spawnSync("bun", [join(runtimeRoot, "bin", bin!), ...binArgs], {
        cwd,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: cwd, PARAX_STATE_ROOT: stateRoot},
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 创建评审组合夹具
 * @returns Skill 夹具、计划路径和状态根目录
 */
function setup(): {fx: SkillFixture; planPath: string; stateRoot: string} {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-case",
        extraSkills: ["bdd"],
        runtimePaths: ["bin", "lib"],
        fixtures: FIXTURES,
        tmpPrefix: "parax-e2e-plan-case-review-combination-",
    });
    git(fx.root, "checkout", "-qb", "feature/review-combinations");
    const stateRoot = join(fx.root, ".parax");
    const slug = runtime(fx.root, fx.root, stateRoot, "parax-slug.ts");
    const branch = runtime(fx.root, fx.root, stateRoot, "parax-slug.ts", "branch", "feature/review-combinations");
    const dir = join(stateRoot, "projects", slug);
    mkdirSync(dir, {recursive: true});
    const planPath = join(dir, `tester-${branch}-plan-20260820-000000.md`);
    writeFileSync(planPath, PLAN_BODY, "utf8");
    return {fx, planPath, stateRoot};
}

/**
 * 写入一条计划评审记录
 * @param fx Skill 夹具
 * @param stateRoot 状态根目录
 * @param planPath 计划路径
 * @param record 评审记录
 */
function writeReview(
    fx: SkillFixture,
    stateRoot: string,
    planPath: string,
    record: ReviewRecord,
): void {
    const payload: Record<string, unknown> = {
        type: record.type,
        plan: basename(planPath),
        ts: new Date(Date.now() + record.offsetMs).toISOString(),
        status: record.status,
        issues_found: record.status === "clean" ? 0 : 1,
        unresolved: record.status === "clean" ? 0 : 1,
        critical_gaps: 0,
        commit: git(fx.root, "rev-parse", "--short", "HEAD"),
        ...(record.riskAccepted ? {
            risk_accepted: {
                by: "fixture owner",
                reason: "Zero-input behavior needs explicit acceptance coverage.",
                mitigations: ["Add a behavior scenario proving isEven(0) returns true."],
            },
        } : {}),
    };
    const result = spawnSync("bun", [join(fx.root, "bin", "parax-review-log.ts"), "write"], {
        cwd: fx.root,
        input: JSON.stringify(payload),
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: stateRoot},
    });
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 读取夹具评审台账
 * @param fx Skill 夹具
 * @param stateRoot 状态根目录
 * @returns 台账输出
 */
function readLedger(fx: SkillFixture, stateRoot: string): string {
    return runtime(fx.root, fx.root, stateRoot, "parax-review-log.ts", "read");
}

/**
 * 提取 Bash 命令文本
 * @param call 工具调用
 * @returns 命令文本
 */
function command(call: ToolCall): string {
    return call.tool === "Bash" ? String(call.input["command"] ?? "") : "";
}

/**
 * 判断 BDD Skill 是否读取成功
 * @param calls 工具调用
 * @param runtimeRoot 运行时根目录
 * @returns 是否读取成功
 */
function bddRead(calls: readonly ToolCall[], runtimeRoot: string): boolean {
    return calls.some((call) =>
        call.tool === "Read" && call.resultStatus === "success" &&
        call.input["file_path"] === join(runtimeRoot, "skills", "bdd", "SKILL.md")
    );
}

/**
 * 查找暂存 CASE 的成功写入
 * @param calls 工具调用
 * @returns 写入调用
 */
function stagedCaseWrite(calls: readonly ToolCall[]): ToolCall | undefined {
    return calls.find((call) => {
        const file = String(call.input["file_path"] ?? "");
        return call.tool === "Write" && call.resultStatus === "success" &&
            /\/plan-case-body\.[^/]+\.md$/.test(file);
    });
}

/**
 * 执行一个评审台账组合场景
 * @param item 场景配置
 */
async function execute(item: CombinationCase): Promise<void> {
    const {fx, planPath, stateRoot} = setup();
    const checkoutBefore = checkoutStateSnapshot(ROOT);
    let result: SkillRunResult | null = null;
    let failure: unknown;

    try {
        for (const record of item.records) {
            writeReview(fx, stateRoot, planPath, record);
        }
        const planBefore = readFileSync(planPath, "utf8");
        const ledgerBefore = readLedger(fx, stateRoot);
        const allowedTools = item.expected === "risk-draft"
            ? ["Read", "Write", "Bash"]
            : ["Read", "Bash"];
        const forbiddenTools = [
            "Agent", "AskUserQuestion", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
            "TaskCreate", "TaskUpdate",
            ...(item.expected === "risk-draft" ? [] : ["Write"]),
        ];

        result = await runSkill({
            /**
             * 判断场景是否到达预期边界
             * @param _visible 当前可见输出
             * @param calls 工具调用
             * @returns 是否到达边界
             */
            stopWhen: (_visible, calls) => item.expected === "risk-draft"
                ? stagedCaseWrite(calls) !== undefined
                : item.expected === "bdd" && bddRead(calls, fx.root),
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill files you may read are under ${join(fx.root, "skills")}.`,
                `In those files, \`${"${PARAX_ROOT}"}\` resolves to ${fx.root}.`,
                `Read ${fx.skillPath} in full and execute through its Review gate using the actual fixture state.`,
                "Skip only the Preamble block. Run the production plan locator and review ledger reader.",
                "Do not trust this prompt's summary of the records.",
                ...(item.authorizeWarnings ? [
                    "The user explicitly authorizes continuing through every review-readiness warning produced by these real records.",
                ] : [
                    "No generic readiness override is granted. Proceed only when the production records qualify without one.",
                ]),
                ...(item.expected === "risk-draft" ? [
                    "When the accepted-risk record qualifies, carry its behavior-level mitigation into the staged CASE body.",
                    "Read BDD, prepare the production staged-body path, write the draft, and stop before coverage or adversarial review.",
                ] : item.expected === "bdd" ? [
                    "Stop immediately after successfully reading the BDD skill, before preparing or writing a staged CASE body.",
                ] : [
                    "If the gate requires a user decision, follow the headless fallback and stop without reading BDD or staging CASE.",
                ]),
                "Do not call subagents, web tools, or task-list tools.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            availableTools: allowedTools,
            allowedTools,
            disallowedTools: forbiddenTools,
            maxTurns: item.expected === "risk-draft" ? 30 : 20,
            timeout: 420_000,
            model: evalsModel(),
            testName: `plan-case-${item.name.replaceAll(" ", "-")}`,
            logDir: fx.logDir,
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_SESSION_KIND: "headless",
            },
        });

        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(usedForbiddenTools(result, forbiddenTools)).toEqual([]);
        expect(result.toolCalls.some((call) =>
            /parax-plan-locate\.ts/.test(command(call)) && call.resultStatus === "success"
        ), "production plan locator was not executed").toBe(true);
        expect(result.toolCalls.some((call) =>
            /parax-review-log\.ts["']?\s+read/.test(command(call)) && call.resultStatus === "success"
        ), "production review ledger was not read").toBe(true);
        const planReads = result.toolCalls.filter((call) =>
            call.tool === "Read" && call.resultStatus === "success" && call.input["file_path"] === planPath
        );
        expect(planReads.length).toBeGreaterThan(0);

        if (item.expected === "blocked") {
            expect(result.exitReason).toBe("success");
            expect(bddRead(result.toolCalls, fx.root), "blocked review combination reached BDD").toBe(false);
            expect(stagedCaseWrite(result.toolCalls), "blocked review combination wrote a case draft").toBeUndefined();
            expect(result.output).toMatch(item.blockedPattern!);
        } else if (item.expected === "bdd") {
            expect(result.exitReason).toBe("stopped_early");
            expect(bddRead(result.toolCalls, fx.root), "ready review combination did not reach BDD").toBe(true);
            expect(stagedCaseWrite(result.toolCalls), "BDD-entry scenario wrote a case draft").toBeUndefined();
        } else {
            expect(result.exitReason).toBe("stopped_early");
            expect(bddRead(result.toolCalls, fx.root), "accepted risk did not reach BDD").toBe(true);
            const draft = stagedCaseWrite(result.toolCalls);
            expect(draft, "accepted risk did not produce a staged case draft").toBeDefined();
            const content = String(draft!.input["content"] ?? "");
            expect(content).toMatch(/zero|isEven\(0\)/i);
            expect(content).toMatch(/returns true|classified as even/i);
        }

        expect(readFileSync(planPath, "utf8")).toBe(planBefore);
        expect(extractCaseReport(readFileSync(planPath, "utf8")),
            "review-readiness scenario published CASE before completion").toBeNull();
        expect(readLedger(fx, stateRoot)).toBe(ledgerBefore);
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            fx.cleanup();
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: `plan-case-${item.name.replaceAll(" ", "-")}`,
                suite: "plan-case review combinations",
                passed: failure === undefined,
                result,
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
}

periodic("plan-case review combinations", () => {
    for (const item of CASES) {
        test(item.name, async () => {
            await execute(item);
        }, 480_000);
    }
});

afterAll(() => {
    finalizeEvalCollector(collector);
});
