import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {
    shipLedgerCorrelationProblems,
    type ShipLedgerCorrelationContext,
    type TranscriptLike,
} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const VERIFY_MARKERS = [
    "divide(8, 2)",
    "bun test test/math.test.js",
] as const;
const STEP_7_PROMPT = "You are running a ship-workflow test coverage audit.";
const STEP_8_PROMPT = "You are running a ship-workflow plan completion audit.";
const STANDALONE_PLAN_SUMMARY = "No plan on this branch — standalone ship.";

type AgentResultStatus = "success" | "error" | "missing";

function agent(
    prompt: string,
    output: string,
    resultStatus: AgentResultStatus = "success",
): TranscriptLike["toolCalls"][number] {
    return {tool: "Agent", input: {prompt}, resultStatus, output};
}

const correlate = shipLedgerCorrelationProblems;

function bash(command: string, resultStatus: "success" | "error" = "success"): TranscriptLike["toolCalls"][number] {
    return {tool: "Bash", input: {command}, resultStatus};
}

function coverage(pct: number): string {
    return [
        "Coverage audit complete.",
        JSON.stringify({coverage_pct: pct, gaps: 0, diagram: "all covered", tests_added: []}),
    ].join("\n");
}

function completion(total: number, done: number, changed = 0): string {
    return [
        "Plan completion audit complete.",
        JSON.stringify({
            total_items: total,
            done,
            partial: 0,
            not_done: 0,
            changed,
            unverifiable: 0,
            summary: "all complete",
        }),
    ].join("\n");
}

function transcript(...extra: TranscriptLike["toolCalls"]): TranscriptLike {
    return {
        toolCalls: [
            agent(STEP_7_PROMPT, coverage(100)),
            agent(STEP_8_PROMPT, completion(2, 2)),
            bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
            bash("bun test test/math.test.js"),
            ...extra,
        ],
    };
}

function pipelineContext(overrides: Partial<ShipLedgerCorrelationContext> = {}): ShipLedgerCorrelationContext {
    return {
        mode: "pipeline",
        prBody: [
            "## Test Coverage",
            "all covered",
            "",
            "## Plan Completion",
            "all complete",
        ].join("\n"),
        ...overrides,
    };
}

function standaloneContext(overrides: Partial<ShipLedgerCorrelationContext> = {}): ShipLedgerCorrelationContext {
    return {
        mode: "standalone",
        prBody: [
            "## Test Coverage",
            "all covered",
            "",
            "## Plan Completion",
            STANDALONE_PLAN_SUMMARY,
        ].join("\n"),
        ...overrides,
    };
}

function ledger(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        type: "ship",
        coverage_pct: 100,
        plan_items_total: 2,
        plan_items_done: 2,
        verification_result: "pass",
        ...overrides,
    };
}

