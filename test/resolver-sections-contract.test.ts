/**
 * @fileoverview 验证动态构建片段的关键生产合同和宿主分支
 */
import {describe, expect, test} from "bun:test";
import {RESOLVERS, type BuildContext} from "../scripts/resolvers";
import {ALL_HOST_CONFIGS} from "../hosts";
import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";
import {genBaseBranchDetect} from "../scripts/resolvers/gen-base-branch-detect.ts";
import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";
import {genCoAuthorTrailer} from "../scripts/resolvers/gen-co-author-trailer.ts";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genPlanDirection} from "../scripts/resolvers/gen-plan-direction.ts";
import {genPlanReviewRequirementClarification} from "../scripts/resolvers/gen-plan-review-requirement-clarification.ts";
import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";
import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";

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

describe("anti-shortcut findings require user decisions", () => {
    for (const skill of ["review", "plan-eng-review", "plan-review"]) {
        test(`${skill} routes findings through AskUserQuestion`, () => {
            const output = flat(genAntiShortcut(skill));
            expect(output, "Finding-to-verdict routing rule is missing")
                .toMatch(/path from finding to verdict goes THROUGH AskUserQuestion/);
            expect(output, "Zero-findings bypass rule is missing")
                .toMatch(/Zero findings in every dimension is the only path/);
        });
    }

    test("review variants prohibit equivalent shortcuts", () => {
        const output = flat(genAntiShortcut("review"));
        expect(output).toContain("deleting or weakening a test to make the suite green");
        expect(output).toContain("narrowing a check so it can no longer fire");
        expect(output).toContain("marking a box ticked without doing the work behind it");
    });

    test("implement prohibits coding shortcuts instead of review shortcuts", () => {
        const output = flat(genAntiShortcut("implement"));
        expect(output).toContain("Don't skip verify before committing");
        expect(output, "Missing-test-evidence shortcut is not prohibited")
            .toContain("without reading the test that proves it");
        expect(output, "Missing-command-evidence shortcut is not prohibited")
            .toContain("without running the real test command and seeing the green output");
    });

    test("the three variants remain distinct", () => {
        expect(genAntiShortcut("plan-review")).not.toBe(genAntiShortcut("review"));
        expect(genAntiShortcut("implement")).not.toBe(genAntiShortcut("review"));
    });
});

describe("base branch detection", () => {
    for (const skill of ["review", "codex"]) {
        test(`${skill} runs the detector instead of hardcoding main`, () => {
            expect(genBaseBranchDetect(skill)).toContain("bin/parax-base-branch.ts");
        });

        test(`${skill} substitutes the detected BASE_BRANCH`, () => {
            expect(flat(genBaseBranchDetect(skill)))
                .toMatch(/[Ss]ubstitut\w+ the printed `BASE_BRANCH`/);
        });
    }

    test("Codex explains why an unresolved base invalidates the review gate", () => {
        expect(flat(genBaseBranchDetect("codex")))
            .toContain("makes `merge-base` empty and the diff, and therefore the review gate, meaningless");
    });

    test("the shared variant keeps the detector precedence", () => {
        const output = flat(genBaseBranchDetect("review"));
        expect(output).toContain("the open PR/MR's target branch");
        expect(output).toContain("`origin/main`, `origin/master`");
        expect(output).toContain("it falls back to `main`");
    });
});

describe("prerequisite offer in unattended sessions", () => {
    const output = flat(genBenefitsFrom());

    test("spawned sessions choose B instead of the recommended fallback", () => {
        expect(output, "Preamble fallback override is missing")
            .toContain("this overrides the preamble's AskUserQuestion failure fallback");
        expect(output, "Spawned-session choice is missing").toContain("Choose B instead");
    });

    test("headless sessions use the preamble BLOCKED rule", () => {
        expect(output).toContain("`headless` follows the preamble's BLOCKED rule");
        expect(output).toContain(
            'must end its final response with: "No plan on branch <branch> — run /plan first, then re-run this skill."',
        );
    });

    test("a declined offer is not repeated", () => {
        expect(output).toContain("Do not re-offer later in the session");
    });

    test("inline plan skips its Preamble and Handoff", () => {
        expect(output).toContain("skip plan's Preamble block");
        expect(output).toContain("its Phase 6: Handoff section");
    });

    test("an abandoned plan stops the caller", () => {
        expect(output).toContain("without a plan there is nothing for this skill to work on");
    });
});

