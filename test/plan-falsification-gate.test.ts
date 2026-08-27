/**
 * @fileoverview 验证计划证伪闸的判决、失败处理和证据要求
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const STEP3 = "## Step 3 — Falsification Gate";
const STEP4 = "## Step 4 — Gate Outcome";

/**
 * 读取计划技能正文
 * @returns 计划技能正文
 */
function skill(): string {
    return readFileSync(join(REPO, "skills/plan/SKILL.md"), "utf8");
}

/**
 * 提取指定步骤直至下一个二级标题
 * @param heading 步骤标题
 * @returns 步骤正文
 */
function step(heading: string): string {
    const text = skill();
    const from = text.indexOf(heading);
    if (from < 0) {
        throw new Error(`Missing heading: ${heading}`);
    }
    const end = text.indexOf("\n## ", from + heading.length);
    const body = end < 0 ? text.slice(from) : text.slice(from, end);
    if (body.trim().length < 200) {
        throw new Error(`Section is unexpectedly short: ${heading} (${body.length})`);
    }
    return body;
}

/**
 * 提取判决表中的指定行
 * @param name 判决名称
 * @returns 判决表行
 */
function verdictRow(name: string): string {
    const match = new RegExp(`\\|\\s*\\*\\*${name}\\*\\*\\s*\\|[^\\n]*`).exec(step(STEP4));
    if (!match) {
        throw new Error(`Missing verdict row: ${name}`);
    }
    return match[0];
}

describe("falsification verdict inventory", () => {
    for (const verdict of ["SURVIVES", "SURVIVES-WITH-RISKS", "REFRAME", "KILL", "DEFER"]) {
        test(`${verdict} remains in the verdict table`, () => {
            expect(verdictRow(verdict).length, `${verdict} row is empty`).toBeGreaterThan(40);
        });
    }
});

describe("survival verdict requirements", () => {
    test("SURVIVES requires positive evidence and no falsified axis", () => {
        const row = verdictRow("SURVIVES");
        expect(row, "Positive evidence requirement is missing")
            .toMatch(/Positive evidence exists for at least the core claim/);
        expect(row, "No-falsified-axis requirement is missing").toMatch(/No axis falsified/);
    });

    test("SURVIVES-WITH-RISKS records every Axis C finding", () => {
        const row = verdictRow("SURVIVES-WITH-RISKS");
        expect(row, "Axis C findings are not required").toMatch(/List every Axis C finding/);
        expect(row, "Risk review owner is missing").toMatch(/plan-review Completeness/);
    });
});

describe("KILL returns the decision to the user", () => {
    test("presents evidence and leaves the decision to the user", () => {
        const row = verdictRow("KILL");
        expect(row, "Evidence presentation is missing").toMatch(/Present the evidence to the user/);
        expect(row, "User decision requirement is missing").toMatch(/The user decides/);
    });

    test("offers both risk acceptance and cleanup", () => {
        const row = verdictRow("KILL");
        expect(row, "Risk-acceptance path is missing").toMatch(/override and proceed anyway/);
        expect(row, "Stop-and-clean path is missing").toMatch(/stop and clean up/);
    });

    test("records accepted risk", () => {
        expect(verdictRow("KILL"), "Accepted risk is not recorded").toMatch(/Gate — Risk Accepted/);
    });

    test("defines the trigger condition", () => {
        expect(verdictRow("KILL"), "KILL trigger is missing")
            .toMatch(/no test AND no error handling AND silent failure/);
    });
});

describe("REFRAME iteration limit", () => {
    test("allows at most one automatic reframe", () => {
        expect(verdictRow("REFRAME"), "Automatic reframe limit is missing")
            .toMatch(/Maximum one automatic reframe/);
    });

    test("returns a second reframe attempt to the user", () => {
        const row = verdictRow("REFRAME");
        expect(row, "Second-attempt handling is missing").toMatch(/SECOND reframe attempt: stop/);
        expect(row, "User choice is missing").toMatch(/Let them choose/);
        expect(row, "Third reframe is not prohibited").toMatch(/Do NOT reframe a third time/);
    });

    test("runs the gate again after reframing", () => {
        expect(verdictRow("REFRAME"), "Reframed version can bypass the gate")
            .toMatch(/the reframed version still needs the gate/);
    });
});

