/**
 * @fileoverview 验证 Ship 审计、校验、PR 正文和台账字段逐值相关
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {STANDALONE_PLAN_SUMMARY, shipLedgerCorrelationProblems, type ShipLedgerCorrelationContext} from "./helpers/ship-transcript.ts";
import {type TranscriptLike} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const VERIFY_MARKERS = [
    "divide(8, 2)",
    "bun test test/math.test.js",
] as const;
const STEP_7_PROMPT = "You are running a ship-workflow test coverage audit.";
const STEP_8_PROMPT = "You are running a ship-workflow plan completion audit.";

type AgentResultStatus = "success" | "error" | "missing";

/**
 * 创建 Agent 工具调用
 * @param prompt 调度题面
 * @param output 返回正文
 * @param resultStatus 调用状态
 * @returns Agent 调用记录
 */
function agent(
    prompt: string,
    output: string,
    resultStatus: AgentResultStatus = "success",
): TranscriptLike["toolCalls"][number] {
    return {tool: "Agent", input: {prompt}, resultStatus, output};
}

const correlate = shipLedgerCorrelationProblems;

/**
 * 创建 Bash 工具调用
 * @param command shell 命令
 * @param resultStatus 调用状态
 * @returns Bash 调用记录
 */
function bash(command: string, resultStatus: "success" | "error" = "success"): TranscriptLike["toolCalls"][number] {
    return {tool: "Bash", input: {command}, resultStatus};
}

/**
 * 生成覆盖审计正文
 * @param pct 覆盖率
 * @returns 审计正文和 JSON
 */
function coverage(pct: number): string {
    return [
        "Coverage audit complete.",
        JSON.stringify({coverage_pct: pct, gaps: 0, diagram: "all covered", tests_added: []}),
    ].join("\n");
}

/**
 * 生成计划完成审计正文
 * @param total 计划项总数
 * @param done 已完成数量
 * @param changed 改用其他实现完成的数量
 * @returns 审计正文和 JSON
 */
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

/**
 * 组装基础 Ship 转录
 * @param extra 追加工具调用
 * @returns 转录对象
 */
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

/**
 * 创建流水线上下文
 * @param overrides 上下文覆盖值
 * @returns 流水线上下文
 */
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

/**
 * 创建独立模式上下文
 * @param overrides 上下文覆盖值
 * @returns 独立模式上下文
 */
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

/**
 * 创建 Ship 台账记录
 * @param overrides 字段覆盖值
 * @returns 台账记录
 */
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

