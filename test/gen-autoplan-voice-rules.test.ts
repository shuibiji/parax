/**
 * @fileoverview 验证 Autoplan 复核片段的宿主分支与参数边界
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genPlanningVoicePass, genPlanningVoicePreflight} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

const ctx: BuildContext = {skillName: "autoplan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};
const fragments = ["setup", "plan-review", "eng-review", "classification", "phase-order",
    "user-challenge-trigger", "eng-architecture-override", "outside-skip", "verification",
    "final-summary", "audit", "important-gates"];

describe("Autoplan voice fragments", () => {
    for (const hostName of ["claude", "codex"]) {
        test.each(fragments)(`${hostName} renders %s`, (fragment) => {
            const output = genAutoplanVoiceRules({...ctx, hostName}, fragment);
            expect(output.length).toBeGreaterThan(0);
            expect(output).not.toContain("undefined");
        });
        test.each([undefined, "", "unknown", "constructor", "__proto__"])(
            `${hostName} rejects fragment %s`, (fragment) => {
                expect(() => genAutoplanVoiceRules({...ctx, hostName}, fragment)).toThrow();
            },
        );
    }
    test.each(["claude", "codex"])("%s preserves four phases and one final business gate", (hostName) => {
        const own = {...ctx, hostName};
        const order = genAutoplanVoiceRules(own, "phase-order");
        expect(order).toContain("plan-review → conditional plan-design-review → plan-case-review → plan-eng-review → Final Gate");
        expect(genAutoplanVoiceRules(own, "classification")).toContain("Every decision is classified:");
        const verification = genAutoplanVoiceRules(own, "verification");
        expect(verification).toContain("text-only or unavailable");
        expect(verification).toContain("verify the complete saved and reviewed CASE at its exact `CASE_FILE` reference, its coverage of the current Plan and any applicable visual associations");
        const summary = genAutoplanVoiceRules(own, "final-summary");
        expect(summary).toContain("### Decisions: N total (M mechanical · K taste · J user challenges)");
        expect(summary).toContain("### Auto-Decided: A decisions");
        expect(summary).toContain("If there was no UI scope, report only that the design phase was skipped.");
        expect(summary).toContain("plan-case-review: <summary> · CASE <exact reference of the saved and reviewed CASE> · actual review source and limits");
        expect(summary).toContain("If another viable option was found, describe its downstream impact. Otherwise, mention any known limitation of the original approach.");
        const gates = genAutoplanVoiceRules(own, "important-gates").replace(/\s+/g, " ");
        expect(gates).toContain("One final business approval gate");
        expect(gates).toContain("retain disputed premises and every User Challenge for the final gate");
        expect(gates).toContain("Every other business question raised by a loaded Skill follows the three-way classification.");
        expect(gates).toContain("If adopting a design image preserves the user's stated direction, auto-decide its approval as Taste");
        expect(gates).toContain("If it would change that direction, apply the user-challenge trigger and keep the original requirement until the user accepts the change at the final gate.");
        expect(gates).not.toContain("premise confirmation (Phase 1)");
        expect(gates).toContain("Privacy and authorization for actual external actions follow their owning public permission rules, not this automatic business classification.");
        expect(verification).toContain("An image that would change the user's stated direction stays a proposal until the user accepts it at the final gate.");
        expect(genAutoplanVoiceRules(own, "plan-review")).toContain("before the eleven checks");
        const engineering = genAutoplanVoiceRules(own, "eng-review");
        expect(engineering).toContain("before Architecture");
        expect(engineering.replace(/\s+/g, " ")).toContain("the exact CASE saved, read back, and reviewed in the preceding phase");
        expect(engineering).toContain("omit the five-column failure modes section when there are no new code paths");
        expect(genAutoplanVoiceRules(own, "plan-review")).toContain("omit the seven-column failure modes section when there are no entries");
        const setup = genAutoplanVoiceRules(own, "setup");
        expect(setup).toContain("after actual CASE preparation, save checks, and counter-evidence");
        expect(setup).toContain("before the complete behavioral primary review");
        expect(setup).toContain("When contextual review runs, include only preparation observations,");
        expect(setup).toContain("not invented primary conclusions");
        expect(setup).toContain("Keep the existing host downgrade and full primary review.");
    });

    test.each(["claude", "codex"])("%s planning fragments reuse the shared review protocol", (hostName) => {
        const own = {...ctx, hostName};
        expect(genAutoplanVoiceRules(own, "setup")).toContain(genPlanningVoicePreflight(own));
        expect(genAutoplanVoiceRules(own, "plan-review")).toContain(genPlanningVoicePass(own, "plan-review"));
        expect(genAutoplanVoiceRules(own, "eng-review")).toContain(genPlanningVoicePass(own, "plan-eng-review"));
    });

    test("Claude needs both voices for a User Challenge and treats a one-voice direction change as Taste", () => {
        /**
         * 生成 Claude 宿主的指定片段，并把连续空白换成一个空格
         * @param fragment 片段名称
         */
        const flat = (fragment: string): string => genAutoplanVoiceRules(ctx, fragment).replace(/\s+/g, " ");
        expect(flat("classification")).toContain("that meets the user-challenge trigger: both voices recommend it. If only one voice recommends that change, it is a Taste decision instead.");
        expect(flat("user-challenge-trigger")).toContain("when both voices recommend the same change to the user's stated direction; if only one voice recommends that change, it is a Taste decision.");
        expect(flat("eng-architecture-override")).toContain("if both voices recommend the same change to the user's stated direction → USER CHALLENGE; if only one voice recommends that change → TASTE.");
        for (const fragment of ["plan-review", "eng-review"]) {
            expect(flat(fragment)).toContain("When both voices recommend the same change to the user's stated direction → USER CHALLENGE, never auto-decided.");
            expect(flat(fragment)).toContain("If only one voice recommends that change, it is a Taste decision: the user's original direction stays the default and the change is shown at the final gate.");
        }
        const skip = flat("outside-skip");
        expect(skip).toStartWith("Skip `## Phase 5: Outside Voice` in standalone plan-review and `## Outside Voice — Independent Challenge` in standalone plan-eng-review.");
        expect(skip).toContain("use only the results available in that phase");
        expect(skip).toContain("use the existing Design Runtime entry's Autoplan branch with the parent preflight and preceding requirement findings");
        expect(skip).toContain("Keep plan-case-review on its own review path.");
        expect(flat("final-summary")).toContain("actual sources");
        expect(flat("audit")).toContain("Use the two counts returned for that phase; both are zero when fewer than two voices were usable.");
        for (const [phase, total] of [["plan-review", 5], ["plan-eng-review", 6]] as const) {
            expect(flat("final-summary")).toContain(`- ${phase}: <summary> · Outside review: <actual source and any limitation; summarize only usable opinions> · consensus <X/${total} confirmed with both voices, otherwise N/A>`);
        }
    });

    test("Codex treats a single-host direction change as Taste", () => {
        /**
         * 生成 Codex 宿主的指定片段，并把连续空白换成一个空格
         * @param fragment 片段名称
         */
        const flat = (fragment: string): string => genAutoplanVoiceRules({...ctx, hostName: "codex"}, fragment).replace(/\s+/g, " ");
        const classification = flat("classification");
        expect(classification).toContain("both voices recommend the same change to the user's stated direction:");
        expect(classification).not.toContain("**What the user said**");
        expect(classification).toContain("security or feasibility risk");
        expect(classification).toContain("its recommendation to change the user's direction does not meet the trigger and is a Taste decision instead.");
        expect(flat("user-challenge-trigger")).toContain("this host has only the single-host review, so its recommendation to change direction is handled as a Taste decision.");
        expect(flat("eng-architecture-override")).toContain("a host-only recommendation that changes the user's stated direction → TASTE");
        expect(flat("plan-review")).toContain("A single-host recommendation that changes the user's stated premise, scope, or approach is a Taste decision");
        expect(flat("eng-review")).toContain("A single-host recommendation that changes the user's stated direction is a Taste decision");
    });

    test.each(["claude", "codex"])("%s retains stated direction until final acceptance in every decision fragment", (hostName) => {
        for (const fragment of ["classification", "user-challenge-trigger", "eng-architecture-override", "plan-review", "eng-review"]) {
            const text = genAutoplanVoiceRules({...ctx, hostName}, fragment).replace(/\s+/g, " ");
            const rule = "A change to the user's stated direction is only a recommendation until the user accepts it at the final gate; retain the original requirement meanwhile";
            if (fragment === "user-challenge-trigger") {
                expect(text).toEndWith(rule);
            } else {
                expect(text).toContain(`${rule}.`);
            }
        }
    });
    test("Claude passes parent preflight and actual design results through the original design entry", () => {
        const setup = genAutoplanVoiceRules(ctx, "setup").replace(/\s+/g, " ");
        expect(setup).toContain("all applicable phases, including the existing Design Runtime entry's Autoplan branch");
        expect(setup).toContain("preceding requirement findings only to contextual Codex");
        expect(genAutoplanVoiceRules(ctx, "verification")).toContain("seven-check scorecard with actual source and degradation");
        expect(genAutoplanVoiceRules(ctx, "final-summary")).toContain("design scorecard <actual results> · source <actual source> · limits <actual limits>");
    });
    test("Codex runs seven design checks locally and reports visual limits without an external review", () => {
        const own = {...ctx, hostName: "codex"};
        const setup = genAutoplanVoiceRules(own, "setup");
        expect(setup).toContain("Design Runtime provides no external design review on this host.");
        expect(setup).toContain("If the Plan includes UI, run all seven design checks on this host after visual work and report `Cross-model: N/A`.");
        const skip = genAutoplanVoiceRules(own, "outside-skip");
        expect(skip).toStartWith("On this host, standalone plan-review and plan-eng-review have no outside-review section to skip.");
        expect(skip).toContain("Run each inline review once at full depth without substituting another local agent.");
        expect(genAutoplanVoiceRules(own, "verification")).toContain("plan-design-review: actual host-only design checks with `Cross-model: N/A`");
        expect(genAutoplanVoiceRules(own, "final-summary")).toContain("design checks <actual host-only results> · Cross-model: N/A · visual limits <what could not be checked, if anything>");
    });

    test("uses Claude when the host is omitted", () => {
        for (const fragment of fragments) {
            expect(genAutoplanVoiceRules(ctx, fragment))
                .toBe(genAutoplanVoiceRules({...ctx, hostName: "claude"}, fragment));
        }
    });
    test("Codex reports unavailable voices through the parent transaction", () => {
        const audit = genAutoplanVoiceRules({...ctx, hostName: "codex"}, "audit");
        expect(audit).toContain("voice verdict for that phase (`status`: `clean` or `issues_found`)");
        expect(audit).toContain('source: "unavailable"');
        expect(audit).toContain("consensusConfirmed: 0");
        expect(audit).toContain("consensusDisagree: 0");
        expect(audit).toContain("write-autoplan");
        expect(audit).toContain("Do not publish separate voice rows");
    });
});
