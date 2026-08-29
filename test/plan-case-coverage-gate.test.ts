/**
 * @fileoverview 验证 Plan Case 的覆盖映射和发布前完成闸
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");

/**
 * 读取生成后的 Plan Case Skill
 * @returns Skill 正文
 */
const skill = (): string => {
    return readFileSync(join(REPO, "skills/plan-case/SKILL.md"), "utf8");
};

/**
 * 查找代码围栏外的一级和二级标题边界
 * @param text Skill 正文
 * @returns 标题边界
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const line = text.slice(i, nl < 0 ? text.length : nl);
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            // 一级标题也会终止当前二级标题范围
            heads.push(i);
        }
        if (nl < 0) {
            break;
        }
        i = nl + 1;
    }
    return heads.map((start, idx) => ({start, end: idx + 1 < heads.length ? heads[idx + 1]! - 1 : text.length}));
}

/**
 * 提取标题整行匹配的小节正文
 * @param headingPrefix 小节标题
 * @param minLen 正文最小长度
 * @returns 小节正文
 */
function section(headingPrefix: string, minLen = 600): string {
    const text = skill();
    const match = new RegExp(`^${headingPrefix.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(text);
    const from = match ? match.index : -1;
    if (from < 0) {
        throw new Error(`Missing exact heading line: ${headingPrefix}`);
    }
    const own = sectionBounds(text).find((boundary) => boundary.start === from);
    if (!own) {
        throw new Error(`Heading is inside a code fence: ${headingPrefix}`);
    }
    const body = text.slice(own.start, own.end);
    if (body.trim().length < minLen) {
        throw new Error(`Section is too short: ${headingPrefix} (${body.length})`);
    }
    return body;
}

/**
 * 提取以指定片段开头的单条列表项
 * @param body 小节正文
 * @param startsWith 列表项开头
 * @returns 完整列表项
 */
function bulletFor(body: string, startsWith: string): string {
    const index = body.indexOf(startsWith);
    if (index < 0) {
        throw new Error(`Missing bullet starting with: ${startsWith}`);
    }
    const lineStart = body.lastIndexOf("\n", index) + 1;
    if (!/^ {0,5}- /.test(body.slice(lineStart, index))) {
        throw new Error(`Text is not inside a list item: ${startsWith}`);
    }
    const rest = body.slice(lineStart);
    const next = rest.slice(1).search(/\n {0,4}- /);
    return next < 0 ? rest : rest.slice(0, next + 1);
}

const COVER = "## Step 3 — Coverage check";
const GATE = "## Step 4.5 — Completion Gate";

describe("coverage and gate section boundaries", () => {
    test("orders coverage before the gate and exit", () => {
        const text = skill();
        /**
         * 查找标题整行的位置
         * @param heading 标题文本
         * @returns 标题位置
         */
        const at = (heading: string): number => {
            const match = new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(text);
            expect(match, `Missing exact heading line: ${heading}`).not.toBeNull();
            return match!.index;
        };
        const cover = at(COVER);
        const gate = at(GATE);
        const exit = at("## Step 5 — Exit");
        expect(cover, "Coverage check is missing").toBeGreaterThan(-1);
        expect(gate, "Completion gate appears before the coverage check").toBeGreaterThan(cover);
        expect(exit, "Exit step is missing").toBeGreaterThan(-1);
        expect(exit, "Exit appears before the completion gate").toBeGreaterThan(gate);
    });

    test("keeps both sections free of nested headings", () => {
        const text = skill();
        for (const [name, head, nextHead] of [
            ["coverage check", COVER, "## Step 4 — Validate + adversarial"],
            ["completion gate", GATE, "## Step 5 — Exit"],
        ] as const) {
            const from = text.indexOf(head);
            const to = text.indexOf(nextHead);
            expect(from, `Missing ${name}`).toBeGreaterThan(-1);
            expect(to, `${name} terminator appears before the section`).toBeGreaterThan(from);
            const between = text.slice(from + head.length, to);
            const stray = sectionBounds(between).map(({start}) =>
                between.slice(start, between.indexOf("\n", start) < 0 ? undefined : between.indexOf("\n", start)));
            expect(stray, `${name} contains nested headings: ${stray.join(" | ")}`)
                .toEqual([]);
        }
    });
});

describe("coverage check behavior mapping", () => {
    test("keeps behavior mapping separate from implementation constraints", () => {
        const body = section(COVER);
        expect(body, "Goal mapping is missing")
            .toMatch(/The plan's goal \(`## Problem Statement`\) → at least one scenario delivers it/);
        expect(body, "Confirmed-premise mapping is missing")
            .toMatch(/Every confirmed premise that states observable system behavior → at least one scenario\s*exercises it/);
        expect(body, "Behavior constraint mapping is missing")
            .toMatch(/Every behavior-level constraint \(red line\) → at least one scenario asserts it holds/);
        expect(body, "Failure-mode mapping is missing")
            .toMatch(/Every `## Failure Modes` row → at least one scenario exercises that failure/);
        expect(body, "Task Verify mapping is missing")
            .toMatch(/Every `## Implementation Tasks` Verify field that states observable system behavior → maps\s*to at least one scenario/);
        expect(body, "Approved Mockups mapping is missing")
            .toMatch(/Every `## Approved Mockups` run ID → maps to at least one scenario[\s\S]*matching `parax-visual-target` marker/);
        expect(body, "Uncovered behavior is no longer treated as a gap")
            .toMatch(/Any required behavior-level source item with NO scenario → gap, add one/);
        expect(body, "Implementation-only constraints no longer stay with code review")
            .toMatch(/implementation-only constraints remain plan requirements for code review/);
        expect(body, "Build commands are treated as behavior scenarios")
            .toMatch(/build\/lint\/typecheck commands remain plan verification for code review/);
    });

    test("requires error and failure behavior rather than happy paths alone", () => {
        expect(section(COVER), "Failure behavior coverage is missing")
            .toMatch(/CASE scenarios must\s*cover the error and failure behaviour plan-eng-review specified, not just the happy-path\s*premises/);
    });

    test("binds rescue actions and user-visible outcomes to failure modes", () => {
        const bullet = bulletFor(section(COVER), "Every `## Failure Modes` row");
        expect(bullet, "Failure-mode scenarios do not assert outcomes")
            .toMatch(/asserts\s*its rescue action \/ user-visible outcome/);
    });

    test("does not fabricate requirements for absent plan categories", () => {
        expect(section(COVER), "Absent categories are treated as coverage gaps")
            .toMatch(/a source category the plan does not\s*carry .* contributes no coverage requirement — that is not a gap\s*to fabricate around/);
    });

    test("treats counts as model readings rather than traceability proof", () => {
        const body = section(COVER);
        expect(body, "Count collection step is missing").toMatch(/1\. \*\*Get counts\.\*\*/);
        expect(body, "Counts are not identified as model readings")
            .toMatch(/These counts are your own reading of validated inputs, not a script's output/);
        expect(body, "A nonexistent count script is referenced").not.toMatch(/The script provides COUNTS/);
        expect(body, "Counts are treated as traceability mapping")
            .toMatch(/They give COUNTS\s*only, not traceability mapping/);
        expect(body, "Mapping is not assigned to model judgment and gate review")
            .toMatch(/Matching CASE to\s*Plan substance is LLM judgment — the completion\s*gate cross-checks this/);
    });
});

