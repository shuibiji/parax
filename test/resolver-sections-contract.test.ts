/**
 * @fileoverview 验证动态构建片段的关键生产合同和宿主分支
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";
import {RESOLVERS, type BuildContext} from "../scripts/resolvers";
import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts";
import {genCoAuthorTrailer} from "../scripts/resolvers/gen-co-author-trailer.ts";
import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genPlanDirection} from "../scripts/resolvers/gen-plan-direction.ts";
import {genPlanReviewRequirementClarification} from "../scripts/resolvers/gen-plan-review-requirement-clarification.ts";
import {LEGACY_AGENT_LEVEL} from "./helpers/test-contract-patterns.ts";

/**
 * 折叠动态构建正文中的空白
 * @param value 原始正文
 * @returns 折叠后的正文
 */
const flat = (value: string): string => value.replace(/\s+/g, " ");

/**
 * 构建动态片段使用的测试上下文
 * @param overrides 上下文覆盖值
 * @returns 构建上下文
 */
const context = (overrides: Partial<BuildContext> = {}): BuildContext => ({
    skillName: "review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin/",
    ...overrides,
});

describe("co-author trailer follows the target host", () => {
    test("an omitted host uses the configured Claude trailer", () => {
        expect(genCoAuthorTrailer(context()), "Omitted host did not default to Claude")
            .toBe(getHostConfig("claude").coAuthorTrailer!);
    });

    test("every registered host reads its configured trailer", () => {
        for (const host of ALL_HOST_CONFIGS) {
            expect(host.coAuthorTrailer, `hosts/${host.name}.ts has no coAuthorTrailer`)
                .toBeTruthy();
            expect(
                genCoAuthorTrailer(context({hostName: host.name})),
                `${host.name} output differs from its host configuration`,
            ).toBe(host.coAuthorTrailer!);
        }
    });

    test("an unknown host throws", () => {
        expect(() => genCoAuthorTrailer(context({hostName: "nope"}))).toThrow(/Unknown host/);
    });
});

