/**
 * @fileoverview 验证 Skill 散文基线、体积预算和共享退出闸
 */
import {createHash} from "node:crypto";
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
    autoplan: ["plan-review", "plan-eng-review", "write-autoplan"],
    "plan-review": ["PARAX REVIEW REPORT", "parax-review-log.ts write"],
    "plan-design-review": ["UI scope gate", "parax-design.ts approval read", "### Pass 7: Unresolved Design Decisions"],
    "design-consultation": ["standalone", "replace-design-proposal", "taste show"],
    "design-shotgun": ["standalone", "parax-design.ts approval read", "replace-mockups"],
    "design-html": ["PARAX_PRETEXT_BUNDLE", "finalized write", "375,768,1024,1440"],
    "design-review": ["Running-page Review Policy"],
    "plan-eng-review": ["PARAX REVIEW REPORT", "critical_gaps"],
    "plan-case-review": ["Given", "When", "Then"],
    implement: ["issues_found", "plan-eng-review"],
    review: ["confidence", "CRITICAL", "quality_score"],
    ship: ["CHANGELOG", "VERSION", "parax-review-log.ts write"],
    codex: ["parax-codex.ts", "read-only"],
    learn: ["parax-learning.ts"],
    "plan-tune": ["AskUserQuestion"],
    upgrade: ["upgrade"],
    qa: ["## Reproduced-failure Repair", "kind:\"supersede\"", "issue-owned commit"],
    "qa-only": ["Freeze exact input and immutable checkout", "report-only", "parax-qa-run.ts finalize"],
    checklists: ["security", "testing"],
    bdd: ["Given", "When", "Then"],
    tdd: ["RED", "GREEN", "REFACTOR"],
    careful: ["rm -rf"],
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
    const hasPreamble = skill === "context-save" || /^preamble-tier:/m.test(markdown);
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
        maxSizeRatio: ["context-save", "context-restore", "learn", "plan-tune"].includes(skill) ? undefined : 1.10,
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

    test("baseline snapshot keeps its pinned SHA-256", () => {
        const expectedHash = "45f2db9e3b004d465557eaca340bfb98c906723ec56ad961c66c25873d6d9e91";
        const actual = createHash("sha256").update(readFileSync(BASELINE_PATH)).digest("hex");
        expect(
            actual,
            `Baseline content changed. Expected ${expectedHash}, received ${actual}. ` +
            "For an intentional recapture, update the hash and explain the growth in the commit message.",
        ).toBe(expectedHash);
    });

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
        const baselineSkillNames = new Set(onDisk);
        const missing = onDisk.filter((skill) => !baseline.skills[skill]);
        const stale = Object.keys(baseline.skills).filter((skill) => !baselineSkillNames.has(skill));
        expect(missing, "Skills missing from the baseline").toEqual([]);
        expect(stale, "Baseline contains removed Skills").toEqual([]);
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
        const missing = discoverSkills(ROOT)
            .filter((skill) => (SKILL_PHRASES[skill] ?? []).length === 0);
        expect(missing, "Skills without load-bearing phrase coverage").toEqual([]);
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

describe("shared exit-plan-mode gate", () => {
    const gatedSkills = ["plan-review", "plan-design-review", "plan-eng-review", "codex"] as const;
    const gateHeading = "## EXIT PLAN MODE GATE (BLOCKING)";

    /**
     * 提取指定 Skill 的共享退出闸
     * @param skill Skill 名称
     * @returns 退出闸文本行
     */
    function gateSection(skill: string): string[] {
        const lines = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8").split("\n");
        const start = lines.findIndex((line) => line.trim() === gateHeading);
        if (start < 0) {
            return [];
        }
        const end = lines.findIndex((line, index) =>
            index > start && line.trim() === "<!-- END EXIT PLAN MODE GATE -->"
        );
        return end > start ? lines.slice(start, end + 1) : [];
    }

    test("all four Skills keep the shared gate", () => {
        for (const skill of gatedSkills) {
            expect(gateSection(skill).length, `${skill} is missing ${gateHeading}`)
                .toBeGreaterThan(0);
        }
    });

    test("all four gate copies are byte-identical", () => {
        const [first, ...rest] = gatedSkills;
        const base = gateSection(first!);
        for (const skill of rest) {
            const other = gateSection(skill);
            const count = Math.max(base.length, other.length);
            for (let index = 0; index < count; index++) {
                expect(other[index], `${first} and ${skill} differ at gate line ${index + 1}`)
                    .toBe(base[index]);
            }
            expect(other.length, `${first} and ${skill} have different gate lengths`)
                .toBe(base.length);
        }
    });

    test("the six blocking checks remain complete", () => {
        const body = gateSection("plan-review").join("\n");
        expect(body).toContain("retain the returned strict snapshot");
        expect(body).toContain("parax-plan.ts read-published");
        expect(body).toContain("exactly one `## PARAX REVIEW REPORT` section");
        expect(body).toContain("without CASE, `## PARAX REVIEW REPORT` is the final `## ` section");
        expect(body).toContain("with CASE, `## PARAX CASE REPORT` is final");
        expect(body).toMatch(/Runs \/ Status \/ Findings table and a VERDICT line/);
        expect(body).toContain("NO UNRESOLVED DECISIONS");
        expect(body).toMatch(/parax-review-log\.ts write.*[\s\S]*parax-review-log\.ts read/);
        expect(body).toContain("do NOT call ExitPlanMode");
        expect(body).toMatch(/all six plan-scoped checks\s+short-circuit/);
    });

    test("Autoplan keeps the shared gate in its skip list", () => {
        const markdown = readFileSync(join(ROOT, "skills", "autoplan", "SKILL.md"), "utf8");
        const skipIndex = markdown.indexOf("Section skip and working-file rules");
        expect(skipIndex, "Autoplan skip-list introduction is missing").toBeGreaterThan(0);
        const gateIndex = markdown.indexOf("## EXIT PLAN MODE GATE", skipIndex);
        expect(gateIndex, "Autoplan skip list does not mention the exit gate")
            .toBeGreaterThan(skipIndex);
        const nextSection = markdown.indexOf("\n---", skipIndex);
        expect(gateIndex, "Exit-gate mention moved outside the Autoplan skip list")
            .toBeLessThan(nextSection > 0 ? nextSection : markdown.length);
    });
});