describe("unmapped scenario handling", () => {
    test("requires confirmation before removing an unmapped scenario", () => {
        const bullet = bulletFor(section(COVER), "A scenario that maps to NO behavior-level premise");
        expect(bullet, "Unmapped-scenario removal does not require confirmation")
            .toMatch(/ask the user via AskUserQuestion\s*before removing \(don't auto-delete\)/);
    });

    test("never removes a scenario that covers a failure mode", () => {
        expect(section(COVER), "Failure-mode scenarios can become removal candidates")
            .toMatch(/A scenario covering a failure-mode row IS\s*mapped — never a removal candidate/);
    });

    test("defines unmapped as missing all four behavior source categories", () => {
        expect(section(COVER), "Unmapped-scenario definition is too broad")
            .toMatch(/A scenario that maps to NO behavior-level premise, constraint, failure-mode row,\s*OR task Verify field → only THEN is it unmapped/);
    });
});

describe("completion gate", () => {
    test("requires every completion box before publication", () => {
        const body = section(GATE);
        expect(body).toMatch(/\*\*Copy this checklist into your response and tick each box\.\*\*/);
        expect(body).toMatch(/Do not publish while any box is\s*unticked/);
        expect(body).not.toContain("CASE is the acceptance standard");
    });

    test("keeps fuzzy-phrase scanning necessary but insufficient", () => {
        const body = section(GATE);
        expect(body).toMatch(/NECESSARY-not-SUFFICIENT filter/);
        expect(body).toMatch(/clean scan means no blocklisted phrase was found,\s*not that every Then is automatically valid/);
        expect(body).toMatch(/You and the outside review own that judgment/);
    });

    test("keeps every blocked fuzzy phrase and rejects matches", () => {
        const body = section(GATE);
        for (const phrase of [
            "works correctly",
            "successful",
            "as expected",
            "behaves as intended",
            "it is fine",
            "the result is valid",
        ]) {
            expect(body, `Fuzzy-phrase blocklist is missing: ${phrase}`).toContain(phrase);
        }
        expect(body, "Blocklist matches are not rejected").toMatch(/— reject them/);
    });

    test("covers shape, coverage, and independent review in four checks", () => {
        const body = section(GATE);
        expect(body).toMatch(/- \[ \] Every Then makes a verifiable claim/);
        expect(body).toMatch(/- \[ \] Structure valid: every scenario block has Given \+ When \+ Then in order/);
        expect(body).toMatch(/- \[ \] Coverage walk-through done/);
        expect(body.replace(/\s+/g, " ")).toContain(
            "behavior-level accepted-risk mitigation, and every Approved Mockups run ID trace to at least one scenario",
        );
        expect(body).toMatch(/implementation-only requirements remain in the primary plan for code review/);
        expect(body).toMatch(/- \[ \] Independent CASE review done/);
        expect(body).toMatch(/source\/consensus counts are retained for JSONL/);
        expect(body).toMatch(/no independent-review evidence section was added/);
        expect((body.match(/^- \[ \] /gm) ?? []).length).toBe(4);
    });

    test("applies independent review without adding a plan subsection", () => {
        const body = section(GATE);
        expect(body).toMatch(/Independent CASE review done/);
        expect(body).toMatch(/no independent-review evidence section was added/);
    });

    test("spans every behavior source in the selected plan", () => {
        const body = section(GATE).replace(/\s+/g, " ");
        for (const source of [
            "plan's goal",
            "confirmed behavior premise",
            "behavior-level constraint",
            "Failure Modes row",
            "behavior-level Implementation Tasks Verify field",
            "behavior-level accepted-risk mitigation",
            "every Approved Mockups run ID",
        ]) {
            expect(body).toContain(source);
        }
        expect(body).toMatch(/implementation-only requirements remain in the primary plan for code review/);
    });
});
