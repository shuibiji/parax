/**
 * @fileoverview 验证 Plan Review 前提闸的证据门槛和输出合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");

/**
 * 读取生成后的 Plan Review Skill
 * @returns Skill 正文
 */
const skill = (): string => {
    return readFileSync(join(REPO, "skills/plan-review/SKILL.md"), "utf8");
};

/**
 * 查找代码围栏外的二级标题边界
 * @param text Skill 正文
 * @returns 标题边界
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let index = 0;
    while (index <= text.length) {
        const newline = text.indexOf("\n", index);
        const line = text.slice(index, newline < 0 ? text.length : newline);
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
            heads.push(index);
        }
        if (newline < 0) {
            break;
        }
        index = newline + 1;
    }
    return heads.map((start, index) => ({
        start,
        end: index + 1 < heads.length ? heads[index + 1]! - 1 : text.length,
    }));
}

/**
 * 提取标题整行匹配且未被围栏遮蔽的小节
 * @param headingPrefix 小节标题
 * @returns 小节正文
 */
function section(headingPrefix: string): string {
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
    if (body.trim().length < 400) {
        throw new Error(`Section is too short: ${headingPrefix} (${body.length})`);
    }
    const fenced = body.split("\n").slice(1).filter((line) => line.trim() !== "");
    const inFence = (() => {
        let fence: {char: string; len: number} | null = null;
        let count = 0;
        for (const line of fenced) {
            const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
            if (fenceMatch) {
                const char = fenceMatch[1]![0]!;
                const len = fenceMatch[1]!.length;
                if (fence === null) {
                    fence = {char, len};
                } else if (char === fence.char && len >= fence.len && fenceMatch[2]!.trim() === "") {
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
        throw new Error(
            `Section is mostly fenced example text: ${headingPrefix} (${inFence}/${fenced.length})`,
        );
    }
    return body;
}

const GATE = "## Step 1 — Premise Gate";

describe("Plan Review premise gate source parity", () => {
    /**
     * 读取 Plan Review 模板
     * @returns 模板正文
     */
    const template = (): string => {
        return readFileSync(join(REPO, "skills/plan-review/SKILL.md.tmpl"), "utf8");
    };

    for (const rule of [
        "A premise that you merely agree with is NOT confirmed",
        "merely suspect is wrong is NOT rejected",
        "For EACH premise, classify into exactly one bucket",
        "If rejected > 0: this blocks the review",
        "A plan with zero premises is a wishlist, not an engineering plan",
    ]) {
        test(`template keeps rule: ${rule.slice(0, 34)}…`, () => {
            expect(template(), `Template is missing rule: ${rule}`).toContain(rule);
        });
    }
});

describe("confirmed premise threshold", () => {
    test("agreement alone does not confirm a premise", () => {
        expect(section(GATE), "Agreement can confirm a premise")
            .toMatch(/A premise that you merely agree with is NOT confirmed/);
    });

    test("confirmation evidence comes from the plan", () => {
        expect(section(GATE), "Confirmation does not require plan evidence")
            .toMatch(/only cite it as\s*confirmed when the plan itself provides the evidence/);
    });

    test("confirmation quotes both the premise and evidence", () => {
        expect(section(GATE), "Confirmation does not quote both premise and evidence")
            .toMatch(/Quote BOTH the premise AND the\s*evidence/);
    });
});

describe("rejected premise threshold", () => {
    test("suspicion alone does not reject a premise", () => {
        expect(section(GATE), "Suspicion can reject a premise")
            .toMatch(/A premise you\s*merely suspect is wrong is NOT rejected/);
    });

    test("rejection requires counter-evidence", () => {
        expect(section(GATE), "Rejection does not require counter-evidence")
            .toMatch(/only when you have counter-evidence/);
    });

    test("rejection blocks review and asks about each premise", () => {
        const body = section(GATE);
        expect(body, "Rejected premises do not block review")
            .toMatch(/If rejected > 0: this blocks the review/);
        expect(body, "Rejected premises are not asked individually")
            .toMatch(/Use AskUserQuestion for each rejected\s*premise/);
        expect(body, "Risk acceptance is unavailable")
            .toMatch(/Options: Revise \/ Keep \(user bears the risk\)/);
    });
});

describe("zero-premise handling", () => {
    test("creates a HIGH finding when every premise bucket is empty", () => {
        const body = section(GATE);
        expect(body, "Zero-premise branch is missing")
            .toMatch(/If confirmed == 0 AND revised == 0 AND rejected == 0/);
        expect(body, "Zero-premise finding is missing or downgraded")
            .toMatch(/flag as a finding \(Direction dimension, HIGH severity\)/);
    });

    test("explains why a zero-premise plan is invalid", () => {
        expect(section(GATE), "Zero-premise rationale is missing")
            .toMatch(/A plan with zero premises is a wishlist, not an engineering plan/);
    });
});

describe("premise bucket and output contract", () => {
    test("places every premise in exactly one of three buckets", () => {
        const body = section(GATE);
        expect(body, "Premises are not assigned to exactly one bucket")
            .toMatch(/For EACH premise, classify into exactly one bucket/);
        const buckets = body.split("\n").filter((line) => /^- \*\*[a-z-]+\*\* — /.test(line));
        expect(
            buckets.length,
            `Expected three buckets, found ${buckets.length}: ` +
            buckets.map((line) => /\*\*([a-z-]+)\*\*/.exec(line)?.[1]).join("/"),
        ).toBe(3);
    });

    test("keeps the recording requirements for all three buckets", () => {
        const body = section(GATE);
        expect(body, "Confirmed bucket no longer requires supporting evidence")
            .toMatch(/\*\*confirmed\*\* — the plan cites evidence[\s\S]{0,80}that supports the claim/);
        expect(body, "Revised bucket no longer records text and reason")
            .toMatch(/\*\*revised\*\* — .*\n.*text, the revision, and the reason/);
        expect(body, "Rejected bucket no longer cites counter-evidence")
            .toMatch(/\*\*rejected\*\* — the claim is contradicted[\s\S]{0,120}Cite the counter-evidence/);
    });

    test("keeps mandatory output with all three counts", () => {
        const body = section(GATE);
        expect(body, "Premise Gate output is no longer mandatory")
            .toMatch(/\*\*Premise Gate output \(mandatory\):\*\*/);
        expect(body, "Premise Gate output differs from the three-count contract")
            .toMatch(/^Premise Gate: confirmed N · revised N · rejected N$/m);
    });

    test("reviews every sentence in Problem and Approach", () => {
        const body = section(GATE);
        expect(body, "Premise review is no longer sentence-by-sentence")
            .toMatch(/Go sentence by sentence through the\s*Problem and Approach sections/);
        expect(body, "Premise definition is missing")
            .toMatch(/A premise is any statement that, if\s*false, collapses the plan's reasoning/);
    });

    test("runs before the seven-dimension audit", () => {
        const text = skill();
        expect(section(GATE), "Premise Gate no longer precedes dimensional audit")
            .toMatch(/\*\*Before auditing any dimension/);
        const gate = text.indexOf(GATE);
        const dispatch = text.indexOf("> **STOP.** Before running the seven-dimension audit");
        expect(dispatch, "Seven-dimension audit dispatch is missing").toBeGreaterThan(-1);
        expect(dispatch, "Premise Gate appears after audit dispatch").toBeGreaterThan(gate);
    });
});
