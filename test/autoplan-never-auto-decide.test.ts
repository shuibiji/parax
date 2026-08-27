/**
 * @fileoverview 验证 Autoplan 的人工决策例外、前提闸与最终审批合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");

/**
 * 读取 Autoplan 生成产物
 * @returns Autoplan Skill 正文
 */
function skill(): string {
    return readFileSync(join(REPO, "skills/autoplan/SKILL.md"), "utf8");
}

/**
 * 提取代码围栏外且标题整行匹配的二级章节
 * @param headingLine 需要匹配的完整标题行
 * @returns 标题及其正文
 */
function phase(headingLine: string): string {
    const text = skill();
    const match = new RegExp(
        `^${headingLine.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`,
        "m",
    ).exec(text);
    if (!match) {
        throw new Error(`Section heading is missing: ${headingLine}`);
    }
    const from = match.index;
    const bounds = sectionBounds(text);
    const own = bounds.find((bound) => bound.start === from);
    if (!own) {
        throw new Error(`Section heading is inside a code fence: ${headingLine}`);
    }
    const body = text.slice(own.start, own.end);
    if (body.trim().length < 300) {
        throw new Error(`Section body is unexpectedly short: ${headingLine} (${body.length})`);
    }
    return body;
}

/**
 * 计算代码围栏外所有二级章节的边界
 * @param text Markdown 正文
 * @returns 章节起止偏移列表
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let index = 0;
    while (index <= text.length) {
        const newline = text.indexOf("\n", index);
        const lineEnd = newline < 0 ? text.length : newline;
        const line = text.slice(index, lineEnd);
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (marker) {
            const char = marker[1]![0]!;
            const len = marker[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len) {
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

const P1 = "## Phase 1 — plan-review (inline + auto-decide)";
const P2 = "## Phase 2 — plan-design-review (conditional, inline + auto-decide)";
const P3 = "## Phase 3 — plan-eng-review (inline + auto-decide)";
const P4 = "## Phase 4 — Final Approval Gate (user decides)";
// 决策类型定义章节
const DEF = "## Decision Classification";
// 自动决策例外总纲章节
const MEANS = '## What "Auto-Decide" Means';
// 最终审批前的完整性核查章节
const PREGATE = "## Pre-Gate Verification";

describe("section slicing", () => {
    test("keeps all seven sections pairwise disjoint", () => {
        const all = ([
            ["P1", P1],
            ["P2", P2],
            ["P3", P3],
            ["P4", P4],
            ["DEF", DEF],
            ["MEANS", MEANS],
            ["PRE", PREGATE],
        ] as const).map(([name, heading]) => [name, phase(heading)] as const);
        for (const [firstName, firstBody] of all) {
            for (const [secondName, secondBody] of all) {
                if (firstName === secondName) {
                    continue;
                }
                expect(
                    firstBody.includes(secondBody),
                    `${firstName} section contains the complete ${secondName} section`,
                ).toBe(false);
            }
        }
    });

    test("ends each section before another section heading", () => {
        const headings = [P1, P2, P3, P4, DEF, MEANS, PREGATE];
        for (const heading of headings) {
            const body = phase(heading);
            for (const other of headings) {
                if (other === heading) {
                    continue;
                }
                expect(
                    body.includes(`\n${other}`),
                    `${heading} section crosses into ${other}`,
                ).toBe(false);
            }
        }
    });
});

describe("never-auto-decide exceptions", () => {
    test("keeps premises, external search, and user challenges as human decisions", () => {
        const section = phase(MEANS);
        expect(section, "Never-auto-decide summary is missing")
            .toMatch(/\*\*Three things are never auto-decided:\*\*/);
        expect(section, "Premise confirmation exception is missing")
            .toMatch(/\*\*Premise confirmation\*\* \(plan-review\) — which problem to solve needs human judgment/);
        expect(section, "External-search permission exception is missing")
            .toMatch(/\*\*External-search permission\*\*[\s\S]{0,320}never auto-decided/);
        expect(section, "User challenge exception is missing")
            .toMatch(/\*\*User Challenges\*\* — when both voices agree the user's stated direction should change/);
    });

    test("ends the two review decision gates at a Plan Case handoff", () => {
        const markdown = skill();
        expect(markdown).toMatch(/\*\*Two review-decision gates only:\*\*/);
        expect(markdown).toMatch(
            /Two review-decision gates only:\*\* premise confirmation \(Phase 1\) and the Phase 4 Final/,
        );
        expect(markdown).toMatch(/not mid-phase[\s\S]{0,120}carry it to Phase 4/);
        expect(markdown).toMatch(/Next:\s*\/plan-case/);
        expect(markdown).not.toContain("## Phase 5 — plan-case");
        expect(markdown).not.toContain("parax-plan-artifact.ts case-replace");
        expect(markdown).toMatch(
            /the only\s+review-decision human gate in \/autoplan besides premise confirmation/,
        );
    });

    test("defines mechanical, taste, and never-automatic challenge decisions", () => {
        const section = phase(DEF);
        expect(section, "Mechanical decision class is missing")
            .toMatch(/\*\*Mechanical\*\* — one clearly right answer/);
        expect(section, "Taste decision class is missing")
            .toMatch(/\*\*Taste\*\* — reasonable people could disagree/);
        expect(section, "Challenge decisions are no longer never-automatic")
            .toMatch(/qualitatively different from a taste decision and is NEVER auto-decided/);
    });
});

