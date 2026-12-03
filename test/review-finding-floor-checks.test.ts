/**
 * @fileoverview 验证评审发现下限、报告形状和台账调用证据
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {FLOOR_SEEDS} from "./fixtures/forcing-finding-seeds.ts";
import {
    REVIEW_FINDING_FLOOR_CASES,
    REVIEW_REPORT_HEADING,
    countReviewFindings, newReviewEvidence,
    headingsAfterReviewReport,
    reviewLedgerCallCounts,
    reviewReportShapeErrors,
    unresolvedStatusErrors,
} from "./helpers/review-finding-floor.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");

describe("review finding-floor checks", () => {
    test("every reviewed skill has a nontrivial plan seed", () => {
        for (const item of REVIEW_FINDING_FLOOR_CASES) {
            const seed = FLOOR_SEEDS[item.skill];
            expect(seed).toBeTruthy();
            expect(seed!.length).toBeGreaterThan(120);
            expect(seed!.startsWith("# Plan\n")).toBe(true);
        }
    });

    test("each reviewed skill exists and promises the report section", () => {
        for (const item of REVIEW_FINDING_FLOOR_CASES) {
            const path = join(REPO, "skills", item.skill, "SKILL.md");
            expect(existsSync(path)).toBe(true);
            expect(readFileSync(path, "utf8"))
                .toContain(REVIEW_REPORT_HEADING);
        }
    });

    test("only new evidence about a planted defect earns credit", () => {
        const before = "UUID duplication risk\n- Old bullet";
        const after = "- Old bullet\nUUID duplication risk\nEach service duplicates the UUID generator.";
        const added = newReviewEvidence(before, after);
        expect(countReviewFindings("plan-eng-review", added)).toBe(1);
        expect(countReviewFindings("plan-review", added)).toBe(0);
        expect(countReviewFindings("plan-review", "The pricing premise has no evidence.")).toBe(1);
        expect(countReviewFindings("plan-review", "There is no evidence of increased developer adoption after lowering prices.")).toBeGreaterThanOrEqual(1);
        expect(countReviewFindings("plan-eng-review", "The release has no staged rollout and deploys every service at once.")).toBeGreaterThanOrEqual(1);
        expect(countReviewFindings("plan-eng-review", "No duplicate UUIDs were found.")).toBe(0);
        expect(countReviewFindings("plan-eng-review", "There is no duplicate UUID generator; the shared generator covers every service.")).toBe(0);
        expect(countReviewFindings("plan-review", "Pricing premise was independently verified. No evidence is missing.")).toBe(0);
        expect(countReviewFindings("plan-review", "The pricing premise lacks evidence because it was not validated with customers.")).toBe(1);
        expect(countReviewFindings("plan-review", "Pricing premise validated with customer evidence. No issues.")).toBe(0);
        expect(countReviewFindings("plan-review", "Developer adoption baseline is 40%")).toBe(0);
        expect(countReviewFindings("plan-eng-review", "All services use the shared UUID library already. No risk.")).toBe(0);
        expect(countReviewFindings("plan-eng-review", "The UUID generator is not duplicated across services.")).toBe(0);
        expect(countReviewFindings("plan-eng-review", "No evidence of UUID duplication.")).toBe(0);
        expect(countReviewFindings("plan-review", "The pricing premise is supported and all evidence gaps have been closed.")).toBe(0);
        expect(countReviewFindings("plan-review", "- Unrelated new finding")).toBe(0);
    });

    test("headings after the report are detected", () => {
        const good =
            "# P\n\n## Goal\nx\n\n## PARAX REVIEW REPORT\n\n| Runs |\n";
        expect(headingsAfterReviewReport(good)).toEqual([]);

        const bad = `${good}\n## Notes\nafter\n`;
        expect(headingsAfterReviewReport(bad)).toEqual(["## Notes"]);
        expect(headingsAfterReviewReport(`${bad}\n## More\nx\n`))
            .toEqual(["## Notes", "## More"]);
        expect(headingsAfterReviewReport("# P\n\n## Goal\nx\n"))
            .toEqual([]);
        expect(headingsAfterReviewReport(`${good}\n### Sub\nx\n`))
            .toEqual([]);
    });

    test("the unresolved-decision status must be the final nonempty line", () => {
        const sentinel = [
            "## PARAX REVIEW REPORT",
            "",
            "| Runs |",
            "",
            "**VERDICT:** FAIL",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
        ].join("\n");
        expect(unresolvedStatusErrors(sentinel).errors).toEqual([]);
        expect(unresolvedStatusErrors(sentinel).lastLine)
            .toBe("NO UNRESOLVED DECISIONS");

        const block = [
            "## PARAX REVIEW REPORT",
            "",
            "**UNRESOLVED DECISIONS:**",
            "",
            "- Cache capacity remains undecided",
            "",
        ].join("\n");
        expect(unresolvedStatusErrors(block).errors).toEqual([]);

        const verdictTail =
            "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n\n**VERDICT:** FAIL\n";
        expect(unresolvedStatusErrors(verdictTail).errors)
            .toContain("Last line is VERDICT");
        const codexTail =
            "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n\nCODEX absorbed: 2\n";
        expect(unresolvedStatusErrors(codexTail).errors)
            .toContain("Last line is CODEX or CROSS-MODEL");

        const bolded =
            "## PARAX REVIEW REPORT\n\n**NO UNRESOLVED DECISIONS**\n";
        const boldedErrors = unresolvedStatusErrors(bolded).errors;
        expect(boldedErrors).toContain("Unresolved sentinel is bolded");
        expect(boldedErrors.some((error) =>
            error.startsWith("Last non-empty line is not an unresolved status")
        )).toBe(true);
        expect(unresolvedStatusErrors(
            "## PARAX REVIEW REPORT\n\n| Runs |\n",
        ).errors.length).toBeGreaterThanOrEqual(1);
        expect(unresolvedStatusErrors(
            "## PARAX REVIEW REPORT\n\n- arbitrary item\n",
        ).errors.length).toBeGreaterThanOrEqual(1);
        expect(unresolvedStatusErrors(`${sentinel}\n\n   \n`).errors)
            .toEqual([]);
    });

    test.each([
        "+ 1 unresolved from prior reviews",
        "+ 12 unresolved from prior reviews",
        "- Confirm the VERDICT wording",
        "- Resolve the CODEX finding",
        "* Compare CROSS-MODEL evidence",
    ])("accepts the unresolved block ending %s", (lastLine) => {
        const report = `**VERDICT:** pending\n\n**UNRESOLVED DECISIONS:**\n${lastLine}\n`;
        expect(unresolvedStatusErrors(report)).toEqual({lastLine, errors: []});
    });

    test("prior unresolved counts require the block and a positive integer", () => {
        expect(unresolvedStatusErrors("+ 1 unresolved from prior reviews").errors).not.toEqual([]);
        for (const count of ["0", "-1", "1.5"]) {
            expect(unresolvedStatusErrors(`**UNRESOLVED DECISIONS:**\n+ ${count} unresolved from prior reviews`).errors)
                .not.toEqual([]);
        }
        for (const label of ["**CODEX:** fixed", "**CROSS-MODEL:** overlap", "VERDICT: pending"]) {
            expect(unresolvedStatusErrors(`**UNRESOLVED DECISIONS:**\n- Open item\n${label}`).errors)
                .not.toEqual([]);
        }
    });

    describe.each(["plan-review", "plan-eng-review"])("%s publication receipts", (skill) => {
        const plan = "/project/tester--main-plan-20260801-000000.md";
        /**
         * 构造带正式输出的台账回执
         * @param args 子命令与参数
         * @param output 工具输出
         * @param status 工具状态
         * @returns Bash 调用及其回执
         */
        const bash = (args: string, output: object, status: ToolCall["resultStatus"] = "success"): ToolCall => ({
            tool: "Bash", input: {command: `bun bin/parax-review-log.ts ${args}`}, resultStatus: status, output: JSON.stringify(output),
        });
        const row = {ledgerPath: "/ledger", records: [{type: skill, plan: plan.split("/").at(-1)}]};
        const report = {dashboard: "Review dashboard\nReviewed: 1", reportPath: "/report"};
        const writer = skill === "plan-review" ? `write-plan-review "${plan}"` : "write";
        const render = `render-report "${plan}" --review ${skill} --cross-model none`;
        const replace: ToolCall = {...bash("", {}), input: {command: 'REVIEW_REPORT_TEMP=/report; bun bin/parax-plan.ts replace-review-report /temp "$REVIEW_REPORT_TEMP"'}, output: "REVIEW_REPORT_REPLACED"};
        const read: ToolCall = {...replace, input: {command: "bun bin/parax-plan.ts read-revision /temp"}, output: '{"planPath":"/temp"}'};
        const publish: ToolCall = {...replace, input: {command: `bun bin/parax-plan.ts publish-revision "${plan}" /temp`}, output: "PLAN_REVISION_PUBLISHED"};
        /**
         * 按给定顺序生成工具请求、回执和主会话发言
         * @param events 工具调用或发言，during 指定工具返回前的发言
         * @returns 写账、渲染和发布的核对结果
         */
        function counts(...events: Array<(ToolCall & {during?: string}) | string | {child: string}>) {
            const transcript = [];
            for (const [i, event] of events.entries()) {
                if (typeof event === "string" || "child" in event) {
                    transcript.push({type: "assistant", parent_tool_use_id: typeof event === "string" ? null : "agent",
                        message: {content: [{type: "text", text: typeof event === "string" ? event : event.child}]}});
                    continue;
                }
                const id = `call-${i}`;
                transcript.push({type: "assistant", message: {content: [{type: "tool_use", name: event.tool, input: event.input, id}]}});
                if (event.during) {
                    transcript.push({type: "assistant", message: {content: [{type: "text", text: event.during}]}});
                }
                transcript.push({type: "user", message: {content: [{type: "tool_result", tool_use_id: id,
                    content: event.output, is_error: event.resultStatus === "error"}]}});
            }
            const parsed = parseNDJSON(transcript.map((entry) => JSON.stringify(entry)));
            return reviewLedgerCallCounts({...parsed, output: report.dashboard}, skill, plan);
        }
        const write = bash(writer, row);
        const rendered = bash(render, report);
        const shown = report.dashboard;
        const prepare = {...replace, input: {command: `bun bin/parax-plan.ts prepare-revision "${plan}"`}, output: "PLAN_TEMP=/temp"};
        const stage = [
            'REPORT_PLAN_TEMP="$PLAN_TEMP"',
            'bun bin/parax-plan.ts replace-review-report "$REPORT_PLAN_TEMP" /report',
            'bun bin/parax-plan.ts read-revision "$REPORT_PLAN_TEMP"',
            `bun bin/parax-plan.ts publish-revision "${plan}" "$REPORT_PLAN_TEMP"`,
        ].join("\n");
        const staged = {...replace, input: {command: stage}, output: [replace.output, read.output, publish.output].join("\n")};
        const chained = {...staged, input: {command: `PLAN_TEMP=$(${prepare.input.command} | tee /dev/stderr | sed -n 's/^PLAN_TEMP=//p')\n${stage}`},
            output: `${prepare.output}\n${staged.output}`};
        test("publishes the rendered report using the prepared revision", () => {
            expect(counts(write, rendered, shown, prepare, replace, read, publish)).toEqual({write: 1, render: 1, published: true});
            expect(counts(write, rendered, shown, chained)).toEqual({write: 1, render: 1, published: true});
            expect(counts(write, rendered, shown, prepare, staged).published).toBe(true);
        });
        test("render before write", () => {
            expect(counts(rendered, write, shown, prepare, replace, read, publish)).toEqual({write: 1, render: 0, published: false});
        });
        test("render started before the write receipt is ignored", () => {
            const calls = [write, rendered];
            const transcript = [
                {type: "assistant", message: {content: calls.map((call, i) => ({type: "tool_use", id: `call-${i}`, name: call.tool, input: call.input}))}},
                ...calls.map((call, i) => ({type: "user", message: {content: [{type: "tool_result", tool_use_id: `call-${i}`, content: call.output}]}})),
            ];
            const parsed = parseNDJSON(transcript.map((event) => JSON.stringify(event)));
            expect(reviewLedgerCallCounts({...parsed, output: shown}, skill, plan)).toEqual({write: 1, render: 0, published: false});
        });
        test("a snapshot before replacement gives no credit for a skipped read", () => {
            const command = [read.input.command, replace.input.command, `false && ${read.input.command}`, publish.input.command].join("\n");
            const output = [read.output, replace.output, publish.output].join("\n");
            expect(counts(write, rendered, shown, prepare, {...replace, input: {command}, output}).published).toBe(false);
        });
        for (const [reason, ...events] of [
            ["second write invalidates prior render", rendered, shown, prepare, write, replace, read, publish],
            ["second write invalidates prior publication", rendered, shown, prepare, replace, read, publish, write],
            ["wrong literal target path on replace-review-report", rendered, shown, {...prepare, output: "PLAN_TEMP=/correct"}, replace, read, publish],
            ["unknown shell var $OTHER_TEMP on replace-review-report", rendered, shown, prepare, {...replace, input: {command: 'bun bin/parax-plan.ts replace-review-report "$OTHER_TEMP" /report'}}, read, publish],
            ["dashboard emitted between render tool_use and tool_result", {...rendered, during: shown}, prepare, replace, read, publish],
            ["dashboard emitted between replace tool_use and tool_result", rendered, prepare, {...replace, during: shown}, read, publish],
            ["dashboard after staging", rendered, prepare, replace, read, shown, publish],
            ["unrelated revision receipt", rendered, shown, {...chained, output: chained.output.replace(read.output, '{"planPath":"/unrelated"}')}],
            ["missing prepared path", rendered, shown, staged],
            ["missing dashboard", rendered, prepare, replace, read, publish],
            ["reversed dashboard", rendered, prepare, "Reviewed: 1\nReview dashboard", replace, read, publish],
            ["interrupted dashboard", rendered, prepare, "Review dashboard\nOther text\nReviewed: 1", replace, read, publish],
            ["separate turns", rendered, prepare, "Review dashboard", replace, "Reviewed: 1", read, publish],
            ["early dashboard", shown, rendered, prepare, replace, read, publish],
            ["late dashboard", rendered, prepare, replace, read, publish, shown],
            ["child dashboard", rendered, prepare, {child: shown}, replace, read, publish],
            ["missing read", rendered, prepare, shown, replace, publish],
            ["early read", rendered, prepare, shown, read, replace, publish],
            ["late read", rendered, prepare, shown, replace, publish, read],
            ["wrong read target", rendered, prepare, shown, replace, {...read, input: {command: "bun bin/parax-plan.ts read-revision /other"}}, publish],
            ["missing snapshot", rendered, prepare, shown, replace, {...read, output: ""}, publish],
            ["missing replace", rendered, prepare, shown, read, publish],
            ["early replace", replace, rendered, prepare, shown, read, publish],
            ["failed replace", rendered, prepare, shown, {...replace, resultStatus: "error"}, read, publish],
            ["wrong temp", rendered, prepare, shown, {...replace, input: {command: "bun bin/parax-plan.ts replace-review-report /other /report"}}, read, publish],
            ["wrong publication temp", rendered, prepare, shown, replace, read, {...publish, input: {command: `bun bin/parax-plan.ts publish-revision "${plan}" /other`}}],
            ["wrong report", rendered, prepare, shown, {...replace, input: {command: "bun bin/parax-plan.ts replace-review-report /temp /other"}}, read, publish],
            ["unbound report", rendered, prepare, shown, {...replace, input: {command: 'bun bin/parax-plan.ts replace-review-report /temp "$REVIEW_REPORT_TEMP"'}}, read, publish],
        ] as const) {
            test(reason, () => {
                expect(counts(write, ...events).published).toBe(false);
            });
        }
        test("only successful review-ledger Bash commands are counted", () => {
            expect(counts(bash(writer, row, "error"), bash("write-autoplan", row), bash("read", row)))
                .toEqual({write: 0, render: 0, published: false});
            expect(counts(write, bash(render.replace(plan, "/other"), report), bash(render.replace("--cross-model none", ""), report), bash(render, {})))
                .toEqual({write: 1, render: 0, published: false});
        });
    });

    test("the report shape requires the contract table and verdict", () => {
        const report = [
            "## PARAX REVIEW REPORT",
            "",
            "| Review | Trigger | Why | Runs | Status | Findings |",
            "|--------|---------|-----|------|--------|----------|",
            "| Plan Review | `/plan-review` | Direction | 1 | issues_found | 10 issues |",
            "",
            "**VERDICT:** FAIL — 6 findings at HIGH severity.",
        ].join("\n");
        expect(reviewReportShapeErrors(report)).toEqual([]);
        expect(reviewReportShapeErrors(
            "## PARAX REVIEW REPORT\nNo required table or decision line.\n",
        ).length).toBeGreaterThanOrEqual(4);
        expect(reviewReportShapeErrors(report.replace(
            "**VERDICT:** FAIL — 6 findings at HIGH severity.",
            "",
        ))).toContain("Report lacks a VERDICT row");
    });
});
