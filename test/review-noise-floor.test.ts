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

describe("review noise controls", () => {
    test("puts the evidence gate before reporting and keeps low-confidence findings in the appendix", () => {
        const gate = calibration.indexOf("### Pre-emit verification gate");
        const format = calibration.indexOf("### Finding format");
        expect(gate).toBeGreaterThan(0);
        expect(format).toBeGreaterThan(gate);
        expect(calibration.slice(gate, format)).toMatch(/confidence to 4\s*\(suppressed from main report, goes to appendix only\)/);
        expect(calibration.slice(gate, format)).toContain("speculative confidence 7+");
    });

    test("keeps each suppression condition and its counterexample in the generated block", () => {
        const items = suppressions.split("\n- ").slice(1);
        for (const [pattern, condition] of [
            ['**"This assertion', "already covers"], ["**Consistency-only", "no behavioural difference"],
            ["**\"Doesn't handle", "cannot occur"], ["**Harmless no-ops", "nothing observable"],
            ["**Anything the diff already addresses", "FULL diff"],
        ] as const) {
            const item = items.find((entry) => entry.startsWith(pattern))?.split("\n\n")[0];
            expect(item, pattern).toContain(condition);
        }
        const exception = suppressions.slice(suppressions.lastIndexOf("\n\n")).replace(/\s+/g, " ");
        expect(exception).toMatch(/fails that condition.*reachable.*report it/);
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
    const heading = suppressions.split("\n")[0]!;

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
            .not.toContain(heading);
    });
});

describe("generated rule consistency", () => {
    const CALIBRATION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
        "skills/plan-review/SKILL.md",
        "skills/plan-eng-review/sections/review-sections.md",
    ];

    test("includes the complete calibration block in each product", () => {
        for (const relativePath of CALIBRATION_SITES) {
            expect(read(relativePath), `Calibration product differs: ${relativePath}`)
                .toContain(calibration);
        }
    });
});
