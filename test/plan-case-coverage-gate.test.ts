/**
 * @fileoverview 验证 plan-case 覆盖映射与发布完成闸
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/plan-case/SKILL.md"), "utf8");

/**
 * 返回代码围栏之外的一级和二级标题边界
 * @param text Skill 正文
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const line = text.slice(i, nl < 0 ? text.length : nl);
        const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (match) {
            const char = match[1]![0]!;
            const len = match[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && match[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            heads.push(i);
        }
        if (nl < 0) {
            break;
        }
        i = nl + 1;
    }
    return heads.map((start, index) => ({
        start,
        end: index + 1 < heads.length ? heads[index + 1]! - 1 : text.length,
    }));
}

/**
 * 读取指定标题对应的小节正文
 * @param headingPrefix 完整标题
 * @param minLen 正文最小长度
 */
function section(headingPrefix: string, minLen = 600): string {
    const text = skill();
    const match = new RegExp(`^${headingPrefix.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(text);
    const from = match ? match.index : -1;
    if (from < 0) {
        throw new Error(`No exact heading line found for "${headingPrefix}"`);
    }
    const own = sectionBounds(text).find((boundary) => boundary.start === from);
    if (!own) {
        throw new Error(`Heading "${headingPrefix}" is inside a code fence`);
    }
    const body = text.slice(own.start, own.end);
    if (body.trim().length < minLen) {
        throw new Error(`Section "${headingPrefix}" is too short (${body.length})`);
    }
    return body;
}

/**
 * 读取以指定片段开头的单个列表项
 * @param body 小节正文
 * @param startsWith 列表项开头片段
 */
function bulletFor(body: string, startsWith: string): string {
    const index = body.indexOf(startsWith);
    if (index < 0) {
        throw new Error(`No bullet starts with "${startsWith}"`);
    }
    const lineStart = body.lastIndexOf("\n", index) + 1;
    if (!/^ {0,5}- /.test(body.slice(lineStart, index))) {
        throw new Error(`Text "${startsWith}" is not inside a bullet`);
    }
    const rest = body.slice(lineStart);
    const next = rest.slice(1).search(/\n {0,4}- /);
    return next < 0 ? rest : rest.slice(0, next + 1);
}

const COVER = "## Step 3 — Coverage check";
const GATE = "## Step 4.5 — Completion Gate";

describe("section positions and boundaries", () => {
    test("coverage check precedes the completion gate and exit", () => {
        const text = skill();
        const at = (heading: string): number => {
            const match = new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(text);
            expect(match, `No exact heading line found for "${heading}"`).not.toBeNull();
            return match!.index;
        };
        const cover = at(COVER);
        const gate = at(GATE);
        const exit = at("## Step 5 — Exit");
        expect(cover, "Coverage check is missing").toBeGreaterThan(-1);
        expect(gate, "Completion gate appears before coverage check").toBeGreaterThan(cover);
        expect(exit, "Exit step is missing").toBeGreaterThan(-1);
        expect(exit, "Exit appears before the completion gate").toBeGreaterThan(gate);
    });

    test("no new heading appears before either section's next step", () => {
        const text = skill();
        for (const [name, heading, nextHeading] of [
            ["coverage check", COVER, "## Step 4 — Validate + adversarial"],
            ["completion gate", GATE, "## Step 5 — Exit"],
        ] as const) {
            const from = text.indexOf(heading);
            const to = text.indexOf(nextHeading);
            expect(from, `${name} is missing`).toBeGreaterThan(-1);
            expect(to, `${name}'s terminating heading appears before it`).toBeGreaterThan(from);
            const between = text.slice(from + heading.length, to);
            const stray = sectionBounds(between).map(({start}) =>
                between.slice(start, between.indexOf("\n", start) < 0 ? undefined : between.indexOf("\n", start)));
            expect(stray, `New headings narrow the ${name} scan: ${stray.join(" | ")}`)
                .toEqual([]);
        }
    });
});

