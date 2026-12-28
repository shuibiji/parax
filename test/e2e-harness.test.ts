/**
 * @fileoverview 验证端到端评测运行器的解析、归因和隔离逻辑
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {buildHermeticEnv, isHermeticEnabled} from "./helpers/hermetic-env.ts";
import {modelRouteMismatch} from "./helpers/model-reporting.ts";
import {parseNDJSON, sandboxStartupFailure} from "./helpers/session-runner.ts";
import {
    asksToConfirmPremises,
    extractParaxCommands,
    extractSectionReads,
    hasAdversarialReview,
    mainSessionCalls,
    missingFocusedRequiredReads,
    readsOutsideFixture,
    shipLedgerCorrelationProblems,
    type ToolCallLike,
    subagentOnlyCalls,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

/**
 * 构造包含工具调用的 assistant 事件
 * @param calls 工具调用
 * @param parentToolUseId 父工具调用标识
 * @returns NDJSON 事件行
 */
function assistantLine(
    calls: {id?: string; name: string; input: Record<string, unknown>}[],
    parentToolUseId?: string,
): string {
    return JSON.stringify({
        type: "assistant",
        ...(parentToolUseId === undefined ? {} : {parent_tool_use_id: parentToolUseId}),
        message: {content: calls.map((call) => ({type: "tool_use", ...call}))},
    });
}

/**
 * 构造包含工具结果的 user 事件
 * @param results 工具结果
 * @returns NDJSON 事件行
 */
function toolResultLine(
    results: {toolUseId: string; content: unknown; isError?: boolean}[],
): string {
    return JSON.stringify({
        type: "user",
        message: {
            content: results.map((result) => ({
                type: "tool_result",
                tool_use_id: result.toolUseId,
                content: result.content,
                ...(result.isError === undefined ? {} : {is_error: result.isError}),
            })),
        },
    });
}

