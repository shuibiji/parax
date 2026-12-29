/**
 * @fileoverview 核对分段 Skill 的执行顺序、主文档锚点和分段内容
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "../skills");
const STOP = "> **STOP.**";
const guards: Record<string, {
    mustStayInSkeleton: string[];
    mustPrecedeStop: string[];
    mustMoveToSection: string[];
    gateAfterStop?: string;
    nestedSections?: Record<string, string[]>;
}> = {
    "codex": {
        mustStayInSkeleton: ["## Step 0 — Probe", "## Step 1 — Pick the mode"],
        mustPrecedeStop: ["## Step 1 — Pick the mode"],
        mustMoveToSection: ["## Step 2 — Review mode", "## Step 3 — Challenge mode", "## Step 4 — Consult mode"],
        gateAfterStop: "## Ledger and Plan report",
    },
    "plan": {
        mustStayInSkeleton: ["## Phase 4.5: Plan Synthesis"],
        mustPrecedeStop: ["## Phase 4.5: Plan Synthesis"],
        mustMoveToSection: ["## Phase 5: Formal Plan"],
        gateAfterStop: "## Section self-check",
    },
    "plan-case-review": {
        mustStayInSkeleton: ["## Independent review"],
        mustPrecedeStop: ["## Independent review"],
        mustMoveToSection: ["## Behavior review"],
        gateAfterStop: "## Section self-check",
    },
    "review": {
        mustStayInSkeleton: ["## Step 0 — Pre-flight", "### Effective review target"],
        mustPrecedeStop: ["### Effective review target"],
        mustMoveToSection: ["## Plan Completion Audit", "### Run LOADed checklists", "## Adversarial Review (every review diff)"],
        gateAfterStop: "## Step 3 — Verdict Gate",
    },
    "design-consultation": {
        mustStayInSkeleton: ["## Step 1 — Context and optional research"],
        mustPrecedeStop: ["## Step 1 — Context and optional research"],
        mustMoveToSection: [
            "## Context and Existing System",
            "## Complete Proposal",
        ],
        gateAfterStop: "## Step 3 — Completion and handoff",
    },
    "design-shotgun": {
        mustStayInSkeleton: ["## Step 0: Check design capabilities", "## Step 1 — Select the input and confirm the briefs"],
        mustPrecedeStop: ["## Step 0: Check design capabilities", "## Step 1 — Select the input and confirm the briefs"],
        mustMoveToSection: [
            "## Exact Input and Context",
            "## Visual Selection and Approval",
        ],
        gateAfterStop: "## Step 3 — Completion and handoff",
    },
    "design-html": {
        mustStayInSkeleton: ["## Step 0 — Select and understand the source"],
        mustPrecedeStop: ["## Step 0 — Select and understand the source"],
        mustMoveToSection: [
            "## Source analysis and output choice",
            "## Pretext 0.0.8 patterns",
            "## Render, refine and save",
        ],
        gateAfterStop: "## Step 3 — Save and choose delivery",
    },
    "design-review": {
        mustStayInSkeleton: ["## Step 0 — Freeze scope, mode, and evidence identity"],
        mustPrecedeStop: ["## Step 0 — Freeze scope, mode, and evidence identity"],
        mustMoveToSection: [
            "## Running-page intake and browser setup",
            "## Ordered audit and fix loop",
            "## Report and existing TODO follow-up",
        ],
        gateAfterStop: "## Completion",
    },
    "qa": {
        mustStayInSkeleton: ["## Setup"],
        mustPrecedeStop: ["## Setup"],
        mustMoveToSection: [
            "## Prepare the target",
            "## Execute the selected boundaries",
            "## Triage and repair",
            "## Final QA, report and TODOs",
        ],
        gateAfterStop: "## Completion",
    },
    "qa-only": {
        mustStayInSkeleton: ["## Step 0 — Prepare the target and its inputs"],
        mustPrecedeStop: ["## Step 0 — Prepare the target and its inputs"],
        mustMoveToSection: [
            "## Report-only intake and checkout baseline",
            "## Six-phase report-only inspection",
        ],
        gateAfterStop: "## Completion",
    },
    "plan-review": {
        mustStayInSkeleton: ["## Phase 1: System Audit", "### Premise Challenge"],
        mustPrecedeStop: ["### Premise Challenge"],
        mustMoveToSection: ["## Phase 4: Review Sections"],
        gateAfterStop: "## EXIT PLAN MODE GATE (BLOCKING)",
    },
    "plan-design-review": {
        mustStayInSkeleton: ["## Phase 1: Context and Scope", "### UI Scope Gate"],
        mustPrecedeStop: ["### UI Scope Gate"],
        mustMoveToSection: ["## Phase 4: Technical Design Review"],
        gateAfterStop: "## Section self-check",
    },
    "plan-eng-review": {
        mustStayInSkeleton: ["## Entry", "## Step 0: Scope Challenge"],
        mustPrecedeStop: ["## Step 0: Scope Challenge"],
        mustMoveToSection: ["## Review Sections"],
        gateAfterStop: "## EXIT PLAN MODE GATE (BLOCKING)",
    },
    "ship": {
        nestedSections: {"pre-merge-review.md": ["design-review-lite.md"]},
        mustStayInSkeleton: ["## Step 1: Pre-flight", "## Step 3: Merge the base branch (BEFORE tests)"],
        mustPrecedeStop: ["## Step 3: Merge the base branch (BEFORE tests)"],
        mustMoveToSection: [
            "## Step 4: Test Framework Bootstrap",
            "## Step 7: Test Coverage Audit",
            "## Step 8: Plan Completion Audit",
            "## Step 9: Pre-Landing Review",
            "## Step 10: Design Review Lite (frontend diffs only)",
            "## Step 11: Adversarial review (always-on)",
            "## Step 13: CHANGELOG (auto-generate)",
            "## Step 14: Maintain the shared backlog before commit",
            "## Step 19: Create PR/MR",
        ],
        gateAfterStop: "## Step 20: Persist ship metrics",
    },
};

/**
 * 提取骨架 STOP 指令引用的分段文件
 * @param skeleton Skill 骨架正文
 * @returns 分段文件名
 */