describe("ship 审计结果与 Step 20 ledger 逐值相关", () => {
    test("Step 8 parent processing 与 Step 20 对 PLAN_DONE 使用同一个 DONE + CHANGED 合同", () => {
        const section = readFileSync(join(ROOT, "skills/ship/sections/plan-completion.md"), "utf8");
        const ship = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        expect(section).toContain("`done + changed` → `PLAN_DONE`");
        expect(ship).toContain("**PLAN_DONE**: count of DONE + CHANGED items from Step 8");
        expect(section).not.toContain("`done` → `PLAN_DONE`");
    });

    test("Step 7、Step 8、两条 Verify、PR body 和 pipeline ledger 完全一致", () => {
        expect(correlate(transcript(), ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([]);
    });

    test("standalone 只有 Step 7；不得编造 Step 8 或 Verify，PR body 和 ledger 记固定无计划状态", () => {
        const result: TranscriptLike = {toolCalls: [agent(STEP_7_PROMPT, coverage(100))]};
        expect(correlate(result, ledger({
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "skipped",
        }), [], standaloneContext())).toEqual([]);
    });

    test("standalone 的反面：假 Step 8、非零完成数和 pass 都逐项拒绝", () => {
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, coverage(100)),
            agent(STEP_8_PROMPT, completion(2, 2)),
        ]};
        expect(correlate(result, ledger({
            plan_items_total: 2,
            plan_items_done: 2,
            verification_result: "pass",
        }), [], standaloneContext())).toEqual([
            "standalone must not dispatch Step 8 completion Agent",
            "plan_items_total: standalone=0 ledger=2",
            "plan_items_done: standalone=0 ledger=2",
            'verification_result: Verify commands=skipped ledger="pass"',
        ]);
    });

    test("CHANGED 是换一种实现达成目标，ledger 完成数必须计入", () => {
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, coverage(100)),
            agent(STEP_8_PROMPT, completion(3, 2, 1)),
            bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
            bash("bun test test/math.test.js"),
        ]};
        expect(correlate(result, ledger({
            plan_items_total: 3,
            plan_items_done: 3,
        }), VERIFY_MARKERS, pipelineContext({
            prBody: "## Test Coverage\nall covered\n\n## Plan Completion\nall complete",
        }))).toEqual([]);
    });

    test("字段各自合法但抄成另一组数字，逐项报出来源和值", () => {
        expect(correlate(transcript(), ledger({
            coverage_pct: 99,
            plan_items_total: 3,
            plan_items_done: 1,
            verification_result: "skipped",
        }), VERIFY_MARKERS, pipelineContext())).toEqual([
            "coverage_pct: Step 7=100 ledger=99",
            "plan_items_total: Step 8=2 ledger=3",
            "plan_items_done: Step 8=2 ledger=1",
            'verification_result: Verify commands=pass ledger="skipped"',
        ]);
    });

    test("审计 JSON 必须在对应步骤的成功 Agent 输出最后一行，失败调用和尾随散文都不能冒充", () => {
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, `${coverage(100)}\nnot the last line`),
            agent(STEP_8_PROMPT, completion(2, 2), "error"),
            bash("bun -e 'divide(8, 2)'"),
            bash("bun test test/math.test.js"),
        ]};
        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "missing valid Step 7 coverage Agent JSON",
            "missing valid Step 8 completion Agent JSON",
        ]);
    });

    test("别的 Agent 返回同形 JSON 也不能冒充 Step 7 或 Step 8", () => {
        const result: TranscriptLike = {toolCalls: [
            agent("Unrelated audit.", coverage(100)),
            agent("Unrelated audit.", completion(2, 2)),
            ...transcript().toolCalls.slice(2),
        ]};
        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "missing valid Step 7 coverage Agent JSON",
            "missing valid Step 8 completion Agent JSON",
        ]);
    });

    test("同一步审计跑多轮时以最后一个成功、合法的 JSON 为准", () => {
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, coverage(100)),
            agent(STEP_8_PROMPT, completion(2, 2)),
            agent(STEP_7_PROMPT, coverage(95)),
            agent(STEP_8_PROMPT, completion(3, 3)),
            bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
            bash("bun test test/math.test.js"),
        ]};
        expect(correlate(result, ledger({
            coverage_pct: 95,
            plan_items_total: 3,
            plan_items_done: 3,
        }), VERIFY_MARKERS, pipelineContext())).toEqual([]);
    });

    test("standalone 只要派发过 Step 8 就失败，不因失败、缺结果或坏 JSON 漏过", () => {
        for (const call of [
            agent(STEP_8_PROMPT, completion(2, 2), "error"),
            agent(STEP_8_PROMPT, "", "missing"),
            agent(STEP_8_PROMPT, "not JSON"),
        ]) {
            const result: TranscriptLike = {toolCalls: [
                agent(STEP_7_PROMPT, coverage(100)),
                call,
            ]};
            expect(correlate(result, ledger({
                plan_items_total: 0,
                plan_items_done: 0,
                verification_result: "skipped",
            }), [], standaloneContext())).toContain(
                "standalone must not dispatch Step 8 completion Agent",
            );
        }
    });

    test("PR body 必须逐字包含 Step 7 diagram 与 pipeline Step 8 summary", () => {
        expect(correlate(transcript(), ledger(), VERIFY_MARKERS, pipelineContext({
            prBody: "## Test Coverage\nwrong diagram\n\n## Plan Completion\nall complete",
        }))).toContain("PR body missing Step 7 coverage diagram");
        expect(correlate(transcript(), ledger(), VERIFY_MARKERS, pipelineContext({
            prBody: "## Test Coverage\nall covered\n\n## Plan Completion\nwrong summary",
        }))).toContain("PR body missing Step 8 completion summary");
    });

    test("standalone PR body 必须含固定句，近义改写也不算", () => {
        const result: TranscriptLike = {toolCalls: [agent(STEP_7_PROMPT, coverage(100))]};
        expect(correlate(result, ledger({
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "skipped",
        }), [], standaloneContext({
            prBody: "## Test Coverage\nall covered\n\n## Plan Completion\nNo plan; standalone ship.",
        }))).toContain(`PR body missing standalone plan summary: ${STANDALONE_PLAN_SUMMARY}`);
    });

    test("Step 8 之前跑过同名命令也不能冒充 Step 8.1 Verify", () => {
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, coverage(100)),
            bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
            bash("bun test test/math.test.js"),
            agent(STEP_8_PROMPT, completion(2, 2)),
        ]};
        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "missing successful Verify command after Step 8: divide(8, 2)",
            "missing successful Verify command after Step 8: bun test test/math.test.js",
        ]);
    });

    test("缺一条 Verify 或最后一次执行失败，都不能把 verification_result 写成 pass", () => {
        const missing: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, coverage(100)),
            agent(STEP_8_PROMPT, completion(2, 2)),
            bash("bun test test/math.test.js"),
        ]};
        expect(correlate(missing, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "missing successful Verify command after Step 8: divide(8, 2)",
        ]);

        const failed = transcript(bash("bun test test/math.test.js", "error"));
        expect(correlate(failed, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "Verify command did not finish successfully: bun test test/math.test.js",
        ]);
    });
});