describe("coverage check behavior mapping", () => {
    test("behavior mapping and implementation constraints remain separate", () => {
        const output = section(COVER);
        expect(output, "Goal coverage rule is missing").toMatch(/The plan's goal \(`## Problem Statement`\) → at least one scenario delivers it/);
        expect(output, "Confirmed-premise coverage rule is missing").toMatch(/Every confirmed premise that states observable system behavior → at least one scenario\s*exercises it/);
        expect(output, "Constraint coverage rule is missing").toMatch(/Every behavior-level constraint \(red line\) → at least one scenario asserts it holds/);
        expect(output, "Failure-mode coverage rule is missing").toMatch(/Every `## Failure Modes` row → at least one scenario exercises that failure/);
        expect(output, "Task Verify coverage rule is missing").toMatch(/Every `## Implementation Tasks` Verify field that states observable system behavior → maps\s*to at least one scenario/);
        expect(output, "Approved Mockups are not bound to exact scenarios").toMatch(/Every `## Approved Mockups` run ID → maps to at least one scenario[\s\S]*matching `parax-visual-target` marker/);
        expect(output, "Missing behavior sources are not treated as gaps").toMatch(/Any required behavior-level source item with NO scenario → gap, add one/);
        expect(output, "Implementation constraints are not reserved for code review").toMatch(/implementation-only constraints remain plan requirements for code review/);
        expect(output, "Build commands are treated as behavior scenarios").toMatch(/build\/lint\/typecheck commands remain plan verification for code review/);
    });

    test("coverage includes error and failure behavior", () => {
        expect(section(COVER), "Error and failure behavior rule is missing")
            .toMatch(/CASE scenarios must\s*cover the error and failure behaviour plan-eng-review specified, not just the happy-path\s*premises/);
    });

    test("rescue actions and user-visible outcomes stay on the failure-mode bullet", () => {
        const bullet = bulletFor(section(COVER), "Every `## Failure Modes` row");
        expect(bullet, "Failure-mode scenarios no longer assert their outcomes")
            .toMatch(/asserts\s*its rescue action \/ user-visible outcome/);
    });

    test("an absent source category does not create a fabricated gap", () => {
        expect(section(COVER), "Absent source categories are not excluded from gaps")
            .toMatch(/a source category the plan does not\s*carry .* contributes no coverage requirement — that is not a gap\s*to fabricate around/);
    });

    test("counts remain model-read values rather than traceability output", () => {
        const output = section(COVER);
        expect(output, "Count collection is missing").toMatch(/1\. \*\*Get counts\.\*\*/);
        expect(output, "Counts are not identified as model-read values")
            .toMatch(/These counts are your own reading, not a script's output/);
        expect(output, "A nonexistent count script is referenced").not.toMatch(/The script provides COUNTS/);
        expect(output, "Counts are not distinguished from mapping").toMatch(/They give COUNTS only, not traceability mapping/);
        expect(output, "Mapping is not assigned to model judgment and the completion gate")
            .toMatch(/Matching case to\s*plan substance is LLM judgment — the completion gate cross-checks this/);
    });
});

describe("unmapped scenario handling", () => {
    test("an unmapped scenario requires a user decision before removal", () => {
        const bullet = bulletFor(section(COVER), "A scenario that maps to NO behavior-level premise");
        expect(bullet, "The unmapped-scenario bullet no longer asks before removal")
            .toMatch(/ask the user via AskUserQuestion\s*before removing \(don't auto-delete\)/);
    });

    test("a failure-mode scenario is never a removal candidate", () => {
        expect(section(COVER), "Failure-mode scenarios can become removal candidates")
            .toMatch(/A scenario covering a failure-mode row IS\s*mapped — never a removal candidate/);
    });

    test("unmapped means absent from all four source categories", () => {
        expect(section(COVER), "The unmapped definition no longer requires all categories to miss")
            .toMatch(/A scenario that maps to NO behavior-level premise, constraint, failure-mode row,\s*OR task Verify field → only THEN is it unmapped/);
    });
});

describe("completion gate requirements", () => {
    test("every completion box must pass before publication", () => {
        const output = section(GATE);
        expect(output).toMatch(/\*\*Copy this checklist into your response and tick each box\.\*\*/);
        expect(output).toMatch(/Do not publish while any box is\s*unticked/);
        expect(output).not.toContain("CASE is the acceptance standard");
    });

    test("fuzzy-phrase scanning remains necessary but insufficient", () => {
        const output = section(GATE);
        expect(output).toMatch(/NECESSARY-not-SUFFICIENT filter/);
        expect(output).toMatch(/clean scan means no blocklisted phrase was found,\s*not that every Then is automatically valid/);
        expect(output).toMatch(/You and the outside review own that judgment/);
    });

    test("all fuzzy phrases remain blocklisted", () => {
        const output = section(GATE);
        for (const phrase of ["works correctly", "successful", "as expected",
            "behaves as intended", "it is fine", "the result is valid"]) {
            expect(output, `Fuzzy phrase is missing from the blocklist: ${phrase}`).toContain(phrase);
        }
        expect(output, "Blocklist matches are no longer rejected").toMatch(/— reject them/);
    });

    test("the four completion checks cover shape, coverage, and independent review", () => {
        const output = section(GATE);
        expect(output).toMatch(/- \[ \] Every Then makes a verifiable claim/);
        expect(output).toMatch(/- \[ \] Structure valid: every scenario block has Given \+ When \+ Then in order/);
        expect(output).toMatch(/- \[ \] Coverage walk-through done/);
        expect(output.replace(/\s+/g, " ")).toContain(
            "behavior-level accepted-risk mitigation, and every Approved Mockups run ID trace to at least one scenario",
        );
        expect(output).toMatch(/implementation-only requirements remain in the primary plan for code review/);
        expect(output).toMatch(/- \[ \] Independent CASE review done/);
        expect(output).toMatch(/source\/consensus counts are retained for JSONL/);
        expect(output).toMatch(/no independent-review evidence section was added/);
        expect((output.match(/^- \[ \] /gm) ?? []).length).toBe(4);
    });

    test("independent review does not add a plan subsection", () => {
        const output = section(GATE);
        expect(output).toMatch(/Independent CASE review done/);
        expect(output).toMatch(/no independent-review evidence section was added/);
    });

    test("coverage spans every behavior source in the selected plan", () => {
        const output = section(GATE).replace(/\s+/g, " ");
        for (const source of [
            "plan's goal",
            "confirmed behavior premise",
            "behavior-level constraint",
            "Failure Modes row",
            "behavior-level Implementation Tasks Verify field",
            "behavior-level accepted-risk mitigation",
            "every Approved Mockups run ID",
        ]) {
            expect(output).toContain(source);
        }
        expect(output).toMatch(/implementation-only requirements remain in the primary plan for code review/);
    });
});