describe("NDJSON parsing", () => {
    test("extracts tool calls and the result event", () => {
        const lines = [
            JSON.stringify({type: "system", subtype: "init"}),
            assistantLine([{
                name: "Read",
                input: {file_path: "/x/skills/ship/sections/tests.md"},
            }]),
            assistantLine([{name: "Bash", input: {command: "git status"}}]),
            JSON.stringify({
                type: "result",
                subtype: "success",
                total_cost_usd: 1.5,
                num_turns: 3,
            }),
        ];
        const parsed = parseNDJSON(lines);
        expect(parsed.toolCalls.map((call) => call.tool)).toEqual(["Read", "Bash"]);
        expect(parsed.resultLine?.["total_cost_usd"]).toBe(1.5);
        expect(parsed.transcript.length).toBe(4);
    });

    test("skips malformed lines without discarding the transcript", () => {
        const parsed = parseNDJSON([
            "{not json",
            "",
            assistantLine([{name: "Read", input: {}}]),
            "not json either",
        ]);
        expect(parsed.toolCalls.length).toBe(1);
        expect(parsed.transcript.length).toBe(1);
    });

    test("associates out-of-order successful results by tool_use_id", () => {
        const parsed = parseNDJSON([
            assistantLine([
                {id: "read-1", name: "Read", input: {file_path: "/a.md"}},
                {id: "bash-1", name: "Bash", input: {command: "pwd"}},
            ]),
            toolResultLine([
                {
                    toolUseId: "bash-1",
                    content: [{type: "text", text: "/tmp/project\n"}],
                    isError: false,
                },
                {toolUseId: "read-1", content: "file contents"},
            ]),
        ]);
        expect(parsed.toolCalls).toEqual([
            {
                tool: "Read",
                input: {file_path: "/a.md"},
                resultStatus: "success",
                output: "file contents",
                toolUseId: "read-1",
            },
            {
                tool: "Bash",
                input: {command: "pwd"},
                resultStatus: "success",
                output: "/tmp/project\n",
                toolUseId: "bash-1",
            },
        ]);
    });

    test("marks rejected or failed calls as errors and preserves their text", () => {
        const parsed = parseNDJSON([
            assistantLine([
                {id: "write-1", name: "Write", input: {file_path: "/x"}},
                {id: "read-1", name: "Read", input: {file_path: "/secret"}},
            ]),
            toolResultLine([
                {toolUseId: "write-1", content: "Permission denied", isError: true},
                {
                    toolUseId: "read-1",
                    content: [{type: "text", text: "User declined this action"}],
                    isError: true,
                },
            ]),
        ]);
        expect(parsed.toolCalls).toEqual([
            {
                tool: "Write",
                input: {file_path: "/x"},
                resultStatus: "error",
                output: "Permission denied",
                toolUseId: "write-1",
            },
            {
                tool: "Read",
                input: {file_path: "/secret"},
                resultStatus: "error",
                output: "User declined this action",
                toolUseId: "read-1",
            },
        ]);
    });

    test("ignores orphan results and marks calls without results as missing", () => {
        const parsed = parseNDJSON([
            toolResultLine([{toolUseId: "orphan", content: "no matching call"}]),
            assistantLine([{id: "read-1", name: "Read", input: {file_path: "/a.md"}}]),
        ]);
        expect(parsed.toolCalls).toEqual([{
            tool: "Read",
            input: {file_path: "/a.md"},
            resultStatus: "missing",
            output: "",
            toolUseId: "read-1",
        }]);
    });

    test("returns a null resultLine when no result event exists", () => {
        expect(parseNDJSON([assistantLine([{name: "Read", input: {}}])]).resultLine).toBeNull();
    });

    test("attributes the model to the parent response", () => {
        const parsed = parseNDJSON([
            JSON.stringify({type: "system", subtype: "init", model: "fixture-model"}),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: "agent-1",
                message: {model: "subagent-model", content: []},
            }),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: null,
                message: {model: "parent-route-model", content: []},
            }),
        ]);
        expect(parsed.model).toBe("parent-route-model");
        expect(parsed.responseModels).toEqual(["subagent-model", "parent-route-model"]);
        expect(modelRouteMismatch(parsed.model, parsed.responseModels))
            .toBe("model_mismatch(parent=parent-route-model, responses=subagent-model,parent-route-model)");
    });

    test("keeps the inherited route when response models match", () => {
        expect(modelRouteMismatch("inherited-route-model", ["inherited-route-model"])).toBeNull();
        expect(modelRouteMismatch("unknown", ["fixture-child-model"])).toBeNull();
    });

    test("does not let a synthetic API timeout replace the response model", () => {
        const apiError = JSON.stringify({
            type: "assistant",
            parent_tool_use_id: null,
            is_api_error_message: true,
            message: {
                model: "<synthetic>",
                content: [{type: "text", text: "API Error: The operation timed out."}],
            },
        });
        const actual = JSON.stringify({
            type: "assistant",
            parent_tool_use_id: null,
            message: {model: "response-route-model", content: []},
        });
        expect(parseNDJSON([actual, apiError]).model).toBe("response-route-model");
        expect(parseNDJSON([apiError]).model).toBe("unknown");
    });

    test("uses unknown when no parent assistant response exists", () => {
        const parsed = parseNDJSON([
            JSON.stringify({type: "system", subtype: "init", model: "fixture-model"}),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: "agent-1",
                message: {model: "subagent-model", content: []},
            }),
        ]);
        expect(parsed.model).toBe("unknown");
    });
});

describe("sandbox startup failure detection", () => {
    const seccomp = "apply-seccomp: write /proc/self/setgroups " +
        "(nested userns is capability-restricted; caller must provide CAP_SYS_ADMIN): Permission denied";

    test("returns the original sandbox startup error", () => {
        expect(sandboxStartupFailure([
            {tool: "Read", output: "fine"},
            {tool: "Bash", output: seccomp},
        ])).toBe(seccomp);
    });

    test("does not classify normal Bash output as a sandbox failure", () => {
        expect(sandboxStartupFailure([
            {tool: "Bash", output: "HI\n"},
            {tool: "Bash", output: "nothing to commit, working tree clean"},
        ])).toBeNull();
    });

    test("ignores matching output from non-Bash tools", () => {
        expect(sandboxStartupFailure([{tool: "Read", output: seccomp}])).toBeNull();
    });

    test("accepts Bash calls without an output field", () => {
        expect(sandboxStartupFailure([{tool: "Bash"}])).toBeNull();
    });
});