function stopFiles(skeleton: string): string[] {
    return [...skeleton.matchAll(/^> \*\*STOP\.\*\*.*?\/sections\/([A-Za-z0-9._-]+)`/gm)]
        .map((match) => match[1]!);
}

test("every section manifest has ordering checks", () => {
    const manifests = [...new Bun.Glob("*/sections/manifest.json").scanSync({cwd: ROOT})];
    expect(manifests.map((path) => path.split("/")[0]!).sort()).toEqual(Object.keys(guards).sort());
});

for (const [skill, guard] of Object.entries(guards)) {
    test(`${skill}: STOP order, prerequisites, moved body, and final gate`, () => {
        const dir = join(ROOT, skill);
        const skeleton = readFileSync(join(dir, "SKILL.md"), "utf8");
        const manifest = JSON.parse(readFileSync(join(dir, "sections/manifest.json"), "utf8")) as {sections: {file: string}[]};
        const files = manifest.sections.map(({file}) => file);
        const children = Object.values(guard.nestedSections ?? {}).flat();
        const stops = stopFiles(skeleton);
        expect(skeleton).toContain("## Section index");
        expect(stops.length).toBeGreaterThan(0);
        expect(skeleton.match(/^> \*\*STOP\.\*\*/gm)).toHaveLength(stops.length);
        expect(stops).toEqual(files.filter((file) => !children.includes(file)));
        let union = skeleton;
        for (const file of files) {
            const section = readFileSync(join(dir, "sections", file), "utf8");
            expect(stopFiles(section)).toEqual(guard.nestedSections?.[file] ?? []);
            union += `\n${section}`;
        }
        for (const marker of guard.mustStayInSkeleton) {
            expect(skeleton).toContain(marker);
        }
        for (const marker of guard.mustPrecedeStop) {
            expect(skeleton.slice(0, skeleton.indexOf(STOP))).toContain(marker);
        }
        for (const marker of guard.mustMoveToSection) {
            expect(skeleton).not.toContain(marker);
            expect(union).toContain(marker);
        }
        if (guard.gateAfterStop) {
            expect(skeleton.lastIndexOf(guard.gateAfterStop)).toBeGreaterThan(skeleton.lastIndexOf(STOP));
        }
    });
}
