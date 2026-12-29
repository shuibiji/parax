/**
 * @fileoverview 验证经验记录散文与命令行实现保持一致
 */

import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genCaptureLearnings} from "../scripts/resolvers/gen-capture-learnings.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// 经验命令行源码
const BIN_SOURCE = readFileSync(join(ROOT, "bin/parax-learning.ts"), "utf8");
// 经验写入说明
const WRITE_PROSE = genCaptureLearnings("review");
// 经验读取说明
const READ_PROSE = genPriorLearnings();

/**
 * 从命令行源码提取字符串数组
 * @param name 数组常量名称
 * @returns 数组中的字符串成员
 */
function codeList(name: string): string[] {
    const match = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(BIN_SOURCE);
    if (!match) {
        throw new Error(`Cannot find ${name} in the learning CLI source`);
    }
    return [...match[1]!.matchAll(/"([^"]+)"/g)].map((item) => item[1]!);
}

/**
 * 从生成说明中提取反引号包裹的值
 * @param prose 生成说明
 * @param after 起始标记
 * @param stopAt 结束标记
 * @returns 标记范围内的值
 */
function proseValues(prose: string, after: string, stopAt: string): string[] {
    const from = prose.indexOf(after);
    if (from < 0) {
        throw new Error(`Cannot find "${after}" in generated prose`);
    }
    const to = prose.indexOf(stopAt, from);
    const span = prose.slice(from, to < 0 ? undefined : to);
    return [...span.matchAll(/\\?`([a-z][a-z-]*)\\?`/g)].map((item) => item[1]!);
}

/**
 * 查找包含指定文本的 Skill 产物
 * @param glob Skill 产物路径表达式
 * @param needle 需要查找的文本
 * @returns 匹配的 Skill 名称
 */
function skillConsumers(glob: string, needle: string): Set<string> {
    const output = new Set<string>();
    for (const relativePath of new Bun.Glob(glob).scanSync({cwd: ROOT})) {
        if (readFileSync(join(ROOT, relativePath), "utf8").includes(needle)) {
            output.add(relativePath.split("/")[1]!);
        }
    }
    return output;
}

describe("learning metadata lists", () => {
    test("keeps all seven learning types aligned", () => {
        const code = codeList("LEARNING_TYPES");
        const prose = proseValues(WRITE_PROSE, "**Types:**", "**Confidence:**");
        expect(code.length).toBe(7);
        expect([...prose].sort()).toEqual([...code].sort());
    });

    test("keeps all four learning sources aligned", () => {
        const code = codeList("LEARNING_SOURCES");
        const prose = proseValues(WRITE_PROSE, "**Source:**", "**skill:**");
        expect(code.length).toBe(4);
        expect([...new Set(prose)].sort()).toEqual([...code].sort());
    });
});