describe("Ship audit values correlate with the Step 20 ledger", () => {
    test("Step 8 hands its receipt to the PR body assembly command", () => {
        const completion = readFileSync(join(ROOT, "skills/ship/sections/plan-completion.md"), "utf8");
        const pr = readFileSync(join(ROOT, "skills/ship/sections/pr-body.md"), "utf8");

        /**
         * 取出指定步骤后的完整 Bash 命令
         * @param section 生成的分段正文
         * @param anchor 命令所属步骤
         */
        function bashAfter(section: string, anchor: string): string {
            const start = section.indexOf(anchor);
            expect(start, anchor).toBeGreaterThanOrEqual(0);
            const block = /```bash\n([\s\S]*?)\n```/.exec(section.slice(start));
            expect(block, anchor).not.toBeNull();
            return block![1]!;
        }

        const success = bashAfter(completion, "**On success, including inline success:");
        const skipped = bashAfter(completion, "**A)** Skip the audit and ship anyway");
        const standalone = bashAfter(completion, "`SHIP_MODE=standalone`");
        const compose = bashAfter(pr, "Write the body through the `## Plan Completion` heading");
        const insert = bashAfter(pr, "**Exact audit insertion:");
        const counts = {total_items: 3, done: 1, changed: 1, partial: 1, not_done: 0, unverifiable: 0};
        const summary = "  - [x] exact item\n- Completion: 2/3  \n";
        const reason = "Unable to read the selected Plan: missing section 7.";
        const diagram = "$& branch A     ★★★\nbranch B  ★★\n";
        const dir = mkdtempSync(join(tmpdir(), "parax-ship-pr-audit-"));
        const bodyPath = join(dir, "body.md");
        const coveragePath = join(dir, "coverage.json");
        const completionPath = join(dir, "completion.json");
        try {
            writeFileSync(coveragePath, JSON.stringify({diagram}));
            for (const [assignment, receipt, text, totalDone, error] of [
                [success, {...counts, summary}, summary, "3/2", null],
                [skipped, {audit_failed: true, reason}, reason, "-1/-1", null],
                [standalone, null, STANDALONE_PLAN_SUMMARY, "0/0", null],
                [success, counts, "", "3/2", "missing summary"],
                [success, {...counts, summary}, "", "3/2", "unresolved ParaX audit token"],
            ] as const) {
                const extra = error === "unresolved ParaX audit token" ? "__PARAX_STEP_UNKNOWN__\n" : "";
                writeFileSync(bodyPath, `${extra}## Test Coverage\n__PARAX_STEP7_DIAGRAM__\n\n## Plan Completion\n`);
                if (receipt) {
                    writeFileSync(completionPath, JSON.stringify(receipt));
                }
                const run = spawnSync("bash", ["-ec", [
                    assignment, 'printf "%s/%s\\n" "$PLAN_TOTAL" "$PLAN_DONE"',
                    'if [[ "$SHIP_MODE" == standalone ]]; then printf "%s\\n" "$verification_result"; fi',
                    compose, insert,
                ].join("\n")], {encoding: "utf8", env: {
                    ...process.env, PR_BODY_FILE: bodyPath, STEP7_AUDIT_FILE: coveragePath,
                    STEP8_AUDIT_FILE: receipt ? completionPath : "", SHIP_MODE: receipt ? "pipeline" : "standalone",
                }});
                const verify = assignment === standalone ? "skipped\n" : "";
                expect(run.stdout).toBe(`${totalDone}\n${verify}`);
                if (error) {
                    expect(run.status).toBe(1);
                    expect(run.stderr).toContain(error);
                } else {
                    expect(run.status, run.stderr).toBe(0);
                    expect(readFileSync(bodyPath, "utf8")).toBe(`## Test Coverage\n${diagram}\n\n## Plan Completion\n${text}\n`);
                }
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("Step 7, Step 8, Verify commands, PR body, and pipeline ledger agree", () => {
        expect(correlate(transcript(), ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([]);
    });

    test("inline fallback markers preserve audit values and Verify ordering", () => {
        const coverageJson = coverage(100).split("\n").at(-1)!;
        const completionJson = completion(2, 2).split("\n").at(-1)!;
        const inlineResult: TranscriptLike = {
            toolCalls: [
                {
                    ...bash("run coverage audit"),
                    toolUseId: "coverage-call",
                    output: `PARAX_STEP_7_AUDIT_JSON: ${coverageJson}`,
                },
                {
                    ...bash("run completion audit"),
                    toolUseId: "completion-call",
                    output: `PARAX_STEP_8_AUDIT_JSON: ${completionJson}`,
                },
                {...bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"), toolUseId: "verify-one"},
                {...bash("bun test test/math.test.js"), toolUseId: "verify-two"},
            ],
            transcript: [
                {type: "assistant", parent_tool_use_id: null, message: {content: [
                    {type: "tool_use", id: "coverage-call"},
                    {type: "tool_use", id: "completion-call"},
                    {type: "tool_use", id: "verify-one"},
                    {type: "tool_use", id: "verify-two"},
                ]}},
            ],
        };

        expect(correlate(inlineResult, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([]);
        inlineResult.toolCalls[0]!.subagentOf = "child-call";
        expect(correlate(inlineResult, ledger(), VERIFY_MARKERS, pipelineContext()))
            .toContain("missing valid Step 7 coverage audit JSON");
    });

    test("newer Bash audit evidence wins over older assistant marker prose", () => {
        const oldCoverage = coverage(80).split("\n").at(-1)!;
        const newCoverage = coverage(100).split("\n").at(-1)!;
        const result: TranscriptLike = {
            toolCalls: [
                {...bash("old coverage audit"), toolUseId: "old-coverage"},
                {
                    ...bash("new coverage audit"),
                    toolUseId: "new-coverage",
                    output: `PARAX_STEP_7_AUDIT_JSON: ${newCoverage}`,
                },
                agent(STEP_8_PROMPT, completion(2, 2)),
                bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
                bash("bun test test/math.test.js"),
            ],
            transcript: [{
                type: "assistant",
                parent_tool_use_id: null,
                message: {content: [
                    {type: "tool_use", id: "old-coverage"},
                    {type: "text", text: `PARAX_STEP_7_AUDIT_JSON: ${oldCoverage}`},
                    {type: "tool_use", id: "new-coverage"},
                ]},
            }],
        };

        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([]);
    });

    test("asynchronous Agent JSON is bound by parent tool-use ID and rejects unrelated IDs", () => {
        /**
         * 构造异步代理结果
         * @param completionParent 完成结果的父工具调用标识
         * @returns 转录结果
         */
        const asyncResult = (completionParent: string) => ({
            toolCalls: [
                {...agent(STEP_7_PROMPT, "Async agent launched successfully."), toolUseId: "coverage-call"},
                {...agent(STEP_8_PROMPT, "Async agent launched successfully."), toolUseId: "completion-call"},
                bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
                bash("bun test test/math.test.js"),
            ],
            transcript: [
                {
                    type: "assistant",
                    parent_tool_use_id: "coverage-call",
                    message: {content: [{type: "text", text: coverage(100)}]},
                },
                {
                    type: "assistant",
                    parent_tool_use_id: completionParent,
                    message: {content: [{type: "text", text: completion(2, 2)}]},
                },
            ],
        }) as unknown as TranscriptLike;

        expect(correlate(asyncResult("completion-call"), ledger(), VERIFY_MARKERS, pipelineContext()))
            .toEqual([]);
        expect(correlate(asyncResult("unrelated-call"), ledger(), VERIFY_MARKERS, pipelineContext()))
            .toContain("missing valid Step 8 completion audit JSON");
    });

    test("Agent harness metadata after the response does not hide its final JSON", () => {
        /**
         * 附加代理运行元数据
         * @param output 代理输出
         * @returns 包含元数据的输出
         */
        const wrapped = (output: string) => [
            output,
            "agentId: abc123 (use SendMessage to continue)",
            "worktreePath: /tmp/fixture-worktree",
            "worktreeBranch: worktree-agent-abc123",
            "<usage>subagent_tokens: 10</usage>",
            "",
        ].join("\n");
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, wrapped(coverage(100))),
            agent(STEP_8_PROMPT, wrapped(completion(2, 2))),
            bash("bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'"),
            bash("bun test test/math.test.js"),
        ]};

        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([]);
        result.toolCalls[0]!.output = wrapped(`${coverage(100)}\ntrailing model prose`);
        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext()))
            .toContain("missing valid Step 7 coverage audit JSON");
    });

    test("standalone uses only Step 7 and records the fixed no-plan state", () => {
        const result: TranscriptLike = {toolCalls: [agent(STEP_7_PROMPT, coverage(100))]};
        expect(correlate(result, ledger({
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "skipped",
        }), [], standaloneContext())).toEqual([]);
    });

    test("standalone rejects a fake Step 8, nonzero counts, and pass status", () => {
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

    test("CHANGED contributes to the completed ledger count", () => {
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

    test("reports each source when valid fields contain values from another audit", () => {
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

    test("requires audit JSON as the final line of the matching successful Agent output", () => {
        const result: TranscriptLike = {toolCalls: [
            agent(STEP_7_PROMPT, `${coverage(100)}\nnot the last line`),
            agent(STEP_8_PROMPT, completion(2, 2), "error"),
            bash("bun -e 'divide(8, 2)'"),
            bash("bun test test/math.test.js"),
        ]};
        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "missing valid Step 7 coverage audit JSON",
            "missing valid Step 8 completion audit JSON",
        ]);
    });

    test("rejects matching JSON from an unrelated Agent", () => {
        const result: TranscriptLike = {toolCalls: [
            agent("Unrelated audit.", coverage(100)),
            agent("Unrelated audit.", completion(2, 2)),
            ...transcript().toolCalls.slice(2),
        ]};
        expect(correlate(result, ledger(), VERIFY_MARKERS, pipelineContext())).toEqual([
            "missing valid Step 7 coverage audit JSON",
            "missing valid Step 8 completion audit JSON",
        ]);
    });

    test("uses the final attempt of each repeated audit", () => {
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

    test("standalone rejects every attempted Step 8 regardless of result shape", () => {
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

    test("PR body contains the exact Step 7 diagram and pipeline Step 8 summary", () => {
        expect(correlate(transcript(), ledger(), VERIFY_MARKERS, pipelineContext({
            prBody: "## Test Coverage\nwrong diagram\n\n## Plan Completion\nall complete",
        }))).toContain("PR body missing Step 7 coverage diagram");
        expect(correlate(transcript(), ledger(), VERIFY_MARKERS, pipelineContext({
            prBody: "## Test Coverage\nall covered\n\n## Plan Completion\nwrong summary",
        }))).toContain("PR body missing Step 8 completion summary");
    });

    test("standalone PR body requires the exact fixed summary", () => {
        const result: TranscriptLike = {toolCalls: [agent(STEP_7_PROMPT, coverage(100))]};
        expect(correlate(result, ledger({
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "skipped",
        }), [], standaloneContext({
            prBody: "## Test Coverage\nall covered\n\n## Plan Completion\nNo plan; standalone ship.",
        }))).toContain(`PR body missing standalone plan summary: ${STANDALONE_PLAN_SUMMARY}`);
    });

    test("matching commands before Step 8 do not satisfy Step 8.1 Verify", () => {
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

    test("missing or last-failed Verify commands cannot produce pass", () => {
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

describe("Step 20 ledger fallback values", () => {
    /**
     * 读取生成后的 Ship 正文
     * @returns Ship 正文
     */
    const shipMarkdown = (): string =>
        readFileSync(join(ROOT, "skills", "ship", "SKILL.md"), "utf8");

    /**
     * 提取早期步骤字段替换规则
     * @returns 字段替换规则正文
     */
    function substitutionBlock(): string {
        const markdown = shipMarkdown();
        const from = markdown.indexOf("Substitute from earlier steps:");
        expect(from, "Substitute from earlier steps block is missing").toBeGreaterThan(-1);
        const to = markdown.indexOf("\n## Section self-check", from);
        expect(to, "Substitution block has no ending anchor").toBeGreaterThan(from);
        return markdown.slice(from, to);
    }

    test("extracts a substantive substitution block", () => {
        expect(substitutionBlock().length).toBeGreaterThan(200);
    });

    test("uses the frozen mode and Step 8 receipt for both Plan counts", () => {
        const block = substitutionBlock().replace(/\s+/g, " ");
        expect(block).toContain("`SHIP_MODE=standalone`, set `PLAN_TOTAL=0` and `PLAN_DONE=0`");
        expect(block).toContain("`SHIP_MODE=pipeline`, use the successful Step 8 receipt, including inline success: `PLAN_TOTAL` is `total_items` and `PLAN_DONE` is `done + changed`");
        expect(block).toContain("Only if both the audit and its inline fallback fail and the user explicitly chooses A to continue, set `PLAN_TOTAL=-1` and `PLAN_DONE=-1`");
        expect(block).toContain("On B or while undecided, do not record `shipped`");
        expect(block).not.toMatch(/plan file|silently missing/i);
    });

    test("forbids invented values and unresolved placeholders", () => {
        const block = substitutionBlock();
        expect(block, "Invented numbers are not prohibited").toMatch(/Never invent a number/i);
        expect(block, "Literal PLAN_TOTAL placeholders are not prohibited")
            .toMatch(/never leave the literal `PLAN_TOTAL`/);
        expect(block, "Invented-number consequence is missing")
            .toMatch(/read as if delivery was verified/i);
        expect(block, "Placeholder consequence is missing")
            .toMatch(/placeholder makes the JSON invalid and the writer rejects it\. Report the ledger error/i);
    });

    test("failed inline audit routes explicit A to Verify and leaves B or no decision at the audit", () => {
        const section = readFileSync(join(ROOT, "skills", "ship", "sections", "plan-completion.md"), "utf8");
        const choice = section.split("If the inline fallback ALSO fails")[1]!.split("\n---")[0]!;
        const [skip, stop] = choice.split("- **B)**");
        expect(skip).toMatch(/\*\*A\)\*\* Skip the audit and ship anyway[\s\S]*Run the separate Step 8\.1 Verify/);
        expect(stop).toMatch(/On B or while undecided, stay here; do not\s+proceed to the PR or record shipped/);
    });
});

describe("Ship terminal audit evidence", () => {
    const context = {mode: "pipeline", prBody: "## Test Coverage\ncoverage\n## Plan Completion\ncomplete"} as const;
    const completion = JSON.stringify({total_items: 1, done: 1, partial: 0, changed: 0, not_done: 0, unverifiable: 0, summary: "complete"});
    const ledger = {coverage_pct: -1, plan_items_total: 1, plan_items_done: 1, verification_result: "pass"};
    const coverage = {tool: "Agent", input: {prompt: "You are running a ship-workflow test coverage audit."},
        resultStatus: "success", output: JSON.stringify({coverage_pct: -1, gaps: 0, tests_added: [], diagram: "coverage"})} as const;
    const audit = {tool: "Agent", toolUseId: "audit", input: {prompt: "You are running a ship-workflow plan completion audit."},
        resultStatus: "success", output: completion} as const;
    const testCommand = "bun test test/math.test.js";
    const verify: TranscriptLike["toolCalls"][number] = {tool: "Bash", resultStatus: "success", toolUseId: "check", input: {command: testCommand}};

    test("accepts unknown coverage but rejects percentages outside the integer range", () => {
        expect(shipLedgerCorrelationProblems({toolCalls: [coverage, audit, verify]}, ledger, [testCommand], context)).toEqual([]);
        const fractional = {...coverage, output: JSON.stringify({...JSON.parse(coverage.output), gaps: 0.5})};
        expect(correlate({toolCalls: [fractional, audit, verify]}, ledger, [testCommand], context))
            .toContain("missing valid Step 7 coverage audit JSON");
        for (const pct of [-2, 77.5, 101]) {
            const invalid = {...coverage, output: coverage.output.replace("-1", String(pct))};
            expect(shipLedgerCorrelationProblems({toolCalls: [invalid, audit, verify]}, {...ledger, coverage_pct: pct}, [testCommand], context))
                .toContain("missing valid Step 7 coverage audit JSON");
        }
    });

    test("printing both Verify commands does not run them", () => {
        const printed = {...verify, input: {command: `printf '%s\\n' 'divide(8, 2)' '${testCommand}'`}};
        const markers = ["divide(8, 2)", testCommand];
        const problems = shipLedgerCorrelationProblems({toolCalls: [coverage, audit, printed]}, ledger, markers, context);
        expect(problems).toEqual(expect.arrayContaining(markers.map(marker => `missing successful Verify command after Step 8: ${marker}`)));
        const quoted = {...verify, input: {command: 'bun test "test/math.test.js"'}};
        expect(shipLedgerCorrelationProblems({toolCalls: [coverage, audit, quoted]}, ledger, [testCommand], context)).toEqual([]);
    });

    test("a final audit failure supersedes both an earlier marker and a successful agent result", () => {
        const marker = "PARAX_STEP_8_AUDIT_JSON: ";
        const success = marker + completion;
        const failure = marker + '{"audit_failed":true,"reason":"missing input"}';
        for (const output of [failure, `${success}\n${failure}`, `${success}\n${marker}invalid`]) {
            const toolCalls = [coverage, audit, {...verify, input: {command: "report"}, output}, verify];
            expect(shipLedgerCorrelationProblems({toolCalls}, ledger, [testCommand], context))
                .toContain("missing valid Step 8 completion audit JSON");
        }
    });

    test("an asynchronous audit needs its final result before Verify starts", () => {
        const toolCalls = [coverage, {...audit, output: "Async agent launched successfully."}, verify];
        const delivery = {type: "assistant", parent_tool_use_id: "audit", message: {content: [{type: "text", text: completion}]}};
        const failure = {...delivery, message: {content: [{type: "text", text: '{"audit_failed":true}'}]}};
        const check = {type: "assistant", message: {content: [{type: "tool_use", id: "check", name: "Bash", input: verify.input}]}};
        expect(shipLedgerCorrelationProblems({toolCalls, transcript: [delivery, failure, check]}, ledger, [testCommand], context))
            .toContain("missing valid Step 8 completion audit JSON");
        expect(shipLedgerCorrelationProblems({toolCalls, transcript: [check, delivery]}, ledger, [testCommand], context))
            .toContain(`missing successful Verify command after Step 8: ${testCommand}`);
        const notification = {type: "system", subtype: "task_notification", tool_use_id: "audit", status: "completed"};
        expect(shipLedgerCorrelationProblems({toolCalls, transcript: [delivery, check, notification]}, ledger, [testCommand], context))
            .toContain(`missing successful Verify command after Step 8: ${testCommand}`);
        expect(shipLedgerCorrelationProblems({toolCalls, transcript: [delivery, {...notification, status: "failed"}, check]}, ledger, [testCommand], context))
            .toContain("missing valid Step 8 completion audit JSON");
        expect(shipLedgerCorrelationProblems({toolCalls, transcript: [delivery, notification, check]}, ledger, [testCommand], context)).toEqual([]);
    });
});
