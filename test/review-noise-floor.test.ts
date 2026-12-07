/**
 * @fileoverview 验证评审抑制规则与信心校准共同过滤未核实发现
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";
import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const ROOT = join(import.meta.dir, "..");
const suppressions = genReviewSuppressions();
const calibration = genConfidenceCalibration();

/**
 * 读取仓库内的文本文件
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
function read(relativePath: string): string {
    return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("confidence calibration verification steps", () => {
    test("prohibits speculative high confidence", () => {
        expect(calibration).toMatch(/Do not work around this by inventing speculative confidence 7\+/);
    });

    test("requires reading generated-symbol sources instead of grep absence", () => {
        expect(calibration).toMatch(/I read the source that\s*creates this symbol/);
        expect(calibration, "Grep absence is not rejected as evidence")
            .toMatch(/not "I grep'd for the name and didn't find it/);
    });
});

describe("conditional review suppressions", () => {
    test("suppresses issues already addressed later in the diff", () => {
        expect(suppressions, "Full-diff read requirement is missing")
            .toMatch(/Read the FULL diff before writing a finding/);
    });

    test("keeps each qualification with the pattern it limits", () => {
        const items = suppressions.split("\n- ").slice(1);
        for (const [start, condition] of [
            ['**"This assertion', "already covers the behaviour"],
            ["**Consistency-only", "no behavioural difference"],
            ["**\"Doesn't handle", "cannot occur"],
            ["**Harmless no-ops", "removing it changes nothing observable"],
        ] as const) {
            const item = items.find((entry) => entry.startsWith(start))?.split("\n\n")[0];
            expect(item?.replace(/\s+/g, " "), `Missing qualification for ${start}`).toContain(condition);
        }
    });

    test("reports an item when its suppression condition is false", () => {
        expect(suppressions, "Conditional-suppression declaration is missing")
            .toMatch(/Each item above carries its own condition/);
        expect(suppressions).toMatch(/it is not a suppression: report it/);
        expect(suppressions).toMatch(/say what makes this\s*instance different/);
        expect(suppressions, "Conditional counterexample is missing")
            .toMatch(/the redundancy hides a real bug|the edge case IS\s*reachable/);
    });

    test("explains the verdict cost of review noise", () => {
        expect(suppressions).toMatch(/findings drive the verdict/);
        expect(suppressions).toMatch(/turn a clean diff into a blocked one/);
    });
});

/**
 * 从主模板生成 Codex 使用的完整技能正文
 * @param skill 技能目录名
 */
function codexProduct(skill: string): string {
    return buildExternalSkill(getHostConfig("codex"), skill, join(ROOT, "skills", skill, "SKILL.md.tmpl"), ROOT).files[0]!.content;
}

describe.each(["claude", "codex"])("%s suppression and calibration ordering", (host) => {
    const HEADING = "**Suppressions — these are NOT findings. Do not report them.**";

    const block = host === "codex" ? applyPathRewrites(suppressions, getHostConfig("codex")) : suppressions;

    test("review orders suppressions and calibration before Fix-First", () => {
        const text = host === "codex" ? codexProduct("review") : read("skills/review/SKILL.md");
        const suppression = text.indexOf(block);
        const step21 = text.indexOf("### 2.1 Requirement and CASE compliance");
        const confidence = text.indexOf("## Confidence Calibration");
        const fixFirst = text.indexOf("### 2.5 Fix-First Review");
        for (const [name, index] of [
            ["suppressions", suppression],
            ["requirement and CASE compliance", step21],
            ["confidence calibration", confidence],
            ["Fix-First", fixFirst],
        ] as const) {
            expect(index, `Missing review section: ${name}`).toBeGreaterThan(-1);
        }
        expect(suppression).toBeLessThan(step21);
        expect(step21).toBeLessThan(confidence);
        expect(confidence, "Confidence calibration follows Fix-First").toBeLessThan(fixFirst);
    });

    test("ship orders suppressions and calibration before finding classification", () => {
        const text = host === "codex" ? codexProduct("ship") : read("skills/ship/sections/pre-merge-review.md");
        const suppression = text.indexOf(block);
        const step4 = text.indexOf("4. Apply the review checklist in two passes:");
        const confidence = text.indexOf("## Confidence Calibration");
        const classify = text.indexOf("5. **Classify each finding");
        for (const [name, index] of [
            ["suppressions", suppression],
            ["two-pass checklist", step4],
            ["confidence calibration", confidence],
            ["finding classification", classify],
        ] as const) {
            expect(index, `Missing ship section: ${name}`).toBeGreaterThan(-1);
        }
        expect(suppression).toBeLessThan(step4);
        expect(step4).toBeLessThan(confidence);
        expect(confidence).toBeLessThan(classify);
    });

    test("keeps suppressions out of Implement", () => {
        const text = host === "codex" ? codexProduct("implement") : read("skills/implement/SKILL.md");
        expect(text, "Implement must not contain review suppressions")
            .not.toContain(HEADING);
    });
});

describe("generated rule consistency", () => {
    const SUPPRESSION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
    ];
    const CALIBRATION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
        "skills/plan-review/SKILL.md",
        "skills/plan-eng-review/sections/review-sections.md",
    ];

    test("matches suppression products byte-for-byte", () => {
        for (const relativePath of SUPPRESSION_SITES) {
            expect(read(relativePath), `Suppression product differs: ${relativePath}`)
                .toContain(suppressions);
        }
    });

    test("includes the complete calibration block in each product", () => {
        for (const relativePath of CALIBRATION_SITES) {
            expect(read(relativePath), `Calibration product differs: ${relativePath}`)
                .toContain(calibration);
        }
    });
});