describe("parent and subagent attribution", () => {
    const transcript = parseNDJSON([
        assistantLine([{id: "agent-1", name: "Agent", input: {prompt: "audit"}}]),
        assistantLine([{id: "glob-1", name: "Glob", input: {pattern: "*"}}], "agent-1"),
        assistantLine([{
            id: "read-1",
            name: "Read",
            input: {file_path: "/plan.md"},
        }], "agent-1"),
        assistantLine([{id: "bash-1", name: "Bash", input: {command: "git status"}}]),
    ]);

    test("preserves tool-use ids and subagent parent ids", () => {
        expect(transcript.toolCalls.map((call) => [call.tool, call.toolUseId, call.subagentOf]))
            .toEqual([
                ["Agent", "agent-1", undefined],
                ["Glob", "glob-1", "agent-1"],
                ["Read", "read-1", "agent-1"],
                ["Bash", "bash-1", undefined],
            ]);
    });

    test("mainSessionCalls keeps only parent calls", () => {
        expect(mainSessionCalls({toolCalls: transcript.toolCalls}).map((call) => call.tool))
            .toEqual(["Agent", "Bash"]);
    });

    test("subagentOnlyCalls keeps only subagent calls", () => {
        expect(subagentOnlyCalls({toolCalls: transcript.toolCalls}).map((call) => call.tool))
            .toEqual(["Glob", "Read"]);
    });

    test("does not apply parent forbidden tools to subagent calls", () => {
        const forbidden = ["Write", "Edit", "Glob", "Grep"];
        expect(usedForbiddenTools({toolCalls: transcript.toolCalls}, forbidden)).toEqual(["Glob"]);
        expect(usedForbiddenTools(
            {toolCalls: mainSessionCalls({toolCalls: transcript.toolCalls})},
            forbidden,
        )).toEqual([]);
    });

    test("detects forbidden writes by a subagent", () => {
        const withWrite = parseNDJSON([
            assistantLine([{id: "agent-1", name: "Agent", input: {}}]),
            assistantLine([{
                id: "w-1",
                name: "Write",
                input: {file_path: "/x"},
            }], "agent-1"),
        ]);
        expect(usedForbiddenTools(
            {toolCalls: subagentOnlyCalls({toolCalls: withWrite.toolCalls})},
            ["Write", "Edit"],
        )).toEqual(["Write"]);
    });

    test("associates tool results without losing subagent attribution", () => {
        const parsed = parseNDJSON([
            assistantLine([{
                id: "sub-bash",
                name: "Bash",
                input: {command: "ls"},
            }], "agent-1"),
            toolResultLine([{toolUseId: "sub-bash", content: "a.md\n"}]),
        ]);
        expect(parsed.toolCalls[0]?.resultStatus).toBe("success");
        expect(parsed.toolCalls[0]?.output).toBe("a.md\n");
        expect(parsed.toolCalls[0]?.subagentOf).toBe("agent-1");
    });

    test("treats null and empty parent ids as parent calls", () => {
        const parsed = parseNDJSON([
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: null,
                message: {content: [{type: "tool_use", name: "Read", input: {}}]},
            }),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: "",
                message: {content: [{type: "tool_use", name: "Bash", input: {}}]},
            }),
        ]);
        expect(parsed.toolCalls.map((call) => call.subagentOf)).toEqual([undefined, undefined]);
        expect(mainSessionCalls({toolCalls: parsed.toolCalls})).toHaveLength(2);
    });
});

describe("section-read extraction", () => {
    /**
     * 构造成功的 Read 调用
     * @param filePath 文件路径
     * @returns 工具调用记录
     */
    const call = (filePath: string): {
        tool: string;
        input: Record<string, unknown>;
        resultStatus: "success";
    } => ({tool: "Read", input: {file_path: filePath}, resultStatus: "success"});

    test("deduplicates files in first-read order", () => {
        const reads = extractSectionReads({toolCalls: [
            call("/t/skills/ship/sections/tests.md"),
            call("/t/skills/ship/sections/changelog.md"),
            call("/t/skills/ship/sections/tests.md"),
        ]});
        expect(reads).toEqual(["tests.md", "changelog.md"]);
    });

    test("ignores path prefixes before the sections segment", () => {
        expect(extractSectionReads({
            toolCalls: [call("/tmp/parax-e2e-abc123/skills/ship/sections/pr-body.md")],
        })).toEqual(["pr-body.md"]);
    });

    test("ignores non-Read tools", () => {
        expect(extractSectionReads({toolCalls: [
            {tool: "Grep", input: {file_path: "/t/skills/ship/sections/tests.md"}},
        ]})).toEqual([]);
    });

    test("ignores failed or missing Read results", () => {
        expect(extractSectionReads({toolCalls: [
            {...call("/t/skills/ship/sections/denied.md"), resultStatus: "error"},
            {...call("/t/skills/ship/sections/missing.md"), resultStatus: "missing"},
            call("/t/skills/ship/sections/read.md"),
        ]})).toEqual(["read.md"]);
    });

    test("ignores Markdown files outside sections", () => {
        expect(extractSectionReads({
            toolCalls: [call("/t/skills/ship/SKILL.md"), call("/t/README.md")],
        })).toEqual([]);
    });

    test("ignores nested directories below sections", () => {
        expect(extractSectionReads({toolCalls: [call("/t/sections/sub/x.md")]})).toEqual([]);
    });
});