describe("co-author trailer follows the target host", () => {
    test("Codex host uses the Codex trailer", () => {
        expect(genCoAuthorTrailer(context({hostName: "codex"})))
            .toBe("Co-Authored-By: OpenAI Codex <noreply@openai.com>");
    });

    test("Claude and an omitted host use the Claude trailer", () => {
        expect(genCoAuthorTrailer(context({hostName: "claude"})))
            .toBe("Co-Authored-By: Claude <noreply@anthropic.com>");
        expect(genCoAuthorTrailer(context()), "Omitted host did not default to Claude")
            .toBe("Co-Authored-By: Claude <noreply@anthropic.com>");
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

    test("a missing configured trailer throws", () => {
        const target = {...context({hostName: "claude"})};
        const host = ALL_HOST_CONFIGS.find((item) => item.name === "claude")!;
        const saved = host.coAuthorTrailer;
        try {
            (host as {coAuthorTrailer?: string}).coAuthorTrailer = undefined;
            expect(() => genCoAuthorTrailer(target)).toThrow(/no coAuthorTrailer/);
        } finally {
            (host as {coAuthorTrailer?: string}).coAuthorTrailer = saved;
        }
    });

    test("an unknown host throws", () => {
        expect(() => genCoAuthorTrailer(context({hostName: "nope"}))).toThrow(/Unknown host/);
    });
});

describe("counter-evidence absence is not proof", () => {
    const CONSUMERS = ["plan-review", "plan-eng-review", "plan-case", "implement", "review"];

    test("unlisted Skills receive an empty fragment", () => {
        expect(genCounterEvidence(context({skillName: "ship"}))).toBe("");
        expect(genCounterEvidence(context({skillName: "learn"}))).toBe("");
    });

    for (const skill of CONSUMERS) {
        const output = flat(genCounterEvidence(context({skillName: skill})));

        test(`${skill} marks a missing precedent without claiming nonexistence`, () => {
            expect(output, "Absence-versus-proof rule is missing")
                .toContain("absence is a signal, not a proof");
            expect(output, "Nonexistence claim is not prohibited")
                .toContain("Never state that no precedent EXISTS");
        });

        test(`${skill} records every exit path`, () => {
            expect(output).toContain("this step never exits silently");
        });

        test(`${skill} runs before the second opinion`, () => {
            expect(output).toContain("Run BEFORE the second-opinion step");
        });

        test(`${skill} keeps private identifiers out of public searches`, () => {
            expect(output).toMatch(/no project name(?:, no| or) internal identifiers/);
            if (skill === "plan-eng-review") {
                expect(output).not.toContain("Privacy gate (ask first)");
            } else {
                expect(output).toContain("Privacy gate (ask first)");
            }
        });

        test(`${skill} still grades discovered evidence`, () => {
            expect(output).toContain("Falsification does not replace the evidence grading");
        });
    }

    test("plan-eng-review keeps three searches with built-in first", () => {
        const output = flat(genCounterEvidence(context({skillName: "plan-eng-review"})));
        expect(output).toContain("Three targeted searches");
        expect(output).toContain("**built-in**");
        expect(output).toContain("that is a **scope reduction** finding");
    });

    test("review falsifies the proposed fix", () => {
        const output = flat(genCounterEvidence(context({skillName: "review"})));
        expect(output).toContain("try to falsify the fix you are about to recommend");
        expect(output).toContain("Recommending a dated pattern is worse than not fixing");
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

    test("tries Codex once and reuses the same Plan prompt only for fallback", () => {
        expect(output).toContain("planning-voice-plan-eng-review-<unique>.md");
        expect(output).toContain("complete latest strictly read `PLAN_TEMP` body");
        expect(output).toContain("Do not include Plan Direction, primary-review conclusions");
        expect(output).toContain("same prompt from the same file");
        expect(output.indexOf("parax-codex.ts run review high"))
            .toBeLessThan(output.indexOf("Only if Codex is unavailable or its attempt fails"));
        expect(output).toContain("Do not dispatch Claude after a usable Codex result");
        expect(output).not.toContain("-blind-<unique>.md");
        expect(output).not.toContain("-contextual-<unique>.md");
    });

    test("writes prompt files without an inline heredoc", () => {
        expect(output).toContain("Use Write, not a shell heredoc");
    });

    test("uses an outer timeout above the adapter clock", () => {
        expect(output).toContain("Bash timeout 360000, above");
    });

    test("presents outside findings before a user decision", () => {
        expect(output).toContain("do NOT auto-apply them, even");
        expect(output).toContain("Agreement with the outside voice is evidence, not permission to act");
        expect(output).toContain("BEFORE asking anything");
    });

    test("writes the existing outside-voice ledger record", () => {
        expect(output).toContain('"type":"outside-voice"');
        expect(output).toContain('"source":"codex-only|subagent-only"');
        expect(output).toContain('"plan":"<basename>"');
        expect(output).toContain('"findings":N');
        expect(output).toContain('"consensus_confirmed":0,"consensus_disagree":0');
    });

    test("does not modify plan.md evidence sections", () => {
        expect(output).toContain("**No document write.**");
        expect(output).toContain("Do NOT write or edit any `## Independent Review Evidence` section");
    });
});

describe("Plan Review nested Plan clarification", () => {
    const output = flat(genPlanReviewRequirementClarification());

    test("loads the complete Plan Skill but executes only the named shaping phases", () => {
        expect(output).toContain("Read tool to load the complete `${PARAX_ROOT}/skills/plan/SKILL.md`");
        for (const phase of [
            "Phase 1: Context Gathering",
            "Phase 2: Requirement Clarification",
            "Phase 2.5: Related Plan Discovery",
            "Phase 2.75: External Practices",
            "Phase 3: Premise Challenge",
            "Phase 4: Alternatives Generation",
            "Phase 4.5: Plan Synthesis",
        ]) {
            expect(output).toContain(`\`${phase}\``);
        }
        expect(output).toContain("Skip the Plan Skill's Preamble");
        expect(output).toContain("independent review, formal Plan write");
        expect(output).toContain("Decision Log, Learning, Exit, Handoff");
        expect(output).not.toContain("clarification-only");
    });

    test("continues without fabricated changes when the user declines or Plan is unavailable", () => {
        expect(output).toContain("do not ask again during this run");
        expect(output).toContain("Plan clarification is unavailable and continue this review");
        expect(output).toContain("never invent the missing Plan rules");
        expect(output).toContain("continue the current review without fabricating changes");
    });

    test("updates only changed non-empty base fields in the same PLAN_TEMP", () => {
        expect(output).toContain("Build one flat `PlanBaseUpdate` JSON object");
        expect(output).toContain("only fields whose confirmed non-empty string value actually changed");
        expect(output).toContain("Do not include `null`, unchanged fields, `supersedes`, `restorePoint`");
        expect(output).toContain('parax-plan.ts update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT"');
        expect(output).toContain('parax-plan.ts read-revision "$PLAN_TEMP"');
        expect(output).toContain("the same `PLAN_TEMP` path remains active");
        expect(output).not.toContain("parax-plan.ts publish-revision");
    });
});

describe("review ledger write contract", () => {
    const planReview = flat(genParaxReviewLog("plan-review"));
    const engineeringReview = flat(genParaxReviewLog("plan-eng-review"));

    test("standalone Plan Review uses the bound idempotent writer", () => {
        expect(planReview).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        expect(planReview).toContain('parax-review-log.ts write-plan-review "$PLAN_FILE"');
        expect(planReview).toContain('"critical_gaps":N');
        expect(planReview).toContain('"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>"');
        expect(planReview).toContain('"scope_proposed":N');
        expect(planReview).toContain('"scope_accepted":N');
        expect(planReview).toContain('"scope_deferred":N');
        expect(planReview).toContain("derives `type`, `plan`, `phase`, `status`, `ts`, and `commit`");
        expect(planReview).toContain("returns the existing records instead of appending duplicates");
        expect(planReview).toContain('"planReview":{"unresolved":N');
        expect(planReview).toContain('"outsideVoice":null');
        expect(planReview).toContain(
            '`{"source":"<codex+subagent|subagent-only|codex-only>","findings":N,"consensus_confirmed":N,"consensus_disagree":N}`',
        );
        expect(planReview).toContain("otherwise it is `issues_open`");
        expect(planReview).toContain("optional Plan-bound `outside-voice` record in one transaction");
        expect(planReview).toContain('`source:"unavailable"` is never persisted');
        expect(planReview).not.toContain('"plan":"<basename>"');
        expect(planReview).not.toContain('"status":"<clean|issues_found>"');
        expect(planReview).not.toContain("codex-plan-review");
    });

    for (const skill of ["plan-review", "plan-design-review", "plan-eng-review"]) {
        test(`${skill} displays and publishes one TypeScript report result`, () => {
            const dashboard = flat(genReviewDashboard(skill));
            const report = flat(genPlanFileReviewReport(skill));
            expect(dashboard).toContain('parax-review-log.ts render-report "$PLAN_FILE"');
            expect(dashboard).toContain("`REVIEW_OUTPUT`");
            expect(dashboard).toContain("Display `REVIEW_OUTPUT.dashboard` verbatim");
            expect(dashboard).toContain("keeps only records bound to this exact Plan");
            expect(dashboard).toContain("Plan Review, Outside Voice, Plan Eng Review, and Plan Design Review");
            expect(dashboard).toContain(
                'Outside Voice combines the exact Plan\'s `outside-voice` records with `phase:"plan-review"` or `phase:"plan-eng-review"`',
            );
            expect(dashboard).toContain("`source`, `findings`, and the consensus counts");
            expect(dashboard).toContain("displays the effective `skip_eng_review` value");
            expect(dashboard).toContain("Do not parse JSONL, calculate counts");
            expect(dashboard).toContain("`design-outside-voices` are audit-only");
            expect(report).toContain("`REVIEW_OUTPUT.reportPath`");
            expect(report).toContain("Review / Trigger / Why / Runs / Status / Findings table");
            expect(report).toContain("latest fresh Plan Review, Plan Design Review, and Plan Eng Review");
            expect(report).toContain("`eng review required`");
            expect(report).toContain("Do not read the Ledger again or regenerate the report");
            expect(report).toContain('"$REPORT_PLAN_TEMP" "$REVIEW_REPORT_TEMP"');
            expect(report).toContain('"$PLAN_FILE" "$REPORT_PLAN_TEMP"');
            expect(report).toContain("REPORT_PLAN_SNAPSHOT");
            expect(report).toContain("preserves an optional terminal `## PARAX CASE REPORT`");
            expect((dashboard + report).match(/parax-review-log\.ts render-report/g)).toHaveLength(1);
            expect((dashboard + report).match(/parax-review-log\.ts (?:dashboard|read)\b/g) ?? []).toHaveLength(0);
        });
    }

    test("plan-eng-review keeps its existing standalone writer contract", () => {
        expect(engineeringReview).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        expect(engineeringReview).toContain("an unlogged review equals an un-run review");
        expect(engineeringReview).toContain("retry once");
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
    ]) {
        test(`${skill} checks the writer and the same report publication`, () => {
            const output = flat(genExitPlanModeGate(skill));
            expect(output).toContain(`parax-review-log.ts ${writer}`);
            expect(output).toContain('parax-review-log.ts render-report "$PLAN_FILE"');
            expect(output).toContain("`REVIEW_OUTPUT.dashboard` was displayed");
            expect(output).toContain("`REVIEW_OUTPUT.reportPath` was published");
            expect(output).toContain("`UNRESOLVED DECISIONS: N`");
            expect(output).toContain("VERDICT, MODE, and SCOPE");
            expect(output).not.toContain('parax-review-log.ts dashboard "$PLAN_FILE"');
        });
    }

    test("keeps the existing Gate text for Codex", () => {
        const current = genExitPlanModeGate();
        expect(genExitPlanModeGate("codex")).toBe(current);
        expect(flat(current)).toContain("`parax-review-log.ts write` succeeded");
        expect(flat(current)).toContain("`parax-review-log.ts read` succeeded");
    });
});

describe("review report replacement preserves terminal CASE ordering", () => {
    const output = flat(genPlanFileReviewReport());

    test("the shared writer owns replacement and ordering", () => {
        expect(output).toContain("parax-plan.ts read-published");
        expect(output).toContain("parax-plan.ts prepare-revision");
        expect(output).toContain("parax-plan.ts replace-review-report");
        expect(output).toContain("parax-plan.ts publish-revision");
        expect(output).toContain("atomically replaces that one published Plan");
        expect(output).toContain("preserves an optional terminal `## PARAX CASE REPORT`");
        expect(output).toContain("without CASE, the report remains terminal");
        expect(output).toContain("Never delete, append, or reorder these sections");
    });

    test("publication validates the complete plan artifact", () => {
        expect(output).toContain('parax-plan.ts read-revision "$PLAN_TEMP"');
        expect(output).toContain('parax-plan.ts read-published "$PLAN_FILE"');
        expect(output).toContain("leaves the published Plan unchanged when publication has not begun");
        expect(output).toContain("preserves `REPORT_TEMP` plus `PLAN_TEMP`");
    });

    test("historical rows come only from the ledger", () => {
        expect(output).toContain("For prior reviews, use the JSONL fields directly");
    });

    test("the carry-over decisions line is mandatory and literal", () => {
        expect(output).toContain("MANDATORY — never omitted");
        expect(output).toContain("a bolded one does NOT count");
    });

    test("a missing plan skips report publication", () => {
        expect(output).toContain("skip this section silently — not every review runs against a plan");
    });
});

describe("Plan material engineering facts", () => {
    const output = flat(genPlanQuestionFormat());

    test("checks all four facts without re-asking established evidence", () => {
        for (const fact of [
            "The behavior that must change",
            "The behavior that must remain unchanged",
            "The included boundary and explicit non-goals",
            "The evidence that will prove completion",
        ]) {
            expect(output).toContain(fact);
        }
        expect(output).toContain("Never ask again for information that is already settled");
        expect(output).toContain("Ask one unresolved decision at a time through AskUserQuestion");
    });

    test("records a non-blocking unresolved fact in openQuestions", () => {
        expect(output).toContain("A non-blocking unknown belongs in `openQuestions`");
        expect(output).toContain("move every non-blocking unknown there");
    });

    test("stops when missing information prevents approach comparison", () => {
        expect(output).toContain("would make the approach comparison guesswork");
        expect(output).toContain("state exactly what is still required");
    });
});

describe("Plan semantic field and publication mapping", () => {
    const output = flat(genPlanSections());

    test("maps every accepted semantic field to one fixed heading", () => {
        const mappings = [
            ["problemStatement", "## Problem Statement"],
            ["motivation", "## Motivation"],
            ["constraints", "## Constraints"],
            ["narrowestWedge", "## Narrowest Wedge"],
            ["nonGoals", "## Non-goals"],
            ["premises", "## Premises"],
            ["approachesConsidered", "## Approaches Considered"],
            ["recommendedApproach", "## Recommended Approach"],
            ["risksAndDrawbacks", "## Risks & Drawbacks"],
            ["dependencies", "## Dependencies"],
            ["openQuestions", "## Open Questions"],
            ["successCriteria", "## Success Criteria"],
            ["distributionPlan", "## Distribution Plan"],
            ["nextSteps", "## Next Steps"],
        ];
        for (const [field, heading] of mappings) {
            expect(output).toContain(`\`${field}\``);
            expect(output).toContain(`\`${heading}\``);
        }
    });

    test("keeps formal structure and omission inside TypeScript", () => {
        expect(output).toContain("TypeScript owns the formal path, filename, metadata, Markdown headings");
        expect(output).toContain("Pass a non-empty string when a field has confirmed content and `null` when it does not");
        expect(output).toContain("TypeScript omits `null` fields");
        expect(output).not.toContain("containing only `sections` and `independentReviewEvidence`");
    });
});

describe("Plan Review Plan Direction and Outside Voice", () => {
    test("registers every Plan Review resolver in the production registry", () => {
        expect(RESOLVERS["PLAN_DIRECTION"]).toBeDefined();
        expect(RESOLVERS["OUTSIDE_VOICE"]).toBeDefined();
        expect(RESOLVERS["PLAN_REVIEW_REQUIREMENT_CLARIFICATION"]).toBeDefined();
    });

    test("Plan Direction uses TypeScript structure and host-specific Spec Review", () => {
        const claude = flat(genPlanDirection(context({
            skillName: "plan-review",
            hostName: "claude",
        })));
        const codex = flat(genPlanDirection(context({
            skillName: "plan-review",
            hostName: "codex",
        })));
        expect(claude).toContain("parax-plan-direction.ts archive-candidates");
        expect(claude).toContain('parax-plan-direction.ts write "$PLAN_DIRECTION_INPUT"');
        expect(claude).toContain('parax-plan-direction.ts read "$PLAN_DIRECTION"');
        expect(claude).toContain("Accepted and Deferred lists are derived from `scopeDecisions`");
        expect(claude).toContain("dispatch one fresh Claude with the Agent tool");
        expect(claude).toContain("Run at most three review rounds");
        expect(claude).toContain("two consecutive rounds report the same unresolved issue");
        expect(claude).toContain("parax-spec-review.ts write");
        expect(claude).toContain("This write is best-effort");
        expect(codex).toContain("Spec Review unavailable on the Codex host");
        expect(codex).not.toContain("Agent tool");
        expect(codex).not.toContain("parax-spec-review.ts write");
    });

    test("Claude runs same-evidence outside voices in order and Codex retains the phase", () => {
        const claude = flat(genOutsideVoice(context({
            skillName: "plan-review",
            hostName: "claude",
        })));
        const codex = flat(genOutsideVoice(context({
            skillName: "plan-review",
            hostName: "codex",
        })));

        expect(claude).toContain("## Phase 5: Outside Voice");
        expect(claude).toContain("The current session performs the primary review and is not an Outside Voice");
        expect(claude).toContain("Run fresh Claude first in the foreground");
        expect(claude.indexOf("Run fresh Claude first"))
            .toBeLessThan(claude.indexOf("run Codex second when enabled and available"));
        expect(claude).toContain("byte-for-byte identical input");
        expect(claude).toContain("the latest strict PLAN_TEMP body");
        expect(claude).toContain("the complete current Plan Direction when one exists");
        expect(claude).toContain("the same first 30KB at a valid UTF-8 boundary");
        expect(claude).toContain("[PLAN TRUNCATED TO FIRST 30KB]");
        expect(claude).toContain("disables every reviewer tool at runtime");
        expect(claude).toContain("tools, skills, agents, and additional review dispatch");
        expect(claude).toContain("must not contain primary-review conclusions or either Outside Voice output");
        expect(claude).toContain("Finish both attempted calls before synthesis");
        expect(claude).toContain("parax-plan-review-voices.ts high claude");
        expect(claude).toContain("use `TaskOutput` with `block:true` as the only wait path");
        expect(claude).toContain("source: codex+subagent");
        expect(claude).toContain("source: subagent-only");
        expect(claude).toContain("source: codex-only");
        expect(claude).toContain("source: unavailable");
        expect(claude).toContain("A missing output can never confirm an issue");
        expect(claude).toContain("A critical issue from only one output remains visible");
        expect(claude).toContain("Agreement is evidence, not permission to modify the Plan");
        expect(claude).toContain("[codex-disabled]");
        expect(claude).not.toContain("perspective: blind");
        expect(claude).not.toContain("perspective: contextual");
        expect(claude).not.toContain("fallback");

        expect(codex).toContain("## Phase 5: Outside Voice");
        expect(codex).toContain("Run fresh Claude first in the foreground");
        expect(codex).toContain("parax-plan-review-voices.ts high codex");
        expect(codex).toContain("synchronously in one foreground shell command without a host timeout");
        expect(codex).toContain("The shell command itself is the only wait path");
        expect(codex).toContain("never starts Codex as its own Outside Voice");
        expect(codex).not.toContain("TaskOutput");
        expect(codex).toContain("source: subagent-only");
        expect(codex).toContain("source: unavailable");
        expect(codex).not.toContain("outside voices unavailable");
        expect(codex).not.toContain("Agent tool");
        expect(codex).not.toContain("parax-codex.ts run review high");
    });

    test("historical report rows are scoped by current plan basename", () => {
        expect(flat(genPlanFileReviewReport()), "Plan basename scoping is missing")
            .toContain("first scope both types to the current plan basename");
    });

    test("only record types with unresolved participate in the sum", () => {
        const output = flat(genPlanFileReviewReport());
        expect(output, "Unresolved-carrying record types are not named")
            .toContain("plan-review, plan-design-review, and plan-eng-review");
        expect(output, "Other record types are not excluded from the unresolved sum")
            .toContain("carry no `unresolved` field");
    });
});
