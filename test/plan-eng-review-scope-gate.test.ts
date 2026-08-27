/**
 * @fileoverview 验证工程计划评审范围闸的顺序、审计痕迹和反证分支
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const GATE = "## Step 0.5 — Counter-evidence";
const DISPATCH = "> **STOP.** Before running the six-dimension review";

/**
 * 读取工程计划评审技能正文
 * @returns 技能正文
 */
function skill(): string {
    return readFileSync(join(REPO, "skills/plan-eng-review/SKILL.md"), "utf8");
}

/**
 * 查找代码围栏之外的二级标题边界
 * @param text Markdown 正文
 * @returns 二级标题对应的段落边界
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const headings: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let offset = 0;
    while (offset <= text.length) {
        const newline = text.indexOf("\n", offset);
        const line = text.slice(offset, newline < 0 ? text.length : newline);
        const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (match) {
            const char = match[1]![0]!;
            const len = match[1]!.length;
            const info = match[2]!;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && info.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}##[ \t]/.test(line)) {
            headings.push(offset);
        }
        if (newline < 0) {
            break;
        }
        offset = newline + 1;
    }
    return headings.map((start, index) => ({
        start,
        end: index + 1 < headings.length ? headings[index + 1]! - 1 : text.length,
    }));
}

/**
 * 提取代码围栏之外的指定二级标题段落
 * @param headingPrefix 标题前缀
 * @returns 段落正文
 */
function section(headingPrefix: string): string {
    const text = skill();
    const from = text.indexOf(headingPrefix);
    if (from < 0) {
        throw new Error(`Missing section: ${headingPrefix}`);
    }
    const own = sectionBounds(text).find((bounds) => bounds.start === from);
    if (!own) {
        throw new Error(`Section heading is inside a code fence: ${headingPrefix}`);
    }
    const body = text.slice(own.start, own.end);
    if (body.trim().length < 400) {
        throw new Error(`Section is unexpectedly short: ${headingPrefix} (${body.length})`);
    }
    return body;
}