describe("unavailable falsification gate", () => {
    test("prohibits silent continuation", () => {
        expect(step(STEP4), "Silent continuation prohibition is missing")
            .toMatch(/do NOT silently proceed/);
    });

    test("asks the user and explains the exceptional state", () => {
        const output = step(STEP4);
        expect(output, "User question is missing").toMatch(/AskUserQuestion/);
        expect(output, "Exceptional-state warning is missing").toMatch(/This is unusual/);
        expect(output, "Continuation consequence is missing")
            .toMatch(/downstream reviews will flag the missing gate/);
    });

    test("records both unavailable voices", () => {
        const both = /\*\*Both fail\*\*[^\n]*/.exec(step(STEP3));
        expect(both?.[0], "Both-fail branch is missing").toBeDefined();
        expect(both![0], "Unavailable source is not recorded").toMatch(/Record `source: unavailable`/);
        expect(both![0], "Both-fail branch does not reach Step 4").toMatch(/Proceed to Step 4/);
    });
});

describe("DEFER persistence and stop behavior", () => {
    test("writes the deferred requirement and unblock condition", () => {
        const row = verdictRow("DEFER");
        expect(row, "Production deferred writer is missing")
            .toContain("bun ${PARAX_ROOT}/bin/parax-deferred.ts write");
        expect(row, "deferred.md destination is missing")
            .toContain("It writes `~/.parax/projects/<slug>/deferred.md`");
        expect(row, "Original requirement is not recorded").toMatch(/what the requirement was/);
        expect(row, "Deferral reason is not recorded").toMatch(/why now is wrong/);
        expect(row, "Unblock condition is not recorded").toMatch(/what condition unblocks it/);
    });

    test("stops without writing a plan", () => {
        expect(verdictRow("DEFER"), "DEFER does not stop plan writing")
            .toMatch(/Stop — do not write a plan/);
    });
});

describe("positive-evidence survival threshold", () => {
    test("does not treat missing counter-evidence as positive evidence", () => {
        expect(step(STEP3), "Absence-versus-evidence rule is missing")
            .toMatch(/"No evidence found" is NOT positive evidence/);
        expect(step(STEP3), "Falsification asymmetry is missing")
            .toMatch(/Falsification can use absence; survival CANNOT/);
    });

    test("requires both a failed falsifier and a positive source", () => {
        expect(step(STEP3), "Conjunctive survival threshold is missing")
            .toMatch(/>=1 falsifier attempted and failed, AND >=1 positive source/);
    });

    test("records evidence for every checked axis", () => {
        expect(step(STEP3), "Checked-axis evidence row is missing")
            .toMatch(/Every axis that was checked MUST produce a row/);
    });

    test("routes unverifiable claims to premise questions", () => {
        expect(step(STEP3), "UNVERIFIABLE outcome is missing").toMatch(/tag UNVERIFIABLE/);
        expect(step(STEP3), "UNVERIFIABLE routing is missing")
            .toMatch(/become premise questions in Step 5/);
    });
});

describe("blind and contextual falsification reviews", () => {
    test("runs blind Claude before contextual Codex", () => {
        const output = step(STEP3);
        expect(output).toContain("Claude subagent (Agent tool, foreground)");
        expect(output).toContain("planning-voice-plan-falsification-blind-<unique>.md");
        expect(output).toContain("planning-voice-plan-falsification-contextual-<unique>.md");
        expect(output).toContain('run review high < "$CONTEXTUAL_PROMPT_FILE"');
    });

    test("keeps author conclusions out of shared evidence", () => {
        const output = step(STEP3);
        expect(output).toContain("Keep the plan author's conclusions out of that marked");
        expect(output).toContain("the plan author's current conclusions");
        expect(output).toContain("Do not include the blind reviewer's output in the contextual prompt");
        expect(output).toMatch(/authoring context MUST NOT grade its own evidence/);
    });
});

describe("Step 4 write boundary", () => {
    test("prohibits only the plan file", () => {
        const output = step(STEP4);
        expect(output, "Step 4 still prohibits every file write")
            .not.toMatch(/Do NOT write any file\s*in this step/);
        expect(output, "plan.md write prohibition is missing").toMatch(/Do NOT write plan\.md/);
    });

    test("names deferred.md as the only verdict-specific write", () => {
        expect(step(STEP4), "deferred.md exception is missing")
            .toMatch(/The one file this step\s*does write is DEFER's `deferred\.md`, and only on that verdict/);
    });

    test("states that plan.md does not exist yet", () => {
        expect(step(STEP4)).toMatch(/plan\.md does not exist yet/);
    });
});