describe("pre-gate premise verification", () => {
    test("requires the premise gate result in the checklist", () => {
        expect(phase(PREGATE), "Premise gate output is missing from pre-gate verification")
            .toMatch(/- \[ \] plan-review: premise gate result \+ per-dimension findings/);
    });

    test("retries missing output with a bounded attempt count", () => {
        const section = phase(PREGATE);
        expect(section, "Missing output is not sent back for completion")
            .toMatch(/Any missing → go back and produce it/);
        expect(section, "Pre-gate retries are unbounded").toMatch(/Max 2 attempts/);
    });
});

describe("premise confirmation gate", () => {
    test("marks Phase 1 premise confirmation as a non-automatic gate", () => {
        expect(phase(P1), "The premise confirmation gate is missing")
            .toMatch(/\*\*GATE — NOT auto-decided:\*\* present the premises to the user for confirmation/);
    });

    test("requires at least one confirmed premise before approval", () => {
        const section = phase(P1);
        expect(section, "The premise gate has no minimum confirmation count")
            .toMatch(/\*\*Premise gate must pass\*\* \(≥1 confirmed premise\)/);
        expect(section, "The minimum is not connected to final approval")
            .toMatch(/Final Gate cannot resolve to Approve or Override until ≥1 premise is confirmed/);
    });

    test("defines the action for zero confirmed premises", () => {
        const section = phase(P1);
        expect(section, "Zero confirmed premises has no explicit branch")
            .toMatch(/If \*\*0 premises are confirmed\*\*/);
        expect(section, "Zero confirmed premises has no severity")
            .toMatch(/HIGH-severity issue/);
        expect(section, "Zero confirmed premises has no recommended action")
            .toMatch(/Revise \(D\)/);
    });

    test("continues to Phase 3 after zero confirmed premises", () => {
        expect(phase(P1), "Phase 3 continuation and rationale are missing")
            .toMatch(/Phase 3 still runs \(plan-eng-review can inform what a\s*viable premise looks like\)/);
    });
});

