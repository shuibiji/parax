/**
 * @fileoverview 验证 plan-review 前提闸的证据门槛与输出合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/plan-review/SKILL.md"), "utf8");

/**
 * 返回代码围栏之外的二级标题边界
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
        } else if (fence === null && /^ {0,3}##[ \t]/.test(line)) {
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
 * 读取指定标题对应的有效小节正文
 * @param headingPrefix 完整标题
 */
function section(headingPrefix: string): string {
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
    if (body.trim().length < 400) {
        throw new Error(`Section "${headingPrefix}" is too short (${body.length})`);
    }

    const fenced = body.split("\n").slice(1).filter((line) => line.trim() !== "");
    const inFence = (() => {
        let fence: {char: string; len: number} | null = null;
        let count = 0;
        for (const line of fenced) {
            const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
            if (match) {
                const char = match[1]![0]!;
                const len = match[1]!.length;
                if (fence === null) {
                    fence = {char, len};
                } else if (char === fence.char && len >= fence.len && match[2]!.trim() === "") {
                    fence = null;
                }
                continue;
            }
            if (fence !== null) {
                count += 1;
            }
        }
        return count;
    })();
    if (inFence > fenced.length * 0.5) {
        throw new Error(`Section "${headingPrefix}" has ${inFence}/${fenced.length} lines inside code fences`);
    }
    return body;
}

const GATE = "## Step 1 — Premise Gate";

describe("template and generated artifact stay aligned", () => {
    const template = (): string => readFileSync(join(REPO, "skills/plan-review/SKILL.md.tmpl"), "utf8");

    for (const rule of [
        "A premise that you merely agree with is NOT confirmed",
        "merely suspect is wrong is NOT rejected",
        "For EACH premise, classify into exactly one bucket",
        "If rejected > 0: this blocks the review",
        "A plan with zero premises is a wishlist, not an engineering plan",
    ]) {
        test(`template contains ${rule.slice(0, 34)}…`, () => {
            expect(template(), `Template and artifact diverged on rule: ${rule}`).toContain(rule);
        });
    }
});

describe("confirmed premise evidence threshold", () => {
    test("agreement alone does not confirm a premise", () => {
        expect(section(GATE), "Agreement-alone exclusion is missing")
            .toMatch(/A premise that you merely agree with is NOT confirmed/);
    });

    test("confirmation evidence comes from the plan", () => {
        expect(section(GATE), "Confirmation evidence is not required from the plan")
            .toMatch(/only cite it as\s*confirmed when the plan itself provides the evidence/);
    });

    test("confirmation quotes both the premise and its evidence", () => {
        expect(section(GATE), "Confirmation does not require both quotations")
            .toMatch(/Quote BOTH the premise AND the\s*evidence/);
    });
});

describe("rejected premise evidence threshold", () => {
    test("suspicion alone does not reject a premise", () => {
        expect(section(GATE), "Suspicion-alone exclusion is missing")
            .toMatch(/A premise you\s*merely suspect is wrong is NOT rejected/);
    });

    test("rejection requires counter-evidence", () => {
        expect(section(GATE), "Rejection no longer requires counter-evidence")
            .toMatch(/only when you have counter-evidence/);
    });

    test("rejection blocks review and asks about each premise", () => {
        const output = section(GATE);
        expect(output, "Rejected premises no longer block review").toMatch(/If rejected > 0: this blocks the review/);
        expect(output, "Rejected premises do not require individual questions").toMatch(/Use AskUserQuestion for each rejected\s*premise/);
        expect(output, "The keep-with-risk option is missing")
            .toMatch(/Options: Revise \/ Keep \(user bears the risk\)/);
    });
});

describe("zero-premise plans", () => {
    test("three zero counts create a HIGH finding", () => {
        const output = section(GATE);
        expect(output, "The all-zero branch is missing")
            .toMatch(/If confirmed == 0 AND revised == 0 AND rejected == 0/);
        expect(output, "The all-zero branch no longer creates a HIGH finding")
            .toMatch(/flag as a finding \(Direction dimension, HIGH severity\)/);
    });

    test("the rule explains why zero premises are invalid", () => {
        expect(section(GATE), "The zero-premise rationale is missing")
            .toMatch(/A plan with zero premises is a wishlist, not an engineering plan/);
    });
});

describe("premise buckets and output format", () => {
    test("every premise enters exactly one of three buckets", () => {
        const output = section(GATE);
        expect(output, "Exactly-one-bucket rule is missing").toMatch(/For EACH premise, classify into exactly one bucket/);
        const buckets = output.split("\n").filter((line) => /^- \*\*[a-z-]+\*\* — /.test(line));
        expect(buckets.length, `Bucket count changed to ${buckets.length}: ` +
            buckets.map((bucket) => /\*\*([a-z-]+)\*\*/.exec(bucket)?.[1]).join("/")).toBe(3);
    });

    test("each bucket retains its evidence requirements", () => {
        const output = section(GATE);
        expect(output, "Confirmed bucket no longer requires supporting evidence")
            .toMatch(/\*\*confirmed\*\* — the plan cites evidence[\s\S]{0,80}that supports the claim/);
        expect(output, "Revised bucket no longer records original text and reason")
            .toMatch(/\*\*revised\*\* — .*\n.*text, the revision, and the reason/);
        expect(output, "Rejected bucket no longer cites counter-evidence")
            .toMatch(/\*\*rejected\*\* — the claim is contradicted[\s\S]{0,120}Cite the counter-evidence/);
    });

    test("mandatory output contains exactly three counts", () => {
        const output = section(GATE);
        expect(output, "Premise Gate output is no longer mandatory").toMatch(/\*\*Premise Gate output \(mandatory\):\*\*/);
        expect(output, "Premise Gate counts changed or gained another bucket")
            .toMatch(/^Premise Gate: confirmed N · revised N · rejected N$/m);
    });

    test("the review checks every sentence in Problem and Approach", () => {
        const output = section(GATE);
        expect(output, "Sentence-by-sentence review is missing").toMatch(/Go sentence by sentence through the\s*Problem and Approach sections/);
        expect(output, "Premise definition is missing").toMatch(/A premise is any statement that, if\s*false, collapses the plan's reasoning/);
    });

    test("the premise gate precedes every dimension audit", () => {
        const text = skill();
        expect(section(GATE), "The gate no longer states that it precedes dimension audits")
            .toMatch(/\*\*Before auditing any dimension/);
        const gate = text.indexOf(GATE);
        const dispatch = text.indexOf("> **STOP.** Before running the seven-dimension audit");
        expect(dispatch, "Seven-dimension dispatch pointer is missing").toBeGreaterThan(-1);
        expect(dispatch, "Premise gate appears after the dimension dispatch").toBeGreaterThan(gate);
    });
});
