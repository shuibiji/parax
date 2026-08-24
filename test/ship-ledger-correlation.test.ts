import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    STANDALONE_PLAN_SUMMARY,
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

    test("Step 7 and Step 8 keep same-workspace dispatch and inline fallback explicit", () => {
        for (const file of [
            "skills/ship/sections/test-coverage.md.tmpl",
            "skills/ship/sections/test-coverage.md",
            "skills/ship/sections/plan-completion.md.tmpl",
            "skills/ship/sections/plan-completion.md",
        ]) {
            const section = readFileSync(join(ROOT, file), "utf8");
            expect(section).toContain("Inspect the active host's subagent tool schema before dispatching");
            expect(section).toContain("If it requires worktree or remote isolation");
            expect(section).toContain("do not make an invalid call and do not create a worktree");
            expect(section).toContain("same-workspace dispatch is unavailable");
        }
    });

    test("Claude dispatch prose never requests an unsupported isolation shape", () => {
        for (const file of [
            "skills/ship/sections/test-coverage.md",
            "skills/ship/sections/plan-completion.md",
        ]) {
            const section = readFileSync(join(ROOT, file), "utf8");
            const normalized = section.replace(/\s+/g, " ");
            expect(normalized).toContain("when the Agent tool supports foreground");
            expect(section).not.toContain("Set `run_in_background: false`");
            expect(section).not.toContain("omit `isolation`");
        }
    });

    test("Step 8 JSON owns one heading-free summary that the parent copies verbatim", () => {
        for (const file of [
            "skills/ship/sections/plan-completion.md.tmpl",
            "skills/ship/sections/plan-completion.md",
        ]) {
            const section = readFileSync(join(ROOT, file), "utf8");
            expect(section).toContain("`summary` is the body of the PR's `## Plan Completion` section");
            expect(section).toContain("Copy `summary` verbatim");
            expect(section).toContain("Do not shorten, rewrite, or omit any checklist line");
        }
    });

    test("subagent and inline paths emit the same machine audit evidence", () => {
        for (const file of [
            "skills/ship/sections/test-coverage.md.tmpl",
            "skills/ship/sections/test-coverage.md",
        ]) {
            const section = readFileSync(join(ROOT, file), "utf8");
            expect(section).toContain("PARAX_STEP_7_AUDIT_JSON:");
            expect(section).toContain("STEP7_AUDIT_FILE");
            expect(section).toContain("required whether the audit ran in a subagent or inline");
        }
        for (const file of [
            "skills/ship/sections/plan-completion.md.tmpl",
            "skills/ship/sections/plan-completion.md",
        ]) {
            const section = readFileSync(join(ROOT, file), "utf8");
            expect(section).toContain("PARAX_STEP_8_AUDIT_JSON:");
            expect(section).toContain("STEP8_AUDIT_FILE");
            expect(section).toContain("required whether the audit ran in a subagent or inline");
        }
    });

    test("PR assembly command preserves audit fields byte for byte", () => {
        const section = readFileSync(join(ROOT, "skills/ship/sections/pr-body.md"), "utf8");
        const match = /```bash\npython3[^\n]*<<'PY'\n([\s\S]*?)\nPY\n```/.exec(section);
        expect(match).not.toBeNull();

        const dir = mkdtempSync(join(tmpdir(), "parax-ship-pr-audit-"));
        try {
            const bodyPath = join(dir, "body.md");
            const coveragePath = join(dir, "coverage.json");
            const completionPath = join(dir, "completion.json");
            const diagram = "branch A     ★★★\nbranch B  ★★\n";
            const summary = "- [x] exact item\n- Completion: 1/1 DONE";
            writeFileSync(bodyPath, [
                "## Test Coverage",
                "__PARAX_STEP7_DIAGRAM__",
                "",
                "## Plan Completion",
                "__PARAX_STEP8_SUMMARY__",
                "",
            ].join("\n"));
            writeFileSync(coveragePath, JSON.stringify({diagram}));
            writeFileSync(completionPath, JSON.stringify({summary}));

            const run = spawnSync(
                "python3",
                ["-", bodyPath, coveragePath, completionPath],
                {input: match![1]!, encoding: "utf8"},
            );
            expect(run.status, run.stderr).toBe(0);
            expect(readFileSync(bodyPath, "utf8")).toBe([
                "## Test Coverage",
                diagram,
                "",
                "## Plan Completion",
                summary,
                "",
            ].join("\n"));
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("Step 7、Step 8、两条 Verify、PR body 和 pipeline ledger 完全一致", () => {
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
        const wrapped = (output: string) => [
            output,
            "agentId: abc123 (use SendMessage to continue)",
            "worktreePath: /tmp/fixture-worktree",
            "worktreeBranch: worktree-agent-abc123",
            "<usage>subagent_tokens: 10</usage>",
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

    test("the production PR body and correlation guard share one standalone summary", () => {
        for (const file of [
            "skills/ship/sections/pr-body.md.tmpl",
            "skills/ship/sections/pr-body.md",
        ]) {
            expect(readFileSync(join(ROOT, file), "utf8")).toContain(
                `<Standalone mode: "${STANDALONE_PLAN_SUMMARY}">`,
            );
        }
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
            "missing valid Step 7 coverage audit JSON",
            "missing valid Step 8 completion audit JSON",
        ]);
    });

    test("别的 Agent 返回同形 JSON 也不能冒充 Step 7 或 Step 8", () => {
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

/*
 * ## Step 20 台账行的字段取值规则，必须覆盖「审计没跑出数」那一支
 *
 * 2026-08-10 查出（Codex 沿链路走接线报出，逐条复核确认）：
 *
 *   skills/ship/SKILL.md 的取值清单里
 *     COVERAGE_PCT —— "integer, or **-1 if undetermined**"   ← 有哨兵值
 *     PLAN_TOTAL   —— "0 if no plan file"                    ← 只覆盖了「没有计划文件」
 *     PLAN_DONE    —— 同上
 *
 * 漏的那一支：**有**计划文件，但 Step 8 的完成度审计连同 inline fallback 都失败、
 * 用户选了「跳过继续发」（skills/ship/sections/plan-completion.md:209-214）。
 * 这时这两个数从没被算出来，而「没有计划文件时为 0」又不适用 —— 模型没有可用值。
 *
 * 后果二选一，都很坏：
 *   编两个数  → 台账行读起来像「交付验过了」，而其实什么都没查
 *   留占位符  → JSON 非法，`parax-review-log.ts write` 那一行**静默失败**，
 *              type:"ship" 的记录整条消失
 *
 * 修法照它自己的先例（COVERAGE_PCT 的 -1），并明写两条禁令。
 * 此前这几个字段的取值规则**一条守卫都没有**（搜 PLAN_TOTAL 在 test/ 下零命中）。
 */
describe("★ Step 20 台账字段：审计跑不出数时也必须有确定取值", () => {
    const shipMd = (): string => readFileSync(join(ROOT, "skills", "ship", "SKILL.md"), "utf8");

    /** 取值规则那一段：从 `Substitute from earlier steps:` 到下一个空行分隔的段落结束。 */
    function substitutionBlock(): string {
        const md = shipMd();
        const from = md.indexOf("Substitute from earlier steps:");
        expect(from, "找不到「Substitute from earlier steps」那段").toBeGreaterThan(-1);
        const to = md.indexOf("This step is automatic", from);
        expect(to, "取值规则那段没有结束锚").toBeGreaterThan(from);
        return md.slice(from, to);
    }

    test("切得到那一段（判据没空转）", () => {
        expect(substitutionBlock().length).toBeGreaterThan(200);
    });

    test("★ PLAN_TOTAL / PLAN_DONE 覆盖「有计划但审计没跑出数」这一支", () => {
        const b = substitutionBlock();
        expect(b, "PLAN_TOTAL 没有「审计没产出计数」时的取值")
            .toMatch(/-1 if a plan\s*\n?\s*file exists but the audit never produced counts/);
        expect(b, "PLAN_DONE 没有同一条规则")
            .toMatch(/-1 when the audit could not produce counts/);
    });

    test("★ 明确禁止编数字、禁止留占位符 —— 两种坏法都要点名", () => {
        const b = substitutionBlock();
        expect(b, "没禁止编数字").toMatch(/Never invent a number/i);
        expect(b, "没禁止留占位符").toMatch(/never leave the literal `PLAN_TOTAL`/);
        expect(b, "没写清编数字会怎样").toMatch(/read as if delivery was verified/i);
        expect(b, "没写清留占位符会怎样 —— 那条记录会整条消失")
            .toMatch(/silently missing altogether/i);
    });

    test("★ 上游那一支还在 —— 否则改的是孤句", () => {
        // 「审计与 inline fallback 都失败 → 用户可选跳过」这一支若被删掉,
        // 上面那条 -1 规则就没有对应场景了,该回来一起改。
        const pc = readFileSync(join(ROOT, "skills", "ship", "sections", "plan-completion.md"), "utf8");
        expect(pc, "inline fallback 也失败那一支没了").toMatch(/If the inline\s*\n?fallback ALSO fails/);
        expect(pc, "「跳过并继续发」那个选项没了").toMatch(/Skip the audit and ship anyway/);
    });
});