describe("scope gate ordering", () => {
    test("heading declares execution before the six dimensions", () => {
        expect(skill(), "Gate heading no longer declares its ordering")
            .toMatch(/^## Step 0\.5 — Counter-evidence \(falsification\) — a SCOPE GATE, run it BEFORE the six dimensions$/m);
    });

    test("explains why late scope findings waste review work", () => {
        const output = section(GATE);
        expect(output, "Late scope-reduction consequence is missing")
            .toMatch(/arrives after the review is written arrives too late to reduce anything/);
        expect(output, "Wasted-review consequence is missing")
            .toMatch(/reviewing six dimensions of an\s*architecture that shouldn't be built is wasted work/);
    });

    test("runs before the second opinion", () => {
        expect(section(GATE), "Second-opinion ordering is missing")
            .toMatch(/Run BEFORE the second-opinion step \(Outside Voice \/ Adversarial Review\)/);
    });

    test("places the six-dimension dispatch after the gate", () => {
        const text = skill();
        const gate = text.indexOf(GATE);
        expect(gate, "Scope gate section is missing").toBeGreaterThan(-1);
        const dispatch = text.indexOf(DISPATCH);
        expect(dispatch, "Six-dimension dispatch pointer is missing").toBeGreaterThan(-1);
        expect(dispatch, "Six-dimension dispatch precedes the scope gate").toBeGreaterThan(gate);
        expect(text.slice(dispatch, dispatch + 400), "Dispatch does not require the completed gate")
            .toMatch(/only after Step 0 pre-flight and the Step 0\.5 scope gate/);
    });
});

describe("auditable scope-gate exits", () => {
    test("prohibits silent exits", () => {
        expect(section(GATE), "No-silent-exit rule is missing")
            .toMatch(/this\s*step never exits silently, so a skip is always auditable/);
    });

    test("keeps the gate contiguous through the dispatch pointer", () => {
        const text = skill();
        const gate = text.indexOf(GATE);
        const dispatch = text.indexOf(DISPATCH);
        expect(dispatch, "Six-dimension dispatch pointer is missing").toBeGreaterThan(gate);
        const between = text.slice(gate + GATE.length, dispatch);
        const strayHeadings = [...between.matchAll(/^ {0,3}## .*$/gm)].map((match) => match[0]);
        expect(strayHeadings, `Unexpected headings truncate the gate: ${strayHeadings.join(" | ")}`)
            .toEqual([]);
        expect(section(GATE).length, "Gate body is unexpectedly short").toBeGreaterThan(3800);
    });

    test("retains every exit path", () => {
        const output = section(GATE);
        expect(output, "Document-project exit is missing")
            .toMatch(/counter-evidence skipped — document project/);
        expect(output, "Software and mixed projects can bypass the gate")
            .toMatch(/Applicability: software \/ mixed project → run\./);
        expect(output, "Privacy-decline exit is missing")
            .toMatch(/counter-evidence skipped — privacy/);
        expect(output, "No-precedent exit or marker is missing")
            .toMatch(/mark 🟡 "no precedent found in this search/);
        expect(output, "Unavailable-search exit is missing").toMatch(/counter-evidence unavailable/);
        expect(output, "Sourced-finding exit is missing")
            .toMatch(/record it as a finding WITH its source URL/);
        expect(output, "Default exit does not record the searches")
            .toMatch(/If none of the above fires, say what you searched and proceed to Step 1/);
    });

    test("degrades without blocking when search is unavailable", () => {
        expect(section(GATE), "Unavailable-search handling is incorrect")
            .toMatch(/mark 🟡 "counter-evidence unavailable", do NOT block/);
    });

    test("runs the privacy gate before generalized searches", () => {
        const output = section(GATE);
        expect(output, "Privacy gate is missing").toMatch(/Privacy gate \(ask first\)/);
        expect(output, "Generalized-term restriction is missing")
            .toMatch(/Search with generalized terms only — no project name, no\s*internal identifiers\?/);
        const privacy = output.indexOf("Privacy gate (ask first)");
        const searches = output.indexOf("Three targeted searches");
        expect(searches, "Targeted-search step is missing").toBeGreaterThan(-1);
        expect(privacy, "Privacy gate runs after external searches").toBeLessThan(searches);
    });
});

describe("search absence is not nonexistence", () => {
    test("states that absence is not proof", () => {
        expect(section(GATE), "Absence-versus-proof rule is missing")
            .toMatch(/Found NOTHING → absence is a signal, not a proof/);
    });

    test("prohibits nonexistence claims", () => {
        expect(section(GATE), "Nonexistence prohibition is missing")
            .toMatch(/Never state that no precedent EXISTS/);
    });

    test("returns uncertainty to the user", () => {
        const output = section(GATE);
        expect(output, "User decision requirement is missing").toMatch(/let the user settle it/);
        expect(output, "Fabrication warning is missing").toMatch(/confirm this is intended, not invented/);
    });

    test("lists alternative explanations for missing results", () => {
        expect(section(GATE), "Alternative explanations are missing")
            .toMatch(/the approach may be novel, niche,\s*or differently named, and it may equally be fabricated/);
    });
});

describe("built-in scope reduction", () => {
    test("stops the review and asks the user", () => {
        const output = section(GATE);
        expect(output, "Built-in discovery does not stop the review")
            .toMatch(/\*\*A built-in already does this\*\* → STOP the review/);
        expect(output, "Scope-reduction question is missing")
            .toMatch(/Raise it as a \*\*scope reduction\*\* via\s*AskUserQuestion/);
    });

    test("prohibits reviewing as if the built-in did not exist", () => {
        expect(section(GATE), "Hand-rolled review prohibition is missing")
            .toMatch(/Do not review the hand-rolled design as if the\s+built-in did not exist/);
    });

    test("presents the built-in comparison before asking", () => {
        expect(section(GATE), "Built-in comparison requirements are missing")
            .toMatch(/name what the framework provides, what the plan would hand-roll, and ask\s*whether to cut/);
    });

    test("routes documented anti-pattern findings", () => {
        expect(section(GATE), "Anti-pattern routing is missing")
            .toMatch(/\*\*Documented anti-pattern \/ dated approach\*\* → fold into ② How to build it \+ reuse and\s*④ Impact & failure modes/);
    });

    test("treats CVEs and deprecations as critical", () => {
        expect(section(GATE), "CVE and deprecation severity is not critical")
            .toMatch(/\*\*Known CVE \/ deprecated dependency\*\* → \*\*CRITICAL\*\* finding, not informational/);
    });

    test("retains all three searches and their trigger", () => {
        const output = section(GATE);
        expect(output, "Built-in search is missing").toMatch(/\*\*built-in\*\*/);
        expect(output, "Best-practice search is missing").toMatch(/\*\*current best practice\*\*/);
        expect(output, "Footgun search is missing").toMatch(/\*\*footguns\*\*/);
        expect(output, "Search trigger is too narrow")
            .toMatch(/run each for every architectural pattern,\s*infrastructure component, or concurrency approach the plan introduces/);
    });
});
