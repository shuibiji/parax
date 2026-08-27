/**
 * @fileoverview 验证 review 阻塞判决、台账与场景验收合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
/**
 * 读取生成的 Review Skill
 * @returns Skill 内容
 */
const skill = (): string => readFileSync(join(REPO, "skills/review/SKILL.md"), "utf8");

/**
 * 读取指定步骤的正文
 * @param heading 步骤标题
 */
function step(heading: string): string {
    const text = skill();
    const from = text.indexOf(heading);
    if (from < 0) {
        throw new Error(`Step heading "${heading}" is missing`);
    }
    const end = text.indexOf("\n## Step ", from + heading.length);
    const body = end < 0 ? text.slice(from) : text.slice(from, end);
    if (body.trim().length < 200) {
        throw new Error(`Step "${heading}" is too short (${body.length})`);
    }
    return body;
}

const STEP3 = "## Step 3 — Verdict Gate";
const STEP4 = "## Step 4 — Verdict + log";

/**
 * 读取第四步中的阻塞判决分支
 */
function blockedBranch(): string {
    const output = step(STEP4);
    const match = /\*\*BLOCKED\*\*\s*→/.exec(output);
    if (!match) {
        throw new Error("Step 4 has no `**BLOCKED** →` branch marker");
    }
    const body = output.slice(match.index);
    if (body.length > output.length * 0.8) {
        throw new Error(`BLOCKED branch covers ${Math.round(body.length / output.length * 100)}% of Step 4`);
    }
    return body;
}

/**
 * 读取指定片段所在句及其后一句
 * @param text 待检索正文
 * @param needle 目标片段
 */
function ruleAndNext(text: string, needle: string): string {
    const index = text.indexOf(needle);
    if (index < 0) {
        throw new Error(`Text fragment "${needle}" is missing`);
    }
    const start = Math.max(0, text.lastIndexOf("\n", index));
    const rest = text.slice(start);
    const match = /^[\s\S]*?[.:][\s\n]+[\s\S]*?(?:[.:][\s\n]|$)/.exec(rest);
    return match ? match[0] : rest.slice(0, 400);
}

describe("BLOCKED ledger records", () => {
    test("the BLOCKED branch logs issues_found", () => {
        const output = blockedBranch();
        expect(output, "BLOCKED no longer writes a ledger record").toMatch(/Still log the jsonl record/);
        expect(output).toMatch(/status:"issues_found"/);
    });

    test("the BLOCKED branch explains why it is logged", () => {
        expect(blockedBranch(), "BLOCKED logging rationale is missing")
            .toMatch(/need this\s*round's data even though the verdict is BLOCKED/);
    });

    test("the consumer sentence names checklists, findings, and cases", () => {
        const output = ruleAndNext(blockedBranch(), "feed cross-review");
        expect(output, "Consumer sentence omits checklists").toMatch(/`checklists`/);
        expect(output, "Consumer sentence omits findings").toMatch(/`findings`/);
        expect(output, "Consumer sentence omits cases").toMatch(/`cases`/);
        expect(output, "Consumer sentence omits deduplication").toMatch(/dedup/);
    });

    test("only an early exit can skip logging", () => {
        const output = blockedBranch();
        const match = /The only\s*case that logs nothing:\s*([^\n]*(?:\n(?!\n)[^\n]*)*)/.exec(output);
        expect(match?.[1], "The sole no-log condition is missing or malformed").toBeDefined();
        expect(match![1]!, `No-log condition changed to: ${match![1]!.trim()}`).toMatch(/exited early/);
        expect(match![1]!, "BLOCKED was added as a no-log condition").not.toMatch(/BLOCKED/);
    });
});

describe("shared verdict logging command", () => {
    test("both verdicts share one command and vary only by status", () => {
        expect(blockedBranch()).toMatch(/same command as APPROVE but `status:"issues_found"`/);
    });
});

describe("case acceptance ledger data", () => {
    /**
     * 读取第四步正文
     * @returns 第四步正文
     */
    const step4Body = (): string => step(STEP4);

    test("the ledger field list contains cases", () => {
        expect(step4Body(), "Ledger record has no cases field").toMatch(/"cases":\[\.\.\.\]/);
    });

    test("each case records implementation and assertion status", () => {
        const output = step4Body();
        expect(output, "Case entry shape is missing").toMatch(/"implemented":\s*true/);
        expect(output, "Case assertion status is missing").toMatch(/"asserted":\s*true/);
        expect(output, "Assertion status no longer requires a failing test when Then breaks")
            .toMatch(/fails when\s*that scenario's Then is\s+broken/);
        expect(output, "Assertion status was narrowed to tests added in this diff")
            .not.toMatch(/only (?:a )?test(?:s)? (?:added|changed) in (?:this|the) diff/i);
    });

    test("every case block receives an entry", () => {
        expect(step4Body(), "Case blocks may be omitted from the ledger")
            .toMatch(/one entry per `### S<n>` block, no omissions/);
    });

    test("absent CASE and failed CASE remain distinct", () => {
        const output = step4Body();
        expect(output, "Missing embedded CASE does not omit the field").toMatch(/Omit the whole field when CASE is absent/);
        expect(output, "An empty array can hide readable scenarios").toMatch(/Never emit `\[\]`/);
        expect(output, "Failed scenarios can be dropped")
            .toMatch(/scenario is recorded false, never dropped/);
    });

    test("cases supplement full-plan compliance", () => {
        const output = step4Body();
        expect(output).toMatch(/This field does not summarize\s+full-plan compliance/);
        expect(output).toMatch(/verdict and findings carry obligations outside CASE/);
    });
});

describe("review report removal", () => {
    test("Step 4 explicitly writes no report file", () => {
        expect(step(STEP4), "Step 4 does not prohibit a report file").toMatch(/writes \*\*no report file\*\*/);
    });

    test("the Skill contains no report filename", () => {
        expect(skill(), "A report filename remains")
            .not.toMatch(/review-<YYYYMMDD|review-\{branch_safe\}|review-\*\.md/);
    });

    test("Step 5 does not mention the report", () => {
        expect(step("## Step 5 — Exit"), "Step 5 still mentions the report")
            .not.toMatch(/\.md|human-readable report/);
    });
});

describe("both review ledger writers include cases", () => {
    /**
     * 读取 Ship 合并前评审分段
     * @returns 分段正文
     */
    const shipSection = (): string =>
        readFileSync(join(REPO, "skills/ship/sections/pre-merge-review.md"), "utf8");

    test("the ship ledger command includes cases", () => {
        expect(shipSection(), "Ship ledger row omits cases")
            .toMatch(/"cases":CASES_JSON/);
    });

    test("ship explains why it regenerates cases", () => {
        const output = shipSection();
        expect(output).toMatch(/newer row supersedes the earlier review record/);
        expect(output).toMatch(/pre-landing review must re-check current code and tests/);
    });

    test("both writers use the same case object shape", () => {
        expect(shipSection()).toMatch(/same object shape as `\/review`/);
        expect(shipSection()).toMatch(/"id":"S1","implemented":true,"asserted":true/);
    });
});
