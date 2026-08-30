/**
 * @fileoverview 验证动态构建片段的关键生产合同和宿主分支
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
import {ALL_HOST_CONFIGS} from "../hosts";
import codexHost from "../hosts/codex.ts";
import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";
import {genBaseBranchDetect} from "../scripts/resolvers/gen-base-branch-detect.ts";
import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";
import {genCoAuthorTrailer} from "../scripts/resolvers/gen-co-author-trailer.ts";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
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

    test("inline plan skips its Preamble and Next Steps", () => {
        expect(output).toContain("skip plan's Preamble block");
        expect(output).toContain("its Next Steps section");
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

        test(`${skill} uses generalized terms after a privacy gate`, () => {
            expect(output).toContain("no project name, no");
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

describe("planning outside-voice availability and independence", () => {
    for (const skill of ["plan-review", "plan-eng-review"]) {
        const output = flat(genOutsideVoice(context({skillName: skill, hostName: "claude"})));

        test(`${skill} branches on exitCode instead of available`, () => {
            expect(output).toContain("parse its JSON `exitCode`");
            expect(output).toContain("Never infer availability from the `available` field alone");
        });

        test(`${skill} keeps a fresh Claude subagent when Codex is disabled`, () => {
            expect(output).toContain("If `disabled`, do not probe or invoke Codex");
            expect(output).toContain("Keep the Claude subagent only");
            expect(output).toContain("Claude subagent (Agent tool, foreground)");
        });

        test(`${skill} uses one complete base with asymmetric context`, () => {
            expect(output).toContain("planning-voice-");
            expect(output).toContain("-blind-<unique>.md");
            expect(output).toContain("-contextual-<unique>.md");
            expect(output).toContain("copy that marked common-base block byte-for-byte");
            expect(output).toContain("Do not include the blind reviewer's output in the contextual prompt");
            expect(output).toMatch(/primary|plan author|earlier plan-review/i);
        });

        test(`${skill} writes prompt files without an inline heredoc`, () => {
            expect(output).toContain("Write tool");
            expect(output).toMatch(/NOT an inline heredoc[\s\S]{0,50}shell never interpolates plan content/);
        });

        test(`${skill} uses an outer timeout above the adapter clock`, () => {
            expect(output).toContain("Bash timeout 360000 — above");
        });

        test(`${skill} presents outside findings before a user decision`, () => {
            expect(output).toContain("do NOT auto-apply them, even");
            expect(output).toContain("Agreement across blind and contextual review is a complementary signal");
            expect(output).toContain("BEFORE asking anything");
        });
    }

    test("standalone review phases write outside-voice ledger records", () => {
        for (const skill of ["plan-review", "plan-eng-review"]) {
            const output = flat(genOutsideVoice(context({skillName: skill, hostName: "claude"})));
            expect(output, `${skill} has no ledger write`).toContain('"type":"outside-voice"');
            expect(output).toContain('"source":"codex+subagent|codex-only|subagent-only|unavailable"');
        }
    });

    test("independent reviews do not modify plan.md evidence sections", () => {
        const output = flat(genOutsideVoice(context({skillName: "plan-review", hostName: "claude"})));
        expect(output).toContain("**No document write.**");
        expect(output).toContain("Do NOT write or edit any `## Independent Review Evidence` section");
    });
});

describe("review ledger write contract", () => {
    for (const skill of ["plan-review", "plan-eng-review"]) {
        const output = flat(genParaxReviewLog(skill));

        test(`${skill} writes in plan mode`, () => {
            expect(output).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        });

        test(`${skill} treats an unlogged review as un-run`, () => {
            expect(output).toContain("an unlogged review equals an un-run review");
        });

        test(`${skill} retries one failed write and reports the second failure`, () => {
            expect(output).toContain("retry once");
            expect(output).toContain("stop and tell user the ledger was not");
        });

        test(`${skill} requires a valid plan basename`, () => {
            expect(output).toContain("requires planning-review records to carry a valid plan basename");
            expect(output).toContain("All substituted fields remain this instruction's job");
            expect(output).not.toContain("plan_body_sha256");
        });

        test(`${skill} treats an omitted via as standalone`, () => {
            expect(output).toContain("absence of `via` means standalone");
        });
    }

    test("engineering review records critical_gaps", () => {
        expect(genParaxReviewLog("plan-eng-review")).toContain('"critical_gaps":N');
        expect(genParaxReviewLog("plan-review")).not.toContain('"critical_gaps":N');
    });
});

describe("review report replacement preserves terminal CASE ordering", () => {
    const output = flat(genPlanFileReviewReport());

    test("the shared writer owns replacement and ordering", () => {
        expect(output).toContain("parax-plan-artifact.ts snapshot-durable");
        expect(output).toContain("parax-plan-artifact.ts revision-prepare");
        expect(output).toContain("parax-plan-artifact.ts report-replace-staged");
        expect(output).toContain("parax-plan-artifact.ts plan-replace");
        expect(output).toContain("rejects a concurrent durable change");
        expect(output).toContain("atomically replaces that one file once");
        expect(output).toContain("preserves an optional terminal `## PARAX CASE REPORT`");
        expect(output).toContain("without CASE, the report remains terminal");
        expect(output).toContain("Never delete, append, or reorder these sections");
    });

    test("publication validates the complete plan artifact", () => {
        expect(output).toContain('parax-plan-artifact.ts check "$PLAN_TEMP"');
        expect(output).toContain("parax-plan-artifact.ts check-durable");
        expect(output).toContain("leaves the durable Plan unchanged");
        expect(output).toContain("preserves `REPORT_TEMP`, `PLAN_TEMP`, and `PLAN_BASE`");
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
            "What behavior must change",
            "What behavior must remain unchanged",
            "What scope is included in this Plan",
            "How completion will be verified",
        ]) {
            expect(output).toContain(fact);
        }
        expect(output).toContain("Do not ask when the request or repository evidence already answers it");
        expect(output).toContain("Ask one decision at a time via AskUserQuestion");
    });

    test("records a non-blocking unresolved fact in openQuestions", () => {
        expect(output).toContain("record it in `openQuestions`");
        expect(output).toContain("not required to compare approaches");
    });

    test("stops when missing information prevents approach comparison", () => {
        expect(output).toContain("prevents a responsible approach comparison");
        expect(output).toContain("state exactly what information is still required");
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

    test("keeps formal structure and publication inside TypeScript", () => {
        expect(output).toContain("TypeScript owns the formal path, filename, metadata, Markdown headings");
        expect(output).toContain("write one closed semantic JSON object");
        expect(output).toContain("containing only `sections` and `independentReviewEvidence`");
    });

    test("derives current-branch Supersedes without modifying the prior Plan", () => {
        expect(output).toContain("strictly parses the most recently modified one");
        expect(output).toContain("writes its filename in `Supersedes`");
        expect(output).toContain("The prior Plan remains unchanged");
    });

    test("records one optional independent review only when usable", () => {
        expect(output).toContain("When the optional independent review returned one usable result");
        expect(output).toContain("otherwise pass `null`");
    });

    test("publishes durably and strictly reads the formal Plan", () => {
        expect(output).toContain("acquires the Plan-family lock");
        expect(output).toContain("atomically renames it");
        expect(output).toContain("strictly reads the formal Plan before returning its path");
        expect(output).toContain("Concurrent publications receive distinct canonical filenames");
    });
});

describe("Codex planning review and report fields", () => {
    test("Codex keeps OUTSIDE_VOICE with single-host content", () => {
        expect(codexHost.suppressedResolvers).not.toContain("OUTSIDE_VOICE");
        const output = genOutsideVoice(context({
            skillName: "plan-review",
            hostName: "codex",
        }));
        expect(output).toContain("[external-claude-unavailable]");
        expect(output).toContain("Cross-model: N/A");
        expect(output).toContain("single-host review");
        expect(output).not.toContain("Agent tool");
        expect(output).not.toContain("parax-codex.ts run");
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