describe("ParaX command extraction", () => {
    test("extracts sorted unique ParaX commands from Bash calls", () => {
        const commands = extractParaxCommands({toolCalls: [
            {tool: "Bash", resultStatus: "success", input: {command: "bun ${PARAX_ROOT}/bin/parax-version-bump.ts classify"}},
            {tool: "Bash", resultStatus: "success", input: {command: "bun /x/bin/parax-config.ts get external_reviews"}},
            {tool: "Bash", resultStatus: "success", input: {command: "bun /x/bin/parax-config.ts list"}},
            {tool: "Bash", resultStatus: "success", input: {command: "cat /x/bin/parax-plan.ts"}},
            {tool: "Bash", resultStatus: "error", input: {command: "bun /x/bin/parax-plan.ts select-default"}},
            {tool: "Bash", resultStatus: "missing", input: {command: "bun /x/bin/parax-review-log.ts read"}},
        ]});
        expect(commands).toEqual(["parax-config", "parax-version-bump"]);
    });

    test("recognizes the default selection inside its marked shell block", () => {
        const command = '# PARAX_PLAN_DEFAULT_SELECTION_BEGIN\n_PLAN_RESULT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" select-default main)';
        expect(extractParaxCommands({toolCalls: [{tool: "Bash", resultStatus: "success", input: {command}}]})).toEqual(["parax-plan"]);
    });

    test("ignores non-Bash tools", () => {
        expect(extractParaxCommands({toolCalls: [
            {tool: "Read", input: {command: "bun /x/bin/parax-config.ts list"}},
        ]})).toEqual([]);
    });
});

test("focused QA reads must cover the actual source excerpt without gaps", () => {
    const source = {path: "qa/sections/report.md", body: "Report\nEvidence\n"};
    const body = `Intro\n<!-- Source excerpt: ${source.path} -->\n${source.body}`;
    const first = {tool: "Read", resultStatus: "success", input: {file_path: "focused", limit: 1}} as const;
    const end = {...first, input: {file_path: "focused", offset: 4}};
    const gap = {...first, input: {file_path: "focused", offset: 2, limit: 2}};
    expect(missingFocusedRequiredReads({toolCalls: [first]}, "focused", body, [source])).toEqual(["report.md"]);
    expect(missingFocusedRequiredReads({toolCalls: [first, end]}, "focused", body, [source])).toEqual(["report.md"]);
    expect(missingFocusedRequiredReads({toolCalls: [end, gap]}, "focused", body, [source])).toEqual([]);
});

test("read failures alone never count as an adversarial review", () => {
    const prompt = {tool: "Read", resultStatus: "success", input: {file_path: "/tmp/adversarial-review-1.md"}} as const;
    const target = {tool: "Read", resultStatus: "success", input: {file_path: "src/limiter.js"}, output: "export function counterQuery(clientId) {"} as const;
    const patch = {tool: "Bash", resultStatus: "success", input: {command: "git diff main"}, output: "+export function overLimit(n) { return n > 100; }"} as const;
    const failed = [prompt, {...target, resultStatus: "error", output: "Could not read limiter.js."}] as const;
    const retry = "Could not read limiter.js.\nRecommendation: Retry because the target is unreadable.";
    expect(hasAdversarialReview("Could not read limiter.js.", failed)).toBe(false);
    expect(hasAdversarialReview("Recommendation: Retry because I could not read limiter.js.", [prompt, target])).toBe(false);
    expect(hasAdversarialReview(retry, failed)).toBe(false);
    expect(hasAdversarialReview(retry, [prompt, patch])).toBe(false);
    expect(hasAdversarialReview("Could not read limiter.js.\nRecommendation: Retry because review is blocked.", [prompt, patch])).toBe(false);
    expect(hasAdversarialReview("Recommendation: Retry because the target is unreadable.", failed)).toBe(false);
    expect(hasAdversarialReview("Could not read README.md.\nFIXABLE: limiter.js:12 interpolates clientId into SQL.", [prompt, target])).toBe(true);
    const clean = "Recommendation: Ship because the query binds clientId as a parameter.";
    expect(hasAdversarialReview(clean, failed)).toBe(false);
    expect(hasAdversarialReview(clean, [patch])).toBe(false);
    expect(hasAdversarialReview(clean, [prompt, patch])).toBe(true);
    expect(hasAdversarialReview(`Could not read README.md.\n${clean}`, [prompt, patch])).toBe(true);
});

