/**
 * @fileoverview 验证 Skill 散文基线、体积预算和编排退出顺序
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {describe, expect, test} from "bun:test";
import {SKILL_PREAMBLE_TIERS} from "../scripts/gen-skill-docs.ts";
import {
    captureBaseline,
    checkSkillParity,
    discoverSkills,
    type ParityBaseline,
    type ParityInvariant,
} from "./helpers/parity-baseline.ts";

const ROOT = join(import.meta.dir, "..");

const BASELINE_TAG = "v1.0.0-browse-r1";
const BASELINE_PATH = join(ROOT, "test", "fixtures", `parity-baseline-${BASELINE_TAG}.json`);
// 带开场白的 Skill 必须保留的标题
const PREAMBLE_HEADINGS: readonly string[] = [
    "## Preamble (run first)",
    "## Skill Invocation During Plan Mode",
    "## Plan Mode Safe Operations",
    "## Voice",
];

// 各 Skill 需要保留的关键短语
const SKILL_PHRASES: Readonly<Record<string, readonly string[]>> = {
    plan: ["PLAN_SNAPSHOT", "Search Before Building"],
    browse: ["Browser capability gate", "Command reference"],
    autoplan: ["plan-review", "plan-eng-review", "write-autoplan"],
    "plan-review": ["PARAX REVIEW REPORT", "parax-review-log.ts write"],
    "plan-design-review": ["UI scope gate", 'parax-design.ts" approval read', "### Pass 7: Unresolved Design Decisions"],
    "design-consultation": ["standalone", "replace-design-proposal", "taste show"],
    "design-shotgun": ["standalone", 'parax-design.ts" approval read', "replace-mockups"],
    "design-html": ["PARAX_PRETEXT_BUNDLE", "finalized write", "375,768,1024,1440"],
    "design-review": ["Running-page Review Policy"],
    "plan-eng-review": ["PARAX REVIEW REPORT", "critical_gaps"],
    "plan-case-review": ["Given", "When", "Then"],
    "case-review": ["readPlanCase", "parax-case-validate.ts", "Report-only"],
    implement: ["issues_open", "plan-eng-review"],
    review: ["confidence", "CRITICAL", "quality_score"],
    ship: ["CHANGELOG", "VERSION", 'parax-review-log.ts" write'],
    codex: ["parax-agent.ts --host claude", "read-only"],
    learn: ["parax-learning.ts"],
    config: ["currentConfigMenuSpecs", 'parax-branch-guard.ts" configure'],
    qa: ["## Reproduced-failure Repair", "kind:\"supersede\"", "issue-owned commit"],
    "qa-only": ["Keep the checkout and Git state as found", "report-only", 'parax-qa-run.ts" finalize'],
    checklists: ["security", "testing"],
    bdd: ["Given", "When", "Then"],
    tdd: ["RED", "GREEN", "REFACTOR"],
    careful: ["Recursive `rm` or `sudo rm`", "--recursive"],
    freeze: ["boundary"],
    "context-save": [
        "files_modified",
        'parax-context-checkpoint.ts" save "$CONTEXT_INPUT"',
        "Existing records are not overwritten, repaired or deleted.",
    ],
    "context-restore": [
        "const recent = result.checkpoints.slice(0, 200);",
        "renderContextCheckpoint(result.checkpoint)",
    ],
};

/**
 * 按当前产物和基线生成单个 Skill 的判据
 * @param skill Skill 名称
 * @param baseline 基线快照
 * @param current 当前产物
 * @returns Skill 判据
 */
function invariantFor(skill: string, baseline: ParityBaseline, current: ParityBaseline): ParityInvariant {
    const tier = SKILL_PREAMBLE_TIERS[skill as keyof typeof SKILL_PREAMBLE_TIERS];
    const hasPreamble = tier === 1 || tier === 2;
    const entry = baseline.skills[skill];
    return {
        skill,
        mustContain: SKILL_PHRASES[skill] ?? [],
        mustHaveHeadings: hasPreamble ? PREAMBLE_HEADINGS : [],
        maxSizeRatio: 1.10,
        maxSkeletonBytes: current.skills[skill]?.sectioned && entry
            ? Math.ceil(entry.skeletonBytes * 1.10)
            : undefined,
    };
}

describe("prose parity baseline", () => {
    const baseline: ParityBaseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
    const current = captureBaseline(ROOT, "current");

    test("baseline sizes have positive denominators", () => {
        for (const row of Object.values(baseline.skills)) {
            expect(row.unionBytes).toBeGreaterThanOrEqual(row.skeletonBytes);
            expect(row.skeletonBytes).toBeGreaterThan(0);
        }
    });

    test("baseline covers every Skill on disk", () => {
        const onDisk = discoverSkills(ROOT);
        expect(Object.keys(baseline.skills).sort()).toEqual(onDisk);
    });

    test("Skill catalog descriptions stay within the token budget", () => {
        const totalBytes = Object.values(current.skills)
            .reduce((sum, skill) => sum + skill.descriptionBytes, 0);
        const estimatedTokens = Math.round(totalBytes / 4);
        expect(estimatedTokens, "No Skill descriptions were captured").toBeGreaterThan(0);
        expect(estimatedTokens).toBeLessThanOrEqual(7000);
    });

    for (const skill of discoverSkills(ROOT)) {
        test(`${skill}: keeps phrases, headings, and size bounds`, () => {
            const result = checkSkillParity(
                ROOT,
                invariantFor(skill, baseline, current),
                baseline.skills[skill],
            );
            expect(result.failures).toEqual([]);
        });
    }
});

test("Autoplan skips standalone phase exits before its own final gate", () => {
    const markdown = readFileSync(join(ROOT, "skills", "autoplan", "SKILL.md"), "utf8");
    const skip = markdown.match(/Do not repeat standalone preambles,[^\n]*next-skill handoff or exit\./);
    expect(skip).not.toBeNull();
    const handoff = markdown.indexOf("Hand off exact published Plan, verified CASE");
    expect(handoff).toBeGreaterThan(skip!.index!);
    expect(markdown.indexOf("## EXIT PLAN MODE GATE (BLOCKING)")).toBeGreaterThan(handoff);
});