describe("learning prose validation", () => {
    let home = "";

    beforeAll(() => {
        home = mkdtempSync(join(tmpdir(), "parax-learnings-wiring-"));
    });

    afterAll(() => {
        rmSync(home, {recursive: true, force: true});
    });

    /**
     * 调用真实经验写入命令
     * @param record 需要写入的经验记录
     * @returns 命令退出码
     */
    function logLearning(record: Record<string, unknown>): {code: number} {
        const env: Record<string, string | undefined> = {...process.env, HOME: home};
        delete env.PARAX_STATE_ROOT;
        delete env.PARAX_PROJECT_SLUG;
        const processResult = Bun.spawnSync(["bun", "bin/parax-learning.ts", "log"], {
            cwd: ROOT,
            stdin: Buffer.from(JSON.stringify(record)),
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        return {code: processResult.exitCode ?? -1};
    }

    // 合法经验记录的基础字段
    const baseRecord = {
        type: "pattern",
        key: "wiring-probe",
        insight: "x",
        source: "observed",
        skill: "review",
    };

    test("rejects non-integer confidence outside the documented range", () => {
        expect(WRITE_PROSE).toContain("7.5 is rejected");
        expect(logLearning({...baseRecord, confidence: 7.5}).code).not.toBe(0);
        expect(logLearning({...baseRecord, confidence: 0}).code).not.toBe(0);
        expect(logLearning({...baseRecord, confidence: 11}).code).not.toBe(0);
        expect(logLearning({...baseRecord, confidence: 8}).code).toBe(0);
    });

    test("accepts letter cases and rejects spaces in learning keys", () => {
        expect(WRITE_PROSE).toMatch(/letters, digits, hyphens, and underscores only/);
        expect(logLearning({...baseRecord, key: "Wiring-Probe", confidence: 8}).code).toBe(0);
        expect(logLearning({...baseRecord, key: "wiring probe", confidence: 8}).code).not.toBe(0);
        expect(logLearning({...baseRecord, key: "wiring_probe-2", confidence: 8}).code).toBe(0);
    });

    test("accepts every documented type and rejects an unknown type", () => {
        for (const type of codeList("LEARNING_TYPES")) {
            expect(
                logLearning({...baseRecord, type, key: `probe-${type}`, confidence: 8}).code,
                `Learning type ${type} was rejected`,
            ).toBe(0);
        }
        expect(logLearning({...baseRecord, type: "nonexistent", confidence: 8}).code).not.toBe(0);
    });
});

describe("learning decay rules", () => {
    test("keeps user-stated and cross-model sources outside decay", () => {
        expect(WRITE_PROSE).toContain("Scores for user-stated and cross-model records do not decay.");
    });
});

describe("learning search fields", () => {
    test("keeps both prose generators aligned on Skill-name exclusion", () => {
        expect(WRITE_PROSE).toMatch(/search does not match on it/);
        expect(READ_PROSE).toMatch(/skill names are not searchable/);
    });
});

describe("learning Skill consumers", () => {
    test("Learn treats a missing database as empty without asking for migration", () => {
        const template = readFileSync(join(ROOT, "skills/learn/SKILL.md.tmpl"), "utf8");
        expect(template).toContain("If no database exists, the result is empty.");
        expect(template).not.toMatch(/legacy databases|migrat/i);
    });

    test("keeps the explicit capture-placeholder consumer set documented", () => {
        const writers = new Set([
            ...skillConsumers("skills/*/SKILL.md", "_Capture learnings_"),
            ...skillConsumers("skills/*/sections/*.md", "_Capture learnings_"),
        ]);
        expect([...writers].sort()).toEqual([
            "autoplan",
            "case-review",
            "design-consultation",
            "design-html",
            "design-review",
            "design-shotgun",
            "implement",
            "plan",
            "plan-case-review",
            "plan-design-review",
            "plan-eng-review",
            "plan-review",
            "qa",
            "qa-only",
            "review",
            "ship",
        ]);
    });

    test("each tier-two skill has one prefilled learning example in its main text or sections", () => {
        const mains = skillConsumers("skills/*/SKILL.md", "_Capture learnings_");
        const sections = skillConsumers("skills/*/sections/*.md", "_Capture learnings_");
        expect(mains.size).toBe(12);
        expect([...sections].sort()).toEqual(["plan-case-review", "plan-design-review", "plan-eng-review", "plan-review"]);
        const skills = skillConsumers("skills/*/SKILL.md", "## Operational Self-Improvement");
        expect(skills.size).toBe(mains.size + sections.size + 4);
        expect([...skills].filter((skill) => !mains.has(skill) && !sections.has(skill)).sort()).toEqual(["codex", "context-restore", "context-save", "learn"]);
        for (const skill of skills) {
            const main = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            const parts = [...new Bun.Glob(`skills/${skill}/sections/*.md`).scanSync({cwd: ROOT})];
            const text = [main, ...parts.map((path) => readFileSync(join(ROOT, path), "utf8"))].join("\n");
            const examples = [...text.matchAll(/^bun "\$\{PARAX_ROOT\}\/bin\/parax-learning\.ts" log <<'JSON'\n(\{.+\})\nJSON$/gm)];
            const records = examples.map((example) => JSON.parse(example[1]!));
            expect(records, skill).toHaveLength(skill === "review" ? 2 : 1);
            expect(records.filter((record) => record.key === "short-key").map((record) => record.skill)).toEqual([skill]);
            if (skill === "review") {
                expect(records).toContainEqual({skill, type: "pitfall", key: "plan-delivery-gap-<kebab-summary>", insight: "parax-plan://<slug>/<plan_key>: Planned X but delivered Y", confidence: 8, source: "observed"});
            }
            if (mains.has(skill) || sections.has(skill)) {
                expect(main).toContain("If the example is in a review section that this run skips, use just its logging example.");
            }
            expect(main, skill).toContain("If you already tried to log a finding this session, use that result instead of logging it again. Report a learning as saved only if the command exits with code 0. If it fails, report the actual error, skip that optional record, and continue with independent work.");
        }
    });

    test("keeps Learn outside capture-placeholder users and all capture users in the reader set", () => {
        const readerMains = skillConsumers("skills/*/SKILL.md", "_Prior learnings_");
        const readerSections = skillConsumers("skills/*/sections/*.md", "_Prior learnings_");
        expect(readerMains.size).toBe(11);
        expect([...readerSections].sort()).toEqual([
            "design-consultation",
            "plan-case-review",
            "plan-eng-review",
            "qa",
            "qa-only",
            "ship",
        ]);
        const writers = new Set([
            ...skillConsumers("skills/*/SKILL.md", "_Capture learnings_"),
            ...skillConsumers("skills/*/sections/*.md", "_Capture learnings_"),
        ]);
        const readers = new Set([...readerMains, ...readerSections]);
        expect([...writers].filter((skill) => !readers.has(skill))).toEqual([]);
        expect([...readers].filter((skill) => !writers.has(skill))).toEqual(["learn"]);
    });
});
