/**
 * @fileoverview 验证经验记录散文与命令行实现保持一致
 */

import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genCaptureLearnings} from "../scripts/resolvers/gen-capture-learnings.ts";
import {isKnownKey, resolveGet, validateSet} from "../bin/parax-config.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// 经验命令行源码
const BIN_SOURCE = readFileSync(join(ROOT, "bin/parax-learning.ts"), "utf8");
// 经验写入说明
const WRITE_PROSE = genCaptureLearnings("review");
// 经验读取说明
const READ_PROSE = genPriorLearnings("claude");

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

    test("reports a capture as saved only from a successful write or confirmed readback", () => {
        expect(WRITE_PROSE).toContain("Exit zero confirms that the command saved the learning.");
        expect(WRITE_PROSE).toContain("STOP dependent steps");
        expect(WRITE_PROSE).toContain("A limited search with no match does not prove absence.");
    });

    beforeAll(() => {
        home = mkdtempSync(join(tmpdir(), "parax-learnings-wiring-"));
    });

    afterAll(() => {
        rmSync(home, {recursive: true, force: true});
    });

    /**
     * 调用真实经验写入命令
     * @param record 需要写入的经验记录
     * @returns 命令退出码和错误输出
     */
    function logLearning(record: Record<string, unknown>): {code: number; error: string} {
        const processResult = Bun.spawnSync(["bun", "bin/parax-learning.ts", "log"], {
            cwd: ROOT,
            stdin: Buffer.from(JSON.stringify(record)),
            env: {...process.env, HOME: home},
            stdout: "pipe",
            stderr: "pipe",
        });
        return {
            code: processResult.exitCode ?? -1,
            error: new TextDecoder().decode(processResult.stderr),
        };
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

    test("rejects learning keys outside the documented format", () => {
        expect(WRITE_PROSE).toMatch(/lowercase letters, digits, hyphens, and underscores only/);
        expect(logLearning({...baseRecord, key: "Wiring-Probe", confidence: 8}).code).not.toBe(0);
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
        expect(WRITE_PROSE).toMatch(/user-stated and cross-model never decay/);
        const decayLine = BIN_SOURCE.split("\n").find((line) => line.includes("const decays"));
        expect(decayLine, "Cannot find the decay predicate").toBeDefined();
        expect(decayLine).toContain('"observed"');
        expect(decayLine).toContain('"inferred"');
        expect(decayLine).not.toContain('"user-stated"');
        expect(decayLine).not.toContain('"cross-model"');
    });
});

describe("learning search fields", () => {
    test("uses a search result only after exit zero and continues after a failure", () => {
        expect(READ_PROSE).toContain("Read the result only after the search exits zero.");
        expect(READ_PROSE).toContain("say that no learnings were loaded this time, use none of the failed or partial output, and continue the current workflow");
    });

    test("keeps both prose generators aligned on Skill-name exclusion", () => {
        expect(WRITE_PROSE).toMatch(/search does not match on it/);
        expect(READ_PROSE).toMatch(/skill names are not searchable/);
    });

    test("searches key insight and files without searching Skill names", () => {
        const match = /const haystacks = \[([\s\S]*?)\n\s*\];/.exec(BIN_SOURCE);
        expect(match, "Cannot find the learning search fields").not.toBeNull();
        const haystacks = match![1]!;
        expect(haystacks).toContain("record.key");
        expect(haystacks).toContain("record.insight");
        expect(haystacks).toContain("record.files");
        expect(haystacks).not.toContain("record.skill");
    });
});

describe("learning Skill consumers", () => {
    test("keeps the current write-side consumer set explicit", () => {
        const writers = new Set([
            ...skillConsumers("skills/*/SKILL.md", "_Capture learnings_"),
            ...skillConsumers("skills/*/sections/*.md", "_Capture learnings_"),
        ]);
        expect([...writers].sort()).toEqual([
            "autoplan",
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

    test("keeps learn read-only and all writers in the reader set", () => {
        const writers = new Set([
            ...skillConsumers("skills/*/SKILL.md", "_Capture learnings_"),
            ...skillConsumers("skills/*/sections/*.md", "_Capture learnings_"),
        ]);
        const readers = new Set([
            ...skillConsumers("skills/*/SKILL.md", "_Prior learnings_"),
            ...skillConsumers("skills/*/sections/*.md", "_Prior learnings_"),
        ]);
        expect([...writers].filter((skill) => !readers.has(skill))).toEqual([]);
        expect([...readers].filter((skill) => !writers.has(skill))).toEqual(["learn"]);
    });
});

describe("learning quality threshold", () => {
    test("records only discoveries that save a future session time", () => {
        expect(genCaptureLearnings("review").replace(/\s+/g, " "))
            .toContain("the test is whether a future session would save time by knowing it");
    });
});

describe("cross-project learning guidance", () => {
    const prose = genPriorLearnings("claude").replace(/\s+/g, " ");

    test("documents the cross-project flag", () => {
        expect(prose, "The guidance does not mention --cross-project").toContain("--cross-project");
    });

    test("uses is-set to distinguish an unanswered choice", () => {
        expect(prose, "The guidance does not use is-set").toContain("is-set cross_project_learnings");
        expect(prose, "The guidance does not explain why get is insufficient")
            .toContain("cannot tell \"never asked\" from \"asked, and they chose the default\"");
    });

    test("provides commands for both choices", () => {
        expect(prose).toContain("set cross_project_learnings true");
        expect(prose).toContain("set cross_project_learnings false");
    });

    test("does not ask in a spawned session", () => {
        expect(prose).toContain("When `SESSION_KIND` is `spawned`, do not ask and do not write the setting");
    });

    test("asks only once", () => {
        expect(prose).toContain("Do not ask again.");
    });

    test("limits imported records to user-stated learnings", () => {
        expect(prose, "The guidance does not explain the user-stated boundary")
            .toContain("only learnings the user stated explicitly come over from other projects");
    });
});

describe("cross-project learning configuration", () => {
    test("recognizes the configuration key", () => {
        expect(
            isKnownKey("cross_project_learnings"),
            "The CLI does not recognize the documented configuration key",
        ).toBe(true);
    });

    test("keeps cross-project search disabled by default", () => {
        expect(
            resolveGet({}, "cross_project_learnings"),
            "The default must remain false until the user chooses otherwise",
        ).toBe("false");
    });

    test("accepts only boolean configuration values", () => {
        expect(validateSet("cross_project_learnings", "true")).toBeNull();
        expect(validateSet("cross_project_learnings", "false")).toBeNull();
        expect(
            validateSet("cross_project_learnings", "yes"),
            "The CLI accepted an invalid boolean value",
        ).not.toBeNull();
    });
});
