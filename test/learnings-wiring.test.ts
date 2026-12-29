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
// 经验写入说明
const WRITE_PROSE = genCaptureLearnings("review");
// 经验读取说明
const READ_PROSE = genPriorLearnings();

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

describe("learning prose validation", () => {
    let home: string;
    let types: string[];
    let sources: string[];

    /**
     * 在隔离项目中读取统计或写入一条经验
     * @param record 待写入的经验，留空时读取统计
     */
    function learning(record?: Record<string, unknown>) {
        const result = Bun.spawnSync([process.execPath, "bin/parax-learning.ts", record ? "log" : "stats"], {
            cwd: ROOT,
            stdin: record ? Buffer.from(JSON.stringify(record)) : "ignore",
            env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(home, "state"), PARAX_PROJECT_SLUG: "wiring"},
            stdout: "pipe",
            stderr: "pipe",
        });
        return {status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
    }

    beforeAll(() => {
        home = mkdtempSync(join(tmpdir(), "parax-learnings-wiring-"));
        const stats = learning();
        expect(stats.status, stats.stderr).toBe(0);
        const {byType, bySource} = JSON.parse(stats.stdout);
        types = Object.keys(byType).sort();
        sources = Object.keys(bySource).sort();
    });

    afterAll(() => {
        rmSync(home, {recursive: true, force: true});
    });

    test("keeps all seven learning types aligned", () => {
        const prose = proseValues(WRITE_PROSE, "**Types:**", "**Confidence:**");
        expect(types).toHaveLength(7);
        expect(prose.sort()).toEqual(types);
    });

    test("keeps all four learning sources aligned", () => {
        const prose = proseValues(WRITE_PROSE, "**Source:**", "**skill:**");
        expect(sources).toContain("unknown");
        const documented = sources.filter(source => source !== "unknown");
        expect(documented).toHaveLength(4);
        expect([...new Set(prose)].sort()).toEqual(documented);
    });

    // 合法经验记录的基础字段
    const baseRecord = {
        type: "pattern",
        key: "wiring-probe",
        insight: "x",
        source: "observed",
        skill: "review",
    };

    const success = {status: 0, stdout: "", stderr: ""};
    test("rejects fractional and out-of-range confidence", () => {
        expect(WRITE_PROSE).toContain("7.5 is rejected");
        for (const confidence of [7.5, 0, 11]) {
            expect(learning({...baseRecord, confidence})).toEqual({
                status: 1, stdout: "", stderr: "learning: confidence must be int 1-10\n",
            });
        }
        expect(learning({...baseRecord, confidence: 8})).toEqual(success);
    });

    test("accepts ASCII keys in either case and rejects spaces and accented letters", () => {
        expect(WRITE_PROSE).toContain("letters, digits, hyphens, and underscores only");
        expect(learning({...baseRecord, key: "Wiring-Probe", confidence: 8})).toEqual(success);
        expect(learning({...baseRecord, key: "wiring_probe-2", confidence: 8})).toEqual(success);
        for (const key of ["wiring probe", "café"]) {
            expect(learning({...baseRecord, key, confidence: 8})).toEqual({
                status: 1, stdout: "", stderr: "learning: key must be a string of letters, digits, hyphens, or underscores\n",
            });
        }
    });

    test("accepts every documented type and rejects an unknown type", () => {
        for (const type of types) {
            expect(learning({...baseRecord, type, key: `probe-${type}`, confidence: 8}), type).toEqual(success);
        }
        expect(learning({...baseRecord, type: "nonexistent", confidence: 8})).toEqual({
            status: 1, stdout: "", stderr: 'learning: illegal type "nonexistent"\n',
        });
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
    const products = ["skills/*/SKILL.md", "skills/*/sections/*.md"]
        .flatMap(pattern => [...new Bun.Glob(pattern).scanSync({cwd: ROOT})])
        .map(path => ({path, skill: path.split("/")[1]!, main: path.endsWith("/SKILL.md"), text: readFileSync(join(ROOT, path), "utf8")}));

    /**
     * 按正文位置找出使用指定规则的入口
     * @param main 是否检查主文件
     * @param marker 规则标记
     */
    function consumers(main: boolean, marker: string): Set<string> {
        return new Set(products.filter(doc => doc.main === main && doc.text.includes(marker)).map(doc => doc.skill));
    }

    const mains = consumers(true, "_Capture learnings_");
    const sections = consumers(false, "_Capture learnings_");
    const writers = new Set([...mains, ...sections]);

    test("Learn treats a missing database as empty", () => {
        const learn = products.find(doc => doc.main && doc.skill === "learn")!.text;
        const operations = learn.split("## Operations\n")[1]!.split("\n## ")[0]!;
        expect(operations).toContain("If no database exists, the result is empty.");
        expect(learn.replace(/\s+/g, " ")).toContain("A nonempty key uses only ASCII letters (either case), digits, hyphens, or underscores.");
    });

    test("keeps the explicit capture-placeholder consumer set documented", () => {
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

    test("each tier-two skill has a logging example and Review has a separate delivery-gap example", () => {
        expect(mains.size).toBe(12);
        expect([...sections].sort()).toEqual(["plan-case-review", "plan-design-review", "plan-eng-review", "plan-review"]);
        const skills = consumers(true, "## Operational Self-Improvement");
        expect(skills.size).toBe(mains.size + sections.size + 4);
        expect([...skills].filter((skill) => !mains.has(skill) && !sections.has(skill)).sort()).toEqual(["codex", "context-restore", "context-save", "learn"]);
        for (const skill of skills) {
            const docs = products.filter(doc => doc.skill === skill);
            const main = docs.find(doc => doc.main)!.text.split("## Operational Self-Improvement\n")[1]!.split("\n## ")[0]!;
            const examples = docs.flatMap(doc => [...doc.text.matchAll(/^bun "\$\{PARAX_ROOT\}\/bin\/parax-learning\.ts" log <<'JSON'\n(\{.+\})\nJSON$/gm)]
                .map(match => ({path: doc.path, raw: match[1]!, record: JSON.parse(match[1]!)})));
            expect(examples, skill).toHaveLength(skill === "review" ? 2 : 1);
            const file = sections.has(skill) ? "sections/review-sections.md" : "SKILL.md";
            const path = `skills/${skill}/${file}`;
            const example = examples.find(item => item.path === path)!;
            expect(example.record).toMatchObject({key: "short-key", skill});
            const capture = writers.has(skill) ? docs.find(doc => doc.path === path)!.text.split("_Capture learnings_")[1]!.split("\n## ")[0]! : main;
            expect(capture).toContain(example.raw);
            if (skill === "review") {
                expect(examples.find(item => item.path === "skills/review/sections/plan-completion.md")!.record).toEqual({skill, type: "pitfall", key: "plan-delivery-gap-<kebab-summary>", insight: "parax-plan://<slug>/<plan_key>: Planned X but delivered Y", confidence: 8, source: "observed"});
            }
            if (writers.has(skill)) {
                expect(main).toContain("If the example is in a review section that this run skips, use just its logging example.");
            }
            expect(main, skill).toContain("If you already tried to log a finding this session, use that result instead of logging it again. Report a learning as saved only if the command exits with code 0. If it fails, report the actual error, skip that optional record, and continue with independent work.");
        }
    });

    test("keeps Learn outside capture-placeholder users and all capture users in the reader set", () => {
        const readerMains = consumers(true, "_Prior learnings_");
        const readerSections = consumers(false, "_Prior learnings_");
        expect(readerMains.size).toBe(11);
        expect([...readerSections].sort()).toEqual([
            "design-consultation",
            "plan-case-review",
            "plan-eng-review",
            "qa",
            "qa-only",
            "ship",
        ]);
        const readers = new Set([...readerMains, ...readerSections]);
        expect([...writers].filter((skill) => !readers.has(skill))).toEqual([]);
        expect([...readers].filter((skill) => !writers.has(skill))).toEqual(["learn"]);
    });
});
