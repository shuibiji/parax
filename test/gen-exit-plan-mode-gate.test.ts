/**
 * @fileoverview 验证六个入口退出计划模式时核对的本轮结果
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {applyPathRewrites, skillInvocationPattern} from "../scripts/host-docs.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";

const skills = ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review", "autoplan", "codex"];

describe("genExitPlanModeGate", () => {
    for (const skill of skills) {
        test.each(["claude", "codex", "agy"] as const)(`%s places the ${skill} gate after the report or self-check`, (name) => {
            const host = getHostConfig(name);
            const dir = join(claudeProductRoot(), "skills", skill);
            const main = name === "agy" ? agySkillText(skill)
                : readFileSync(name === "claude" ? join(dir, "SKILL.md") : codexSkillPath(skill), "utf8");
            let before = skill === "autoplan" ? "Complete the applicable phase Section self-checks." : "## Section self-check";
            if (skill !== "autoplan") {
                const report = applyPathRewrites(genPlanFileReviewReport(skill), host)
                    .replace(skillInvocationPattern(skills), (_match, _prefix, target) => host.skillPrefix + target);
                const body = name === "claude" && skill !== "codex" ? readFileSync(join(dir, "sections/review-sections.md"), "utf8") : main;
                expect(body.includes(report), `${name} ${skill} report`).toBe(true);
                if (skill === "codex") {
                    expect(report).toMatch(/Unresolved-decisions status \(MANDATORY[^\n]+never omitted; the report's final non-whitespace\s+line[\s\S]+exact unbolded line `NO UNRESOLVED DECISIONS`/);
                    before = report;
                }
            }
            const start = main.lastIndexOf(before);
            expect(start).toBeGreaterThanOrEqual(0);
            const gate = applyPathRewrites(genExitPlanModeGate(skill, name), host);
            expect(main.indexOf(gate)).toBeGreaterThanOrEqual(start + before.length);
            if (name === "codex") {
                expect(gate).toContain('bun "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-plan.ts" read-published "$PLAN_FILE"');
                expect(gate).not.toContain("ExitPlanMode");
            }
        });

        test(`${skill} skips without a Plan and blocks on missing results or a broken ledger`, () => {
            const gate = genExitPlanModeGate(skill).replace(/\s+/g, " ");
            expect(gate).toContain("If no Plan is selected for this invocation, skip the checks below.");
            expect(gate).toContain("If a required item is missing or failed, finish only the missing work before exiting.");
            expect(gate).toContain("A malformed, ambiguous, or unreadable ledger blocks exit. Report its error; do not treat it as empty history.");
            expect(gate).toContain("Leave plan mode only after the applicable checks pass.");
        });

        test(`${skill} checks this report in the strict snapshot after the latest write`, () => {
            const gate = genExitPlanModeGate(skill).replace(/\s+/g, " ");
            expect(gate).toContain("Confirm that this run's report was published to the selected `PLAN_FILE`. If publication is uncertain, follow the report's recovery instructions first.");
            expect(gate).toContain("Use the strict snapshot taken after the latest write to that Plan, normally `REPORT_PLAN_SNAPSHOT`.");
            expect(gate).toContain("If publication is confirmed but you have no such snapshot, complete the strict readback with");
            expect(gate).toContain("If that read failed earlier, resolve its error before retrying it.");
            expect(gate).toContain("Find this run's `## PARAX REVIEW REPORT` in the snapshot's `body`. The strict read has already verified that the report section is unique and last and that the Plan has no `## PARAX CASE REPORT` section.");
        });

        test(`${skill} requires the unresolved status to end the report`, () => {
            const gate = genExitPlanModeGate(skill).replace(/\s+/g, " ");
            expect(gate).toContain("Check the report's final non-whitespace line. It must be the exact unbolded `NO UNRESOLVED DECISIONS`, or the last line of the final `**UNRESOLVED DECISIONS:**` block: a bullet for a current open item or `+ N unresolved from prior reviews` with N > 0.");
            expect(gate).toContain("A bolded sentinel, trailing report prose, or a missing status fails this gate.");
        });
    }

    test("each standalone review checks its own saved records and the same rendered report", () => {
        for (const [skill, writer] of [
            ["plan-review", 'write-plan-review "$PLAN_FILE"'],
            ["plan-design-review", 'write-plan-design-review "$PLAN_FILE"'],
            ["plan-case-review", "write"],
            ["plan-eng-review", "write"],
        ] as const) {
            const gate = genExitPlanModeGate(skill);
            expect(gate).toContain(`Use this run's \`parax-review-log.ts ${writer}\` result or the ledger step's confirmation that all required records were saved.`);
            expect(gate).toContain("Reuse this run's `REVIEW_OUTPUT`: confirm that `REVIEW_OUTPUT.dashboard` was displayed before the report at `REVIEW_OUTPUT.reportPath` was published.");
        }
    });

    test("design review skips the gate but preserves confirmed reference changes when no UI is in scope", () => {
        expect(genExitPlanModeGate("plan-design-review")).toContain("If the design review found no UI in scope, skip the checks below. Publish and read back any confirmed changes to design references as the review requires.");
    });

    test("Autoplan uses its saved batch, separate Case records and the same published report", () => {
        const output = genExitPlanModeGate("autoplan").replace(/\s+/g, " ");
        expect(output).toContain("a Runs / Status / Findings table and VERDICT, MODE, and SCOPE lines.");
        expect(output).toContain('Use the `ledgerPath` and `records` returned by `parax-review-log.ts write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT"` to confirm this Plan\'s batch was saved.');
        expect(output).toContain('Separately confirm the Case `parax-review-log.ts write` saved the `plan-case-review` record with `via:"autoplan"` and any applicable Case outside-voice record.');
        expect(output).toContain("If the Case record is missing, do not repeat the batch. Check the report's exact independent CASE link in the published snapshot.");
        expect(output).toContain("Reuse this run's `REVIEW_OUTPUT`: confirm that `REVIEW_OUTPUT.dashboard` was displayed before the report at `REVIEW_OUTPUT.reportPath` was published. Do not repeat a confirmed write or render a second report.");
    });

    test.each(["claude", "codex", "agy"])("%s checks only an authorized Plan report and reuses the strict read after its write", (host) => {
        const output = genExitPlanModeGate("codex", host).replace(/\s+/g, " ");
        expect(output).toContain("For this skill, the checks apply only to an authorized report published to the selected Plan. Skip them when this invocation calls for no Plan report. If a required publication failed or its outcome is still unknown, follow the report's recovery instructions and leave the dependent exit pending.");
        expect(output).toContain("a Runs / Status / Findings table and a VERDICT line (with <AGENT> / CROSS-MODEL when applicable). In-body prose about outside voice or external review findings does not count.");
        expect(output).toContain("Confirm this run's `parax-review-log.ts write` succeeded and reuse the strict `parax-review-log.ts read` result obtained after that write. A validated empty array means no review history.");
    });

    test("fallback read passes the runtime and selected Plan paths as single arguments", () => {
        const command = genExitPlanModeGate("codex").match(/`(bun [^`]+read-published "\$PLAN_FILE")`/)?.[1];
        expect(command).toBeDefined();
        const root = "/runtime with spaces";
        const plan = "/plans/selected plan.md";
        const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", `bun() {
    printf '%s\\n' "$@"
}
${command}`], {
            env: {...process.env, PARAX_ROOT: root, PLAN_FILE: plan},
            encoding: "utf8",
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim().split("\n")).toEqual([
            `${root}/bin/parax-plan.ts`, "read-published", plan,
        ]);
    });
});

test("AGY uses native questions and exits only after the blocking checks", () => {
    const gate = genExitPlanModeGate("codex", "agy");
    expect(gate).toContain("Leave plan mode only after the applicable checks pass. Use ask_question");
    expect(gate).not.toContain("ExitPlanMode");
});
