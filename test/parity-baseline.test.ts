/**
 * @fileoverview 验证 Skill 散文基线、体积预算和编排退出顺序
 */
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {describe, expect, test} from "bun:test";
import {OVERRIDE_ENV, allowWithAudit} from "./helpers/budget-override.ts";
import {
    captureBaseline,
    checkSkillParity,
    discoverSkills,
    readSkillForParity,
    type ParityBaseline,
    type ParityInvariant,
} from "./helpers/parity-baseline.ts";

const ROOT = join(import.meta.dir, "..");

// 总语料允许相对基线增长的上限
const CORPUS_RATIO = 1.25;
const BASELINE_TAG = "v1.0.0-routing-r1";
const BASELINE_PATH = join(ROOT, "test", "fixtures", `parity-baseline-${BASELINE_TAG}.json`);
// 带开场白的 Skill 必须保留的标题
const PREAMBLE_HEADINGS: readonly string[] = [
    "## Preamble (run first)",
    "## Skill Invocation During Plan Mode",
    "## Plan Mode Safe Operations",
    "## Voice",
];

// 每个 Skill 不能丢失的专属承重短语
const SKILL_PHRASES: Readonly<Record<string, readonly string[]>> = {
    plan: ["PLAN_SNAPSHOT", "Search Before Building"],
    browse: ["Browser capability gate", "Command reference"],
    autoplan: ["plan-review", "plan-eng-review", "write-autoplan"],
    "plan-review": ["PARAX REVIEW REPORT", "parax-review-log.ts write"],
    "plan-design-review": ["UI scope gate", 'parax-design.ts" approval read', "### Pass 7: Unresolved Design Decisions"],
    "design-consultation": ["standalone", "replace-design-proposal", "taste show"],
    "design-shotgun": ["standalone", "parax-design.ts approval read", "replace-mockups"],
    "design-html": ["PARAX_PRETEXT_BUNDLE", "finalized write", "375,768,1024,1440"],
    "design-review": ["Running-page Review Policy"],
    "plan-eng-review": ["PARAX REVIEW REPORT", "critical_gaps"],
    "plan-case-review": ["Given", "When", "Then"],
    "case-review": ["readPlanCase", "parax-case-validate.ts", "Report-only"],
    implement: ["issues_open", "plan-eng-review"],
    review: ["confidence", "CRITICAL", "quality_score"],
    ship: ["CHANGELOG", "VERSION", "parax-review-log.ts write"],
    codex: ["parax-codex.ts", "read-only"],
    learn: ["parax-learning.ts"],
    upgrade: ["upgrade"],
    config: ["currentInteractiveConfigSpecs", 'parax-branch-policy.ts" configure'],
    qa: ["## Reproduced-failure Repair", "kind:\"supersede\"", "issue-owned commit"],
    "qa-only": ["Keep the checkout and Git state as found", "report-only", 'parax-qa-run.ts" finalize'],
    checklists: ["security", "testing"],
    bdd: ["Given", "When", "Then"],
    tdd: ["RED", "GREEN", "REFACTOR"],
    careful: ["Recursive `rm` or `sudo rm`", "--recursive"],
    freeze: ["boundary"],
    unfreeze: ["unfreeze"],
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
 * @returns Skill 判据
 */
function invariantFor(skill: string, baseline: ParityBaseline): ParityInvariant {
    const markdown = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    const hasPreamble = ["context-save", "context-restore", "learn"].includes(skill) || /^preamble-tier:/m.test(markdown);
    const entry = baseline.skills[skill];
    const current = readSkillForParity(ROOT, skill);
    // 按入口选择适用的历史体积下限
    const keepsHistoricLowerBound = ![
        "context-save",
        "context-restore",
        "plan",
    ].includes(skill);
    return {
        skill,
        mustContain: SKILL_PHRASES[skill] ?? [],
        mustHaveHeadings: hasPreamble ? PREAMBLE_HEADINGS : [],
        maxSizeRatio: (skill === "browse" && !entry) || ["context-save", "context-restore", "learn"].includes(skill) ? undefined : 1.10,
        minBytes: entry && keepsHistoricLowerBound
            ? Math.floor(entry.unionBytes * 0.85)
            : undefined,
        maxSkeletonBytes: current.sectioned && entry
            ? Math.ceil(entry.skeletonBytes * 1.10)
            : undefined,
    };
}

describe("prose parity baseline", () => {
    test("baseline snapshot exists", () => {
        expect(
            existsSync(BASELINE_PATH),
            `Missing baseline snapshot ${BASELINE_PATH}; recapture it with captureBaseline`,
        ).toBe(true);
    });

    const baseline: ParityBaseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));

    test("baseline tag matches its filename", () => {
        expect(baseline.tag, `Baseline tag does not match ${BASELINE_TAG}`).toBe(BASELINE_TAG);
    });

    test("baseline counts and byte totals are internally consistent", () => {
        const rows = Object.values(baseline.skills);
        expect(rows.length).toBe(baseline.totalSkills);
        expect(rows.reduce((sum, row) => sum + row.unionBytes, 0)).toBe(baseline.totalCorpusBytes);
        for (const row of rows) {
            expect(row.unionBytes, `${row.skill}: union bytes are below skeleton bytes`)
                .toBeGreaterThanOrEqual(row.skeletonBytes);
            expect(row.skeletonBytes, `${row.skill}: skeleton bytes must be positive`)
                .toBeGreaterThan(0);
            if (!row.sectioned) {
                expect(row.unionBytes, `${row.skill}: unsectioned union and skeleton bytes differ`)
                    .toBe(row.skeletonBytes);
            }
        }
    });

    test("baseline covers every Skill on disk", () => {
        const onDisk = discoverSkills(ROOT);
        const missing = onDisk.filter((skill) => !(skill === "browse" && !baseline.skills.browse) && !baseline.skills[skill]);
        expect(missing, "Skills missing from the baseline").toEqual([]);
    });

    test("total corpus stays within its growth budget", () => {
        const current = captureBaseline(ROOT, "current");
        const ratio = current.totalCorpusBytes / baseline.totalCorpusBytes;
        if (ratio <= CORPUS_RATIO) {
            return;
        }
        const allowed = allowWithAudit({
            scope: "parity-corpus",
            reason: "",
            details: {
                limit: CORPUS_RATIO,
                observed: Number(ratio.toFixed(3)),
                before: baseline.totalCorpusBytes,
                after: current.totalCorpusBytes,
            },
        });
        expect(
            allowed,
            `Corpus grew from ${baseline.totalCorpusBytes} to ${current.totalCorpusBytes} bytes ` +
            `(x${ratio.toFixed(3)}), above x${CORPUS_RATIO}. Set ${OVERRIDE_ENV} with a reason ` +
            "for an audited override instead of raising CORPUS_RATIO.",
        ).toBe(true);
    });

    test("Skill catalog descriptions stay within the token budget", () => {
        const totalBytes = Object.values(baseline.skills)
            .reduce((sum, skill) => sum + skill.descriptionBytes, 0);
        const estimatedTokens = Math.round(totalBytes / 4);
        expect(estimatedTokens, "No Skill descriptions were captured").toBeGreaterThan(0);
        if (estimatedTokens > 7000) {
            const allowed = allowWithAudit({
                scope: "parity-catalog",
                reason: "",
                details: {limit: 7000, observed: estimatedTokens, bytes: totalBytes},
            });
            expect(
                allowed,
                `Skill catalog reached about ${estimatedTokens} tokens (${totalBytes} bytes), above 7000. ` +
                `Compress descriptions or set ${OVERRIDE_ENV} with a reason for an audited override.`,
            ).toBe(true);
        }
    });

    test("every Skill registers dedicated load-bearing phrases", () => {
        const onDisk = discoverSkills(ROOT);
        const stale = Object.keys(SKILL_PHRASES).filter((skill) => !onDisk.includes(skill));
        const missing = onDisk.filter((skill) => (SKILL_PHRASES[skill] ?? []).length === 0);
        expect(missing, "Skills without load-bearing phrase coverage").toEqual([]);
        expect(stale, "Load-bearing phrases registered for removed Skills").toEqual([]);
    });

    for (const skill of discoverSkills(ROOT)) {
        test(`${skill}: keeps phrases, headings, and size bounds`, () => {
            const result = checkSkillParity(
                ROOT,
                invariantFor(skill, baseline),
                baseline.skills[skill],
            );
            expect(result.failures).toEqual([]);
        });
    }

    test("baseline capture is deterministic apart from its timestamp", () => {
        const first = captureBaseline(ROOT, "t");
        const second = captureBaseline(ROOT, "t");
        expect(first.skills).toEqual(second.skills);
        expect(first.totalCorpusBytes).toBe(second.totalCorpusBytes);
    });
});

test("Autoplan skips standalone phase exits before its own final gate", () => {
    const markdown = readFileSync(join(ROOT, "skills", "autoplan", "SKILL.md"), "utf8");
    const skip = markdown.match(/Do not repeat standalone preambles,[^\n]*next-skill handoff or exit\./);
    expect(skip).not.toBeNull();
    const handoff = markdown.indexOf("Hand off exact published Plan, verified CASE");
    expect(handoff).toBeGreaterThan(skip!.index!);
    expect(markdown.indexOf("## EXIT PLAN MODE GATE (BLOCKING)")).toBeGreaterThan(handoff);
});