describe("plan-eng-review outside-voice availability and independence", () => {
    const output = flat(genOutsideVoice(context({
        skillName: "plan-eng-review",
        hostName: "claude",
    })));

    test("branches on exitCode instead of available", () => {
        expect(output).toContain("parse its JSON `exitCode`");
        expect(output).toContain("Never infer availability from `available` alone");
    });

    test("skips the complete outside step when disabled", () => {
        expect(output).toContain("If `disabled`, skip this entire Outside Voice section");
        expect(output).toContain("Do not probe, dispatch Claude, or write an outside record");
        expect(output).not.toContain("Keep the Claude subagent only");
    });

    test("tries the preflight target once and reuses the same Plan prompt only for fallback", () => {
        expect(output).toContain("planning-voice-plan-eng-review-<unique>.md");
        expect(output).toContain("Then include the latest strictly read `PLAN_TEMP` body, complete when its UTF-8 length is at most 30KB or the first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger");
        expect(output).toContain("Do not include Plan Direction, primary-review conclusions");
        expect(output).toContain("same prompt file (`OUTSIDE_VOICE_PROMPT_FILE`) and instruct it to read the file in full");
        const adapter = 'bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT" < "$OUTSIDE_VOICE_PROMPT_FILE"';
        expect(output).toContain(adapter);
        expect(output).not.toMatch(LEGACY_AGENT_LEVEL);
        expect(output.match(/parax-agent\.ts["']?\s+--host\s+\w+\s+run\b/g)).toHaveLength(1);
        expect(output).not.toMatch(/parax-codex\.ts["']?\s+run\b/);
        expect(output.indexOf(adapter))
            .toBeLessThan(output.indexOf("Only if the external reviewer is unavailable or its attempt fails"));
        expect(output).toContain("Do not dispatch Claude after a usable external result");
        expect(output).not.toContain("-blind-<unique>.md");
        expect(output).not.toContain("-contextual-<unique>.md");
    });

    test("writes prompt files without an inline heredoc", () => {
        expect(output).toContain("Use Write, not a shell heredoc");
    });

    test("uses an outer timeout above the adapter clock", () => {
        expect(output).toContain("use the existing adapter's timeout and a 360000ms Bash timeout");
    });

    test("presents outside findings before a user decision", () => {
        expect(output).toContain("do NOT auto-apply them, even");
        expect(output).toContain("Agreement with the outside voice is evidence, not permission to act");
        expect(output).toContain("BEFORE asking anything");
    });
});

describe("Plan Review nested Plan clarification", () => {
    const output = flat(genPlanReviewRequirementClarification());

    test("loads the complete Plan Skill and borrows its named shaping and review phases", () => {
        for (const phase of [
            "Phase 1: Context Gathering",
            "Phase 2: Requirement Clarification",
            "Phase 2.5: Related Plan Discovery",
            "Phase 2.75: External Practices",
            "Phase 3: Premise Challenge",
            "Independent Review (optional)",
            "Phase 4: Alternatives Generation",
            "Phase 4.5: Plan Synthesis",
            "Phase 5: Formal Plan",
        ]) {
            expect(output).toContain(`\`${phase}\``);
        }
        expect(output).toContain("Skip the Plan Skill's Preamble");
        expect(output).toContain("standalone Plan write, publication");
        expect(output).toContain("Decision Log, Learning, Exit, Handoff");
        expect(output).not.toContain("clarification-only");
    });

    test("all three hosts render the installed Plan path and their Phase 5 reading instructions", () => {
        const inline = "On Codex and AGY, use the Phase 5 text already included in the loaded Skill.";
        for (const [body, plan, writing] of [
            [readFileSync(join(import.meta.dir, "../skills/plan-review/SKILL.md"), "utf8"), "${PARAX_ROOT}/skills/plan/SKILL.md",
                "On Claude, read the referenced writing Section if it has not already been loaded."],
            [readFileSync(codexSkillPath("plan-review"), "utf8"), "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan/SKILL.md", inline],
            [agySkillText("plan-review"), "${PARAX_SKILLS_ROOT:-$HOME/.gemini/config/plugins/parax/skills}/parax-plan/SKILL.md", inline],
        ] as const) {
            const start = body.indexOf("### Revisit requirements that need clarification");
            const section = flat(body.slice(start, body.indexOf("### Existing Code Leverage", start)));
            expect(section).toContain(`read the complete \`${plan}\``);
            expect(section).toContain(writing);
            expect(section).toContain("For a non-empty patch, stage the JSON");
            expect(section).not.toMatch(/\b(?:Read tool|use Write)\b/i);
        }
    });

    test("updates only changed non-empty base fields in the same PLAN_TEMP", () => {
        expect(output).toContain("Build one flat `PlanBaseUpdate` JSON object");
        expect(output).toContain("only fields whose confirmed non-empty string value actually changed");
        expect(output).toContain("Do not include `null`, unchanged fields, the title, `supersedes`, `restorePoint`");
        expect(output).toContain('parax-plan.ts" update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT"');
        expect(output).toContain('parax-plan.ts" read-revision "$PLAN_TEMP"');
        expect(output).toContain("Retain the last successful readback as `PLAN_SNAPSHOT`");
        expect(output).not.toContain("parax-plan.ts publish-revision");
    });
});

describe("review ledger write contract", () => {
    const planReview = flat(genParaxReviewLog("plan-review"));
    const engineeringReview = flat(genParaxReviewLog("plan-eng-review"));

    test("standalone Plan Review uses the bound idempotent writer", () => {
        expect(planReview).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        expect(planReview).toContain('parax-review-log.ts" write-plan-review "$PLAN_FILE"');
        expect(planReview).toContain('"critical_gaps":N');
        expect(planReview).toContain('"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>"');
        expect(planReview).toContain('"scope_proposed":N');
        expect(planReview).toContain('"scope_accepted":N');
        expect(planReview).toContain('"scope_deferred":N');
        expect(planReview).toContain("derives `type`, `plan`, `phase`, `status`, `ts`, and `commit`");
        expect(planReview).toContain("reuses only the latest valid record within the last seven days for each review type and phase");
        expect(planReview).toContain('"planReview":{"unresolved":N');
        expect(planReview).toContain('"outsideVoice":null');
        expect(planReview).toContain(
            '`{"source":"<subagent-only|codex-only|claude-only|agy-only>","findings":N,"consensus_confirmed":0,"consensus_disagree":0}`',
        );
        expect(planReview).toContain("otherwise it is `issues_open`");
        expect(planReview).toContain("optional Plan-bound `outside-voice` record in one transaction");
        expect(planReview).toContain('`source:"unavailable"` is never persisted');
        expect(planReview).not.toContain('"plan":"<basename>"');
        expect(planReview).not.toContain('"status":"<clean|issues_found>"');
        expect(planReview).not.toContain("codex-plan-review");
    });

    for (const skill of ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"]) {
        test(`${skill} displays and publishes one TypeScript report result`, () => {
            const dashboard = flat(genReviewDashboard(skill));
            const report = flat(genPlanFileReviewReport(skill));
            expect(dashboard).toContain('parax-review-log.ts" render-report "$PLAN_FILE"');
            expect(dashboard).toContain("`REVIEW_OUTPUT`");
            expect(dashboard).toContain("Display `REVIEW_OUTPUT.dashboard` verbatim");
            expect(dashboard).toContain("Do not query the database directly, calculate counts");
            expect(report).toContain("`REVIEW_OUTPUT.reportPath`");
            expect(report).toContain("Do not read the Ledger again or regenerate the report");
            expect(report).toContain('"$REPORT_PLAN_TEMP" "$REVIEW_REPORT_TEMP"');
            expect(report).toContain('"$PLAN_FILE" "$REPORT_PLAN_TEMP"');
            const commands = [...report.matchAll(/```bash (.*?)```/g)].map((block) => block[1]).join(" ");
            expect([...commands.matchAll(/parax-plan\.ts" ([\w-]+)/g)].map((match) => match[1]))
                .toEqual(["prepare-revision", "replace-review-report", "read-revision", "publish-revision", "read-published"]);
            expect(report).toContain("REPORT_PLAN_SNAPSHOT");
            expect(report).toContain("unique terminal `## PARAX REVIEW REPORT`");
            expect(report).toContain("Do not retain a `## PARAX CASE REPORT` node");
            expect((dashboard + report).match(/parax-review-log\.ts" render-report/g)).toHaveLength(1);
            expect((dashboard + report).match(/parax-review-log\.ts"? (?:dashboard|read)\b/g) ?? []).toHaveLength(0);
        });
    }

    test("plan-eng-review keeps its existing standalone writer contract", () => {
        expect(engineeringReview).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        expect(engineeringReview).toContain("an unlogged review equals an un-run review");
        expect(engineeringReview).toContain("requires planning-review records to carry a valid plan basename");
        expect(engineeringReview).toContain("generates the timestamp and current commit before publication");
        expect(engineeringReview).toContain('"critical_gaps":N');
        expect(engineeringReview).toContain('"mode":"<FULL_REVIEW|SCOPE_REDUCED>"');
        expect(engineeringReview).toContain('"status":"<clean|issues_open>"');
        expect(engineeringReview).not.toContain("plan_body_sha256");
    });
});

describe("Plan review Exit Gate command alignment", () => {
    for (const [skill, writer] of [
        ["plan-review", 'write-plan-review "$PLAN_FILE"'],
        ["plan-design-review", 'write-plan-design-review "$PLAN_FILE"'],
        ["plan-eng-review", "write"],
        ["plan-case-review", "write"],
    ] as const) {
        test(`${skill} checks the writer and the same report publication`, () => {
            const output = flat(genExitPlanModeGate(skill));
            expect(output).toContain(`Use this run's \`parax-review-log.ts ${writer}\` result or the ledger step's confirmation that all required records were saved.`);
            expect(output).toContain("Reuse this run's `REVIEW_OUTPUT`: confirm that `REVIEW_OUTPUT.dashboard` was displayed before the report at `REVIEW_OUTPUT.reportPath` was published.");
            expect(output).toContain("Do not repeat a confirmed write or render a second report.");
            expect(output).not.toContain('render-report "$PLAN_FILE"');
            expect(output).toContain("the final `**UNRESOLVED DECISIONS:**` block: a bullet for a current open item or `+ N unresolved from prior reviews` with N > 0.");
            expect(output).toContain("a Runs / Status / Findings table and VERDICT, MODE, and SCOPE lines.");
            expect(output).not.toContain('parax-review-log.ts dashboard "$PLAN_FILE"');
        });
    }
});

describe("review report replacement keeps CASE independent", () => {
    const output = flat(genPlanFileReviewReport("codex"));

    test("the shared writer owns replacement and ordering", () => {
        expect(output).toContain('parax-plan.ts" read-published');
        expect(output).toContain('parax-plan.ts" prepare-revision');
        expect(output).toContain('parax-plan.ts" replace-review-report');
        expect(output).toContain('parax-plan.ts" publish-revision');
        expect(output).toContain("atomically replaces that one published Plan");
        expect(output).toContain("Keep the independent CASE unchanged");
        expect(output).toContain("Review Report is the last second-level section");
        expect(output).toContain("Never delete, append, or reorder these sections");
    });

    test("publication validates the complete plan artifact", () => {
        expect(output).toContain('parax-plan.ts" read-revision "$PLAN_TEMP"');
        expect(output).toContain('parax-plan.ts" read-published "$PLAN_FILE"');
        expect(output).toContain("keep the report input, any remaining revision file, and the diagnostic");
    });

    test("historical rows come only from the ledger", () => {
        expect(output).toContain("For prior reviews, use the ledger fields directly");
    });

    test("the carry-over decisions line is mandatory and literal", () => {
        expect(output).toContain("MANDATORY — never omitted");
        expect(output).toContain("a bolded one does NOT count");
    });
});

describe("Plan Review Plan Direction and Outside Voice", () => {
    test("registers every Plan Review resolver in the production registry", () => {
        expect(RESOLVERS["PLAN_DIRECTION"]).toBe(genPlanDirection);
        expect(RESOLVERS["OUTSIDE_VOICE"]).toBeDefined();
        expect(RESOLVERS["PLAN_REVIEW_REQUIREMENT_CLARIFICATION"]).toBeDefined();
    });

    test("Claude obtains one closed-evidence outside result", () => {
        const claude = flat(genOutsideVoice(context({skillName: "plan-review", hostName: "claude"})));
        expect(claude).toContain("## Phase 5: Outside Voice");
        expect(claude).toContain("The current session performs the primary review and is not an Outside Voice");
        expect(claude).toMatch(/invoke it exactly once.*dispatch one fresh Claude/);
        expect(claude).toContain("same prompt file (`OUTSIDE_VOICE_PROMPT_FILE`) and instruct it to read the file in full");
        expect(claude).toContain("the latest strict PLAN_TEMP body");
        expect(claude).toContain("the complete current Plan Direction when one exists");
        expect(claude).toContain("the same first 30KB at a valid UTF-8 boundary");
        expect(claude).toContain("[PLAN TRUNCATED TO FIRST 30KB]");
        expect(claude).toContain("allow no further review dispatch");
        expect(claude).toContain("Do not include primary-review conclusions or another reviewer's output");
        expect(claude).toContain("360000ms Bash timeout");
        expect(claude).toContain("Do not dispatch Claude after a usable external result");
        expect(claude).toContain("source: <agent>-only");
        expect(claude).toContain("source: subagent-only");
        expect(claude).toContain("source: unavailable");
        expect(claude).toContain("both consensus counts are zero");
        expect(claude).toContain("Show every substantive outside finding and any disagreement");
        expect(claude).toContain("report their decision without asking again unless new evidence could change it");
        expect(claude).toContain("For each item that needs a decision, use AskUserQuestion with four options");
        expect(claude).not.toContain("parax-plan-review-voices.ts");
        expect(claude).not.toContain("perspective: blind");
        expect(claude).not.toContain("perspective: contextual");
    });

    test.each([
        ["codex", "Codex", "spawn_agent"],
        ["agy", "AGY", "invoke_subagent"],
    ] as const)("%s includes one external opinion and a native fallback", (hostName, local, tool) => {
        const text = flat(genOutsideVoice(context({skillName: "plan-review", hostName})));
        expect(text).toContain("## Phase 5: Outside Voice");
        expect(text).toContain(`parax-agent.ts" --host ${hostName} run review --agent "$REVIEW_AGENT"`);
        expect(text).toContain(`Do not dispatch ${local} after a usable external result`);
        expect(text).toContain(`fresh ${local} subagent with the ${tool}`);
        expect(text).toContain("source: <agent>-only");
    });

    test("historical report rows are scoped by current plan basename", () => {
        expect(flat(genPlanFileReviewReport("codex")), "Plan basename scoping is missing")
            .toContain("**Eng Review row** — aggregate `type:\"plan-eng-review\"` entries for the current plan basename.");
    });

    test("only record types with unresolved participate in the sum", () => {
        const output = flat(genPlanFileReviewReport("codex"));
        expect(output, "Unresolved-carrying record types are not named")
            .toContain("plan-review, plan-design-review, plan-case-review, and plan-eng-review");
        expect(output, "Other record types are not excluded from the unresolved sum")
            .toContain("carry no `unresolved` field");
    });
});
