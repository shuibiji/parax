/**
 * @fileoverview 验证语料基线检查器的分段计算和失败判据
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    captureBaseline,
    checkSkillParity,
    readSkillForParity,
    type SkillBaselineEntry,
} from "./helpers/parity-baseline.ts";

const root = mkdtempSync(join(tmpdir(), "parax-parity-checker-"));

afterAll(() => {
    try {
        rmSync(root, {recursive: true, force: true});
    } catch {
        // 临时目录清理失败不影响合同断言
    }
});

// 分段 Skill 夹具保留真实中文正文以验证字节和短语计算
mkdirSync(join(root, "skills", "carved", "sections"), {recursive: true});
writeFileSync(
    join(root, "skills", "carved", "SKILL.md"),
    "## Preamble (run first)\n骨架正文,决策树,版本号那步调 CLI。\n## Voice\n",
);
writeFileSync(
    join(root, "skills", "carved", "sections", "changelog.md"),
    "# Changelog\n在这里写 CHANGELOG 条目。\n",
);
writeFileSync(
    join(root, "skills", "carved", "sections", "review.md"),
    "# Review\n派出落地前的评审。\n",
);

// 非分段 Skill 夹具把全部正文保留在主文件
mkdirSync(join(root, "skills", "mono"), {recursive: true});
writeFileSync(
    join(root, "skills", "mono", "SKILL.md"),
    "## Preamble (run first)\nCHANGELOG 与评审全都写在这一份里。\n",
);

const carved = readSkillForParity(root, "carved");

// 当前并集作为单位比值基线
const base: SkillBaselineEntry = {
    skill: "carved",
    skeletonBytes: carved.skeletonBytes,
    unionBytes: carved.unionBytes,
    lines: 0,
    descriptionBytes: 0,
    sectioned: true,
};

describe("skill content measurement", () => {
    test("combines a sectioned skill skeleton with every section", () => {
        expect(carved.sectioned).toBe(true);
        expect(carved.text, "First section was not included").toContain("CHANGELOG");
        expect(carved.text, "Second section was not included").toContain("派出落地前的评审");
        expect(carved.unionBytes).toBeGreaterThan(carved.skeletonBytes);
    });

    test("uses the skeleton as the union for an inline skill", () => {
        const result = readSkillForParity(root, "mono");
        expect(result.sectioned).toBe(false);
        expect(result.unionBytes).toBe(result.skeletonBytes);
    });

    test("excludes section templates from the union", () => {
        const template = join(root, "skills", "carved", "sections", "extra.md.tmpl");
        writeFileSync(template, "x".repeat(5000));
        try {
            expect(readSkillForParity(root, "carved").unionBytes).toBe(carved.unionBytes);
        } finally {
            rmSync(template, {force: true});
        }
    });
});

describe("passing parity checks", () => {
    test("finds required phrases moved into sections", () => {
        const result = checkSkillParity(root, {
            skill: "carved",
            mustContain: ["版本号", "CHANGELOG", "派出落地前的评审"],
            mustHaveHeadings: ["## Preamble (run first)", "## Voice"],
        }, base);
        expect(result.failures).toEqual([]);
    });

    test("uses union bytes when the floor exceeds skeleton bytes", () => {
        const floor = Math.floor((carved.skeletonBytes + carved.unionBytes) / 2);
        expect(floor).toBeGreaterThan(carved.skeletonBytes);
        expect(checkSkillParity(root, {skill: "carved", minBytes: floor}, base).failures)
            .toEqual([]);
    });
});

describe("failing parity checks", () => {
    test("reports a missing required phrase", () => {
        const result = checkSkillParity(
            root,
            {skill: "carved", mustContain: ["这句话哪儿都没有"]},
            base,
        );
        expect(result.failures.join()).toContain("Required phrase is missing");
    });

    test("reports a missing required heading", () => {
        const result = checkSkillParity(
            root,
            {skill: "carved", mustHaveHeadings: ["## 不存在的标题"]},
            base,
        );
        expect(result.failures.join()).toContain("Required heading is missing");
    });

    test("enforces the skeleton byte ceiling", () => {
        const result = checkSkillParity(root, {skill: "carved", maxSkeletonBytes: 10}, base);
        expect(result.failures.join()).toContain("Resident skeleton");
    });

    test("enforces the total size ratio", () => {
        const shrunk: SkillBaselineEntry = {
            ...base,
            unionBytes: Math.floor(carved.unionBytes / 2),
        };
        const result = checkSkillParity(root, {skill: "carved", maxSizeRatio: 1.05}, shrunk);
        expect(result.failures.join()).toContain("Size ratio");
    });

    test("enforces the minimum total size", () => {
        const result = checkSkillParity(
            root,
            {skill: "carved", minBytes: carved.unionBytes * 10},
            base,
        );
        expect(result.failures.join()).toContain("is below");
    });

    test("reports a missing baseline for ratio checks", () => {
        const result = checkSkillParity(
            root,
            {skill: "carved", maxSizeRatio: 1.05},
            undefined,
        );
        expect(result.failures.join()).toContain("Baseline has no entry for this Skill");
    });

    test("reports an unreadable skill instead of passing", () => {
        const result = checkSkillParity(
            root,
            {skill: "不存在的技能", mustContain: ["x"]},
            base,
        );
        expect(result.failures.join()).toContain("Cannot read Skill product");
    });
});

describe("baseline capture", () => {
    test("captures both skills with accurate section and byte totals", () => {
        const baseline = captureBaseline(root, "test-tag");
        expect(baseline.totalSkills).toBe(2);
        expect(baseline.skills["carved"]!.sectioned).toBe(true);
        expect(baseline.skills["mono"]!.sectioned).toBe(false);
        expect(Object.values(baseline.skills)
            .reduce((sum, entry) => sum + entry.unionBytes, 0))
            .toBe(baseline.totalCorpusBytes);
        expect(baseline.tag).toBe("test-tag");
    });
});
