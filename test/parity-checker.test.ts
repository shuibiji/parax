/**
 * @fileoverview 基线检查器**自身**的单元测试。免费,用合成夹具,不碰真产物。
 *
 * 移植自参考实现 test/parity-sectioned.test.ts。
 *
 * ## 为什么要跟 parity-baseline.test.ts 分开
 *
 * 那一份把检查器跑在**真实产物**上,断言"当前 19 个技能都合格"。它证明不了
 * **检查器本身是对的** —— 一个永远返回空失败清单的检查器,在那份测试里同样全绿。
 *
 * 这一份反过来:造几个小夹具,把检查器往两边推,确认它该红时真红、该绿时真绿。
 * 尤其是分段技能那套"量并集不量骨架"的规则,只有在受控夹具上才验得干净。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    captureBaseline, checkSkillParity, readSkillForParity, type SkillBaselineEntry,
} from "./helpers/parity-baseline.ts";

const root = mkdtempSync(join(tmpdir(), "parax-parity-checker-"));
afterAll(() => { try { rmSync(root, {recursive: true, force: true}); } catch { /* 尽力 */ } });

// 分段技能:小骨架 + 两个分段,承重散文搬进分段里
mkdirSync(join(root, "skills", "carved", "sections"), {recursive: true});
writeFileSync(join(root, "skills", "carved", "SKILL.md"),
    "## Preamble (run first)\n骨架正文,决策树,版本号那步调 CLI。\n## Voice\n");
writeFileSync(join(root, "skills", "carved", "sections", "changelog.md"),
    "# Changelog\n在这里写 CHANGELOG 条目。\n");
writeFileSync(join(root, "skills", "carved", "sections", "review.md"),
    "# Review\n派出落地前的评审。\n");
// 对照组:非分段技能,全部内联
mkdirSync(join(root, "skills", "mono"), {recursive: true});
writeFileSync(join(root, "skills", "mono", "SKILL.md"),
    "## Preamble (run first)\nCHANGELOG 与评审全都写在这一份里。\n");

const carved = readSkillForParity(root, "carved");
/** 基线取"当前并集",于是比值恰好 1.0,方便把上下限往两边推。 */
const base: SkillBaselineEntry = {
    skill: "carved",
    skeletonBytes: carved.skeletonBytes,
    unionBytes: carved.unionBytes,
    lines: 0,
    descriptionBytes: 0,
    sectioned: true,
};

describe("读产物:分段技能量并集，非分段量骨架", () => {
    test("分段技能:骨架 + 全部分段合起来算", () => {
        expect(carved.sectioned).toBe(true);
        expect(carved.text, "分段里的内容没被并进来").toContain("CHANGELOG");
        expect(carved.text, "第二个分段没被并进来").toContain("派出落地前的评审");
        expect(carved.unionBytes).toBeGreaterThan(carved.skeletonBytes);
    });

    test("非分段技能:并集等于骨架", () => {
        const r = readSkillForParity(root, "mono");
        expect(r.sectioned).toBe(false);
        expect(r.unionBytes).toBe(r.skeletonBytes);
    });

    test("分段目录里的 .md.tmpl 不算进并集", () => {
        // 模板不是产物。算进去会让并集虚高,体积上限就形同虚设。
        writeFileSync(join(root, "skills", "carved", "sections", "extra.md.tmpl"), "x".repeat(5000));
        try {
            expect(readSkillForParity(root, "carved").unionBytes).toBe(carved.unionBytes);
        } finally {
            rmSync(join(root, "skills", "carved", "sections", "extra.md.tmpl"), {force: true});
        }
    });
});

describe("检查器:该绿时绿", () => {
    test("搬进分段的短语仍然算数（分段化的全部意义）", () => {
        const r = checkSkillParity(root, {
            skill: "carved",
            mustContain: ["版本号", "CHANGELOG", "派出落地前的评审"],
            mustHaveHeadings: ["## Preamble (run first)", "## Voice"],
        }, base);
        expect(r.failures).toEqual([]);
    });

    test("下限落在骨架与并集之间时通过——量的是并集", () => {
        // 这条是分段化的核心语义:总行为没缩水就算过,不能因为骨架变小而判失败。
        const floor = Math.floor((carved.skeletonBytes + carved.unionBytes) / 2);
        expect(floor).toBeGreaterThan(carved.skeletonBytes);
        expect(checkSkillParity(root, {skill: "carved", minBytes: floor}, base).failures).toEqual([]);
    });
});

describe("检查器:该红时红", () => {
    test("短语真的不见了 → 报出来", () => {
        const r = checkSkillParity(root, {skill: "carved", mustContain: ["这句话哪儿都没有"]}, base);
        expect(r.failures.join()).toContain("承重短语不见了");
    });

    test("标题不见了 → 报出来", () => {
        const r = checkSkillParity(root, {skill: "carved", mustHaveHeadings: ["## 不存在的标题"]}, base);
        expect(r.failures.join()).toContain("必需标题不见了");
    });

    test("骨架没瘦 → maxSkeletonBytes 抓住", () => {
        const r = checkSkillParity(root, {skill: "carved", maxSkeletonBytes: 10}, base);
        expect(r.failures.join()).toContain("常驻骨架");
    });

    test("体积超上限 → 抓住", () => {
        const shrunk: SkillBaselineEntry = {...base, unionBytes: Math.floor(carved.unionBytes / 2)};
        const r = checkSkillParity(root, {skill: "carved", maxSizeRatio: 1.05}, shrunk);
        expect(r.failures.join()).toContain("体积涨到基线的");
    });

    test("体积掉出下限 → 抓住", () => {
        const r = checkSkillParity(root, {skill: "carved", minBytes: carved.unionBytes * 10}, base);
        expect(r.failures.join()).toContain("像是被删空了");
    });

    test("基线里没有这个技能却要比体积 → 说清楚，不是默默放过", () => {
        const r = checkSkillParity(root, {skill: "carved", maxSizeRatio: 1.05}, undefined);
        expect(r.failures.join()).toContain("基线里没有这个技能");
    });

    test("技能读不到 → 报错而不是当成通过", () => {
        const r = checkSkillParity(root, {skill: "不存在的技能", mustContain: ["x"]}, base);
        expect(r.failures.join()).toContain("读不到技能产物");
    });
});

describe("捕获器", () => {
    test("扫出两个技能，分段标记正确，总字节等于逐条之和", () => {
        const b = captureBaseline(root, "test-tag");
        expect(b.totalSkills).toBe(2);
        expect(b.skills["carved"]!.sectioned).toBe(true);
        expect(b.skills["mono"]!.sectioned).toBe(false);
        expect(Object.values(b.skills).reduce((s, r) => s + r.unionBytes, 0)).toBe(b.totalCorpusBytes);
        expect(b.tag).toBe("test-tag");
    });
});