describe("dual-voice user challenges", () => {
    test("keeps the Phase 1 challenge non-automatic", () => {
        expect(phase(P1), "Phase 1 user challenge rule is missing")
            .toMatch(/→ USER CHALLENGE, never auto-decided/);
    });

    test("routes Phase 2 product-direction changes to the final gate", () => {
        expect(phase(P2), "Phase 2 can silently change product direction")
            .toMatch(/changes the user's stated product direction is a USER CHALLENGE for Phase 4/);
    });

    test("preserves the Phase 3 dual-voice challenge", () => {
        expect(phase(P3), "Phase 3 user challenge rule is missing")
            .toMatch(/both voices agree the user's stated direction should change → USER CHALLENGE/);
    });

    test("keeps the trigger and consequence in one rule", () => {
        const section = phase(P1);
        const match = /When BOTH voices agree the user's stated direction should change[\s\S]{0,120}?→ USER CHALLENGE, never auto-decided/
            .exec(section);
        expect(match, "Challenge trigger and consequence were separated").not.toBeNull();
    });

    test("requires both voices to agree", () => {
        expect(phase(P1), "The challenge trigger no longer requires both voices")
            .toMatch(/When BOTH voices agree the user's stated direction should change/);
    });

    test("distinguishes agreement, disagreement, and a missing voice", () => {
        const section = phase(P1);
        expect(section, "Consensus table states are incomplete")
            .toMatch(/CONFIRMED = both surfaced the issue;\s*DISAGREE = findings differ → taste decision; missing voice = N\/A/);
    });
});

describe("Phase 3 engineering analysis", () => {
    test("handles test gaps by identifying, deciding, and recording", () => {
        const section = phase(P3);
        expect(section, "Test gap analysis steps are missing")
            .toMatch(/identify the gap → decide add-or-defer \(with rationale \+ principle\) → log it/);
        expect(section, "Automatic decisions can skip test gap analysis")
            .toMatch(/Auto-deciding a gap is NOT skipping the analysis/);
    });

    test("does not reduce a sound plan", () => {
        expect(phase(P3), "Phase 3 can reduce a sound plan").toMatch(/never reduce a sound plan/);
    });
});

describe("Phase 4 final approval gate", () => {
    test("is the only review decision gate after premise confirmation", () => {
        const section = phase(P4);
        expect(section, "The review decision gate count is unclear")
            .toMatch(/the only\s*review-decision human gate in \/autoplan besides premise confirmation/);
        expect(section, "The final gate does not stop")
            .toMatch(/\*\*STOP and present the final state\*\*/);
        expect(section, "The stopped final gate does not ask the user")
            .toMatch(/then AskUserQuestion/);
    });

    test("keeps B2 non-terminal and explains the persistence consequence", () => {
        const section = phase(P4);
        expect(section, "B2 is not marked non-terminal").toMatch(/B2 is NOT a terminal state/);
        expect(section, "B2 does not name the omitted persistence outputs")
            .toMatch(/no aggregated implementation tasks and no ledger records are written/);
        expect(section, "B2 does not require a later A or B choice")
            .toMatch(/MUST then choose A or B/);
        const from = section.indexOf("B2 is NOT a terminal state");
        const next = section.indexOf("\n- **C)", from);
        const rest = section.slice(from, next < 0 ? undefined : next);
        expect(rest, "B2 warning span is missing").toBeTruthy();
        expect(rest, "B2 warning contains an immediate persistence escape")
            .not.toMatch(/persist immediately|persist right away|write the records now/i);
        const persist = /MUST then choose ([^(]*)\(explicitly\) for persistence/.exec(section);
        expect(persist?.[1], "Persistence condition changed shape").toBeDefined();
        expect(persist![1]!, "Persistence condition includes B2").not.toMatch(/B2/);
    });

    test("explains why B2 remains distinct from B", () => {
        expect(phase(P4), "The separate B2 option has no rationale")
            .toMatch(/challenges change the user's own\s*direction, so each is resolved on its own/);
    });

    test("retains all six final options", () => {
        const section = phase(P4);
        for (const option of [
            /\*\*A\) Approve\*\*/,
            /\*\*B\) Approve with overrides\*\*/,
            /\*\*B2\) Approve with challenge responses\*\*/,
            /\*\*C\) Interrogate\*\*/,
            /\*\*D\) Revise\*\*/,
            /\*\*E\) Reject\*\*/,
        ]) {
            expect(section, `Final option is missing: ${option.source}`).toMatch(option);
        }
    });

    test("gates all three persistence sections on A or B only", () => {
        const markdown = skill();
        const gates = [...markdown.matchAll(/^### 4\.[123][^\n]*$/gm)].map((match) => match[0]);
        expect(gates.length, `Expected at least three persistence gates, found ${gates.length}`)
            .toBeGreaterThanOrEqual(3);
        for (const gate of gates) {
            expect(gate, `Persistence gate is broader than A or B: ${gate}`)
                .toMatch(/\(A or B only[,)]/);
            expect(gate, `Persistence gate includes B2: ${gate}`).not.toMatch(/B2/);
        }
    });

    test("offers the Phase 1 Revise recommendation in Phase 4", () => {
        expect(phase(P1), "Zero-premise branch no longer recommends D")
            .toMatch(/Revise \(D\)/);
        expect(phase(P4), "Phase 4 no longer offers option D")
            .toMatch(/\*\*D\) Revise\*\*/);
    });

    test("shows premise gate counts in the final presentation", () => {
        expect(phase(P4), "Final presentation omits premise gate counts")
            .toMatch(/### Premise Gate\s*\n- confirmed N · revised N · rejected N/);
    });
});

describe("Autoplan review status contract", () => {
    const auto = readFileSync(
        join(REPO, "skills", "autoplan", "SKILL.md"),
        "utf8",
    ).replace(/\s+/g, " ");

    test("requires zero critical gaps for clean status", () => {
        expect(auto, "Status does not include critical_gaps")
            .toContain("0 unresolved decisions AND `critical_gaps` is 0");
    });

    test("does not clear a critical gap fixed during the run", () => {
        expect(auto).toContain("does NOT clear by fixing it in this run");
    });

    test("recommends a fresh review without blocking Implement globally", () => {
        expect(auto, "Fresh engineering review is not recommended")
            .toContain("strongly recommends a fresh `/plan-eng-review`");
        expect(auto, "The recommendation became a global prerequisite")
            .toContain("does not turn the recommendation into a global prerequisite");
    });

    test("treats issues_found as history rather than state", () => {
        expect(auto).toContain("history, not state");
    });
});