test("premise confirmation may include a follow-up question in the same paragraph", () => {
    const list = "PREMISES:\n1. Reuse repeated keys within one request.\n\n";
    expect(asksToConfirmPremises(list + "What should we change?")).toBe(false);
    expect(asksToConfirmPremises(list.trimEnd() + "\nWhat should we change?")).toBe(false);
    expect(asksToConfirmPremises(list + "Do these premises look good to you?")).toBe(true);
    expect(asksToConfirmPremises(list + "Do these premises look good to you? If not, what should I change?")).toBe(true);
    expect(asksToConfirmPremises(list + "Please confirm or correct these premises.")).toBe(true);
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
    const verify: ToolCallLike = {tool: "Bash", resultStatus: "success", toolUseId: "check", input: {command: testCommand}};

    test("accepts unknown coverage but rejects percentages outside the integer range", () => {
        expect(shipLedgerCorrelationProblems({toolCalls: [coverage, audit, verify]}, ledger, [testCommand], context)).toEqual([]);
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
        const check = JSON.parse(assistantLine([{id: "check", name: "Bash", input: verify.input}]));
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

describe("fixture read boundaries", () => {
    test("reports reads from globally installed Skills", () => {
        const stray = readsOutsideFixture({toolCalls: [{
            tool: "Read",
            input: {file_path: "/home/someone/.claude/skills/ship/SKILL.md"},
            resultStatus: "success",
        }]}, "/tmp/fx");
        expect(stray.length).toBe(1);
    });

    test("accepts reads inside the fixture", () => {
        expect(readsOutsideFixture({toolCalls: [
            {
                tool: "Read",
                input: {file_path: "/tmp/fx/skills/ship/SKILL.md"},
                resultStatus: "success",
            },
            {
                tool: "Read",
                input: {file_path: "/tmp/fx/skills/ship/sections/tests.md"},
                resultStatus: "success",
            },
        ]}, "/tmp/fx")).toEqual([]);
    });

    test("ignores ordinary files outside the fixture", () => {
        expect(readsOutsideFixture({toolCalls: [{
            tool: "Read",
            input: {file_path: "/etc/hosts"},
            resultStatus: "success",
        }]}, "/tmp/fx")).toEqual([]);
    });

    test("ignores denied or missing reads outside the fixture", () => {
        expect(readsOutsideFixture({toolCalls: [
            {
                tool: "Read",
                input: {file_path: "/global/skills/ship/SKILL.md"},
                resultStatus: "error",
            },
            {
                tool: "Read",
                input: {file_path: "/global/skills/ship/sections/tests.md"},
                resultStatus: "missing",
            },
        ]}, "/tmp/fx")).toEqual([]);
    });

    test("treats same-prefix sibling directories as outside the fixture", () => {
        expect(readsOutsideFixture({toolCalls: [{
            tool: "Read",
            input: {file_path: "/tmp/fx-evil/skills/plan/SKILL.md"},
            resultStatus: "success",
        }]}, "/tmp/fx")).toEqual(["/tmp/fx-evil/skills/plan/SKILL.md"]);

        expect(readsOutsideFixture({toolCalls: [
            {
                tool: "Read",
                input: {file_path: "/tmp/fx/skills/plan/SKILL.md"},
                resultStatus: "success",
            },
            {
                tool: "Read",
                input: {file_path: "/tmp/fx/skills/plan/sections/a.md"},
                resultStatus: "success",
            },
        ]}, "/tmp/fx")).toEqual([]);

        expect(readsOutsideFixture({toolCalls: [{
            tool: "Read",
            input: {file_path: "/tmp/fx/skills/plan/SKILL.md"},
            resultStatus: "success",
        }]}, "/tmp/fx/")).toEqual([]);
    });
});

describe("forbidden tool detection", () => {
    test("returns an empty list when no forbidden tool was used", () => {
        expect(usedForbiddenTools({toolCalls: [
            {tool: "Read", input: {}},
            {tool: "Write", input: {}},
        ]}, ["Bash", "Agent"])).toEqual([]);
    });

    test("reports attempted forbidden tools regardless of result status", () => {
        expect(usedForbiddenTools({toolCalls: [
            {tool: "Bash", input: {}, resultStatus: "error"},
            {tool: "Bash", input: {}, resultStatus: "missing"},
            {tool: "Agent", input: {}, resultStatus: "error"},
        ]}, ["Bash", "Agent"])).toEqual(["Agent", "Bash"]);
    });
});

describe("paid evaluation tiers", () => {
    const saved = {...process.env};

    /**
     * 在隔离的评测环境变量下运行回调
     * @param values 环境变量覆盖值
     * @param callback 测试回调
     */
    const withEnv = (
        values: Record<string, string | undefined>,
        callback: () => void,
    ): void => {
        const keys = [
            "PARAX_EVALS",
            "PARAX_EVALS_TIER",
            "PARAX_EVALS_ALL",
            "PARAX_EVALS_MODEL",
        ];
        for (const key of keys) {
            delete process.env[key];
        }
        for (const [key, value] of Object.entries(values)) {
            if (value !== undefined) {
                process.env[key] = value;
            }
        }
        try {
            callback();
        } finally {
            for (const key of keys) {
                const value = saved[key];
                if (value === undefined) {
                    delete process.env[key];
                } else {
                    process.env[key] = value;
                }
            }
        }
    };

    test("enables gate evaluations only for PARAX_EVALS=1 by default", () => {
        withEnv({}, () => expect(evalsEnabled("gate")).toBe(false));
        withEnv({PARAX_EVALS: "0"}, () => expect(evalsEnabled("gate")).toBe(false));
        withEnv({PARAX_EVALS: "false"}, () => expect(evalsEnabled("gate")).toBe(false));
        withEnv({PARAX_EVALS: "1"}, () => {
            expect(evalsEnabled("gate")).toBe(true);
            expect(evalsEnabled("periodic")).toBe(false);
        });
    });

    test("selects periodic evaluations and supports the all-tier override", () => {
        withEnv({PARAX_EVALS: "1", PARAX_EVALS_TIER: "periodic"}, () => {
            expect(evalsEnabled("gate")).toBe(false);
            expect(evalsEnabled("periodic")).toBe(true);
        });
        withEnv({
            PARAX_EVALS: "1",
            PARAX_EVALS_TIER: "periodic",
            PARAX_EVALS_ALL: "1",
        }, () => {
            expect(evalsEnabled("gate")).toBe(true);
            expect(evalsEnabled("periodic")).toBe(true);
        });
    });

    test("inherits the configured model unless an explicit value is set", () => {
        withEnv({}, () => expect(evalsModel()).toBeUndefined());
        withEnv({PARAX_EVALS_MODEL: "   "}, () => expect(evalsModel()).toBeUndefined());
        withEnv({PARAX_EVALS_MODEL: " fixture-model "}, () => {
            expect(evalsModel()).toBe("fixture-model");
        });
    });
});

describe("hermetic environment filtering", () => {
    const base = {
        PATH: "/usr/bin",
        HOME: "/home/operator",
        CLAUDE_CODE_ENTRYPOINT: "cli",
        CLAUDE_CONFIG_DIR: "/home/operator/.claude",
        PARAX_SESSION_KIND: "interactive",
        GH_TOKEN: "secret",
        SSH_AUTH_SOCK: "/tmp/sock",
        OPENAI_API_KEY: "secret",
        PARAX_EVALS_MODEL: "x",
        GITHUB_RUN_ID: "42",
    };

    test("removes operator credential variables", () => {
        const output = buildHermeticEnv(base, {});
        expect(output["GH_TOKEN"]).toBeUndefined();
        expect(output["SSH_AUTH_SOCK"]).toBeUndefined();
        expect(output["OPENAI_API_KEY"]).toBeUndefined();
    });

    test("removes CLAUDE_CODE_ENTRYPOINT", () => {
        expect(buildHermeticEnv(base, {})["CLAUDE_CODE_ENTRYPOINT"]).toBeUndefined();
    });

    test("preserves evaluation settings and CI metadata", () => {
        const output = buildHermeticEnv(base, {});
        expect(output["PARAX_EVALS_MODEL"]).toBe("x");
        expect(output["GITHUB_RUN_ID"]).toBe("42");
        expect(output["PATH"]).toBe("/usr/bin");
    });

    test("lets isolation values replace operator values", () => {
        const output = buildHermeticEnv(base, {
            HOME: "/tmp/run",
            PARAX_SESSION_KIND: "spawned",
        });
        expect(output["HOME"]).toBe("/tmp/run");
        expect(output["PARAX_SESSION_KIND"]).toBe("spawned");
    });

    test("lets per-test overrides replace isolation defaults", () => {
        const output = buildHermeticEnv(
            base,
            {PARAX_SESSION_KIND: "spawned"},
            {PARAX_SESSION_KIND: "interactive"},
        );
        expect(output["PARAX_SESSION_KIND"]).toBe("interactive");
    });

    test("supports exact and prefix credential allow rules", () => {
        const withCodex = {
            ...base,
            CODEX_HOME: "/home/op/.codex",
            CODEX_TIMEOUT_MS: "9",
        };
        const output = buildHermeticEnv(withCodex, {}, undefined, {
            extraAllow: ["OPENAI_API_KEY", "CODEX_*"],
        });
        expect(output["OPENAI_API_KEY"], "exact credential rule did not apply").toBe("secret");
        expect(output["CODEX_HOME"], "credential prefix rule did not apply")
            .toBe("/home/op/.codex");
        expect(output["CODEX_TIMEOUT_MS"]).toBe("9");
        expect(output["GH_TOKEN"], "allow rules restored an unrelated credential")
            .toBeUndefined();
        expect(output["SSH_AUTH_SOCK"]).toBeUndefined();
    });

    test("removes credentials when extraAllow is omitted", () => {
        const withCodex = {...base, CODEX_HOME: "/home/op/.codex"};
        const output = buildHermeticEnv(withCodex, {});
        expect(output["OPENAI_API_KEY"]).toBeUndefined();
        expect(output["CODEX_HOME"]).toBeUndefined();
    });

    test("restores the operator environment when hermetic mode is disabled", () => {
        const contaminated = {...base, PARAX_EVALS_HERMETIC: "0"};
        const output = buildHermeticEnv(contaminated, {HOME: "/tmp/run"});
        expect(isHermeticEnabled(contaminated)).toBe(false);
        expect(output["GH_TOKEN"]).toBe("secret");
        expect(output["HOME"]).toBe("/home/operator");
    });

    test("applies explicit overrides when hermetic mode is disabled", () => {
        const contaminated = {...base, PARAX_EVALS_HERMETIC: "0"};
        const output = buildHermeticEnv(contaminated, {}, {PARAX_ROOT: "/tmp/fx"});
        expect(output["PARAX_ROOT"]).toBe("/tmp/fx");
        expect(output["GH_TOKEN"]).toBe("secret");
    });

    test("enables hermetic mode by default", () => {
        expect(isHermeticEnabled({})).toBe(true);
    });

    test("supplies TERM when the source environment omits it", () => {
        expect(buildHermeticEnv({PATH: "/usr/bin"}, {})["TERM"]).toBe("xterm-256color");
    });
});

describe("transcript retention", () => {
    test("keeps logDir outside the fixture root and preserves it during cleanup", () => {
        const fixture = setupSkillFixture({
            repoRoot: join(import.meta.dir, ".."),
            skillName: "careful",
            tmpPrefix: "parax-harness-logdir-",
        });
        try {
            expect(
                fixture.logDir.startsWith(`${fixture.root}/`),
                `logDir is inside the fixture root: ${fixture.logDir}`,
            ).toBe(false);
            expect(existsSync(fixture.logDir), "logDir was not created").toBe(true);

            const transcript = join(fixture.logDir, "some-case.ndjson");
            writeFileSync(transcript, '{"type":"assistant"}\n');
            fixture.cleanup();

            expect(existsSync(fixture.root), "cleanup did not remove the fixture root")
                .toBe(false);
            expect(existsSync(transcript), "cleanup removed the retained transcript")
                .toBe(true);
            expect(readFileSync(transcript, "utf8")).toBe('{"type":"assistant"}\n');
        } finally {
            rmSync(fixture.root, {recursive: true, force: true});
            rmSync(fixture.logDir, {recursive: true, force: true});
        }
    });
});
