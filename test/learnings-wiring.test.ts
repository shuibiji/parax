/**
 * @fileoverview 业务接线：经验库散文承诺的规矩，命令行必须真的执行。
 *
 * 两段散文各在一端：`gen-capture-learnings.ts` 告诉模型怎么写、
 * `gen-prior-learnings.ts` 告诉模型怎么搜。**散文是模型唯一的说明书** ——
 * 它按散文说的字段值去写，命令行按自己的清单去校验。两边清单一旦不一致，
 * 模型会照散文写出一条被拒的记录，而它不知道为什么被拒。
 *
 * 反向也一样致命：命令行放宽了（比如新增第 8 个 type），散文没跟着改，
 * 那个新能力永远没人用 —— 模型只知道散文里列的 7 个。
 *
 * CLI 参数本身的合同已由 `test/learning-cli-contract.test.ts` 覆盖（旧写法被拒、
 * 旗标校验等）。这一份只管**散文 ↔ 代码的一致性**，不重复那些。
 *
 * 真跑命令行的部分照 `learning-cli-contract.test.ts` 隔离 HOME —— 账本路径靠
 * `homedir()`（`lib/jsonl-store.ts:56`），不隔离会写坏用户的真账本。
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genCaptureLearnings} from "../scripts/resolvers/gen-capture-learnings.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

const ROOT = join(import.meta.dir, "..");
const BIN_SRC = readFileSync(join(ROOT, "bin/parax-learning.ts"), "utf8");
const WRITE_PROSE = genCaptureLearnings("review");
const READ_PROSE = genPriorLearnings();

/** 从命令行源码里抽一个 as-const 字符串数组的成员。 */
function codeList(name: string): string[] {
    const m = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(BIN_SRC);
    if (!m) throw new Error(`命令行源码里找不到 ${name}`);
    return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
}

/** 从散文里抽反引号包着的值（散文用 `pattern` 这种写法列举合法值）。 */
function proseValues(prose: string, after: string, stopAt: string): string[] {
    const from = prose.indexOf(after);
    if (from < 0) throw new Error(`散文里找不到 "${after}"`);
    const to = prose.indexOf(stopAt, from);
    const span = prose.slice(from, to < 0 ? undefined : to);
    return [...span.matchAll(/\\?`([a-z][a-z-]*)\\?`/g)].map((x) => x[1]!);
}

describe("合法值清单：散文列的 == 命令行认的", () => {
    test("type 七个,两边逐个对上", () => {
        const code = codeList("LEARNING_TYPES");
        const prose = proseValues(WRITE_PROSE, "**Types:**", "**Confidence:**");
        expect(code.length).toBe(7);
        expect([...prose].sort()).toEqual([...code].sort());
    });

    test("source 四个,两边逐个对上", () => {
        const code = codeList("LEARNING_SOURCES");
        const prose = proseValues(WRITE_PROSE, "**Source:**", "**skill:**");
        expect(code.length).toBe(4);
        expect([...new Set(prose)].sort()).toEqual([...code].sort());
    });
});

describe("散文承诺的校验,命令行真的执行", () => {
    let HOME = "";
    beforeAll(() => {
        HOME = mkdtempSync(join(tmpdir(), "parax-learnings-wiring-"));
    });
    afterAll(() => {
        rmSync(HOME, {recursive: true, force: true});
    });

    const log = (rec: Record<string, unknown>): {code: number; err: string} => {
        const p = Bun.spawnSync(["bun", "bin/parax-learning.ts", "log"], {
            cwd: ROOT,
            stdin: Buffer.from(JSON.stringify(rec)),
            env: {...process.env, HOME},
            stdout: "pipe",
            stderr: "pipe",
        });
        return {code: p.exitCode ?? -1, err: new TextDecoder().decode(p.stderr)};
    };

    const base = {type: "pattern", key: "wiring-probe", insight: "x", source: "observed", skill: "review"};

    test("散文说置信度是整数 1-10、7.5 被拒 —— 真被拒", () => {
        // 散文原话就举了 7.5。若命令行悄悄接受小数,散文这句就是假承诺。
        expect(WRITE_PROSE).toContain("7.5 is rejected");
        expect(log({...base, confidence: 7.5}).code).not.toBe(0);
        expect(log({...base, confidence: 0}).code).not.toBe(0);
        expect(log({...base, confidence: 11}).code).not.toBe(0);
        expect(log({...base, confidence: 8}).code).toBe(0);
    });

    test("散文说 key 只能小写字母数字连字符下划线 —— 大写真被拒", () => {
        // 散文里写明大小写歪一个字母就会让去重失效、堆成重复,所以这道必须硬拒。
        expect(WRITE_PROSE).toMatch(/lowercase letters, digits, hyphens, and underscores only/);
        expect(log({...base, key: "Wiring-Probe", confidence: 8}).code).not.toBe(0);
        expect(log({...base, key: "wiring probe", confidence: 8}).code).not.toBe(0);
        expect(log({...base, key: "wiring_probe-2", confidence: 8}).code).toBe(0);
    });

    test("散文列的七个 type 全都被接受,第八个被拒", () => {
        for (const t of codeList("LEARNING_TYPES")) {
            expect(log({...base, type: t, key: `probe-${t}`, confidence: 8}).code, `type ${t} 被拒了`).toBe(0);
        }
        expect(log({...base, type: "nonexistent", confidence: 8}).code).not.toBe(0);
    });
});

describe("衰减规则:散文说哪两种不衰减,代码就得只让另两种衰减", () => {
    test("user-stated 与 cross-model 不进衰减集", () => {
        expect(WRITE_PROSE).toMatch(/user-stated and cross-model never decay/);
        // 代码里衰减集是显式列举的两个,不是"除了那两个"——所以要正反都断。
        const decayLine = BIN_SRC.split("\n").find((l) => l.includes("const decays"));
        expect(decayLine, "找不到衰减判据").toBeDefined();
        expect(decayLine).toContain('"observed"');
        expect(decayLine).toContain('"inferred"');
        expect(decayLine).not.toContain('"user-stated"');
        expect(decayLine).not.toContain('"cross-model"');
    });
});

describe("搜索面:两端散文都说 skill 不参与匹配,代码就不能拿它匹配", () => {
    test("两端散文口径一致", () => {
        expect(WRITE_PROSE).toMatch(/search does not match on it/);
        expect(READ_PROSE).toMatch(/skill names are not searchable/);
    });

    test("代码的匹配面是 key + insight + files,不含 skill", () => {
        // 把 skill 加进匹配面会让"拿技能名当查询词"忽然搜出一堆——而散文明说搜不到,
        // 用户按散文用就会得到相反的结果。
        const hay = BIN_SRC.split("\n").find((l) => l.includes("const haystacks"));
        expect(hay, "找不到匹配面").toBeDefined();
        expect(hay).toContain("r.key");
        expect(hay).toContain("r.insight");
        expect(hay).toContain("r.files");
        expect(hay).not.toContain("r.skill");
    });
});

describe("消费方名单:读写两端差两处,且差的是哪两处要写明", () => {
    test("写端 9 个含 codegraph 不含 learn,读端 9 个反之", () => {
        // 名单写在两个生成器的文件头注释里。它不是装饰——名单错了会出现
        // "只记不搜"或"只搜不记"的技能,而那正是这两处刻意的例外。
        const writeSrc = readFileSync(join(ROOT, "scripts/resolvers/gen-capture-learnings.ts"), "utf8");
        const readSrc = readFileSync(join(ROOT, "scripts/resolvers/gen-prior-learnings.ts"), "utf8");
        expect(writeSrc).toMatch(/codegraph 只记不搜|codegraph.*只记/);
        expect(readSrc).toMatch(/learn 只搜不记|learn.*只搜/);
    });

    test("产物核对:带写入段的技能与带搜索段的技能,差集正是那两个", () => {
        const has = (glob: string, needle: string): Set<string> => {
            const out = new Set<string>();
            for (const rel of new Bun.Glob(glob).scanSync({cwd: ROOT})) {
                if (readFileSync(join(ROOT, rel), "utf8").includes(needle)) {
                    out.add(rel.split("/")[1]!);
                }
            }
            return out;
        };
        const writers = has("skills/*/SKILL.md", "_Capture learnings_");
        const readers = new Set([
            ...has("skills/*/SKILL.md", "_Prior learnings_"),
            ...has("skills/*/sections/*.md", "_Prior learnings_"),
        ]);
        expect([...writers].filter((s) => !readers.has(s)), "只记不搜的应当只有 codegraph").toEqual(["codegraph"]);
        expect([...readers].filter((s) => !writers.has(s)), "只搜不记的应当只有 learn").toEqual(["learn"]);
    });
});

/*
 * 与上游 gstack 比对（2026-08-06）：gstack 在两处给了可量的门槛
 * （`learnings.ts:112` 的「would this insight save time in a future session?」
 * 与 `preamble/generate-completion-status.ts:60` 的「save 5+ minutes next time」）。
 * parax 此前只有「Skip filler」这句告诫 —— 有态度，没有能判的标准。
 */
describe("★ 记经验要有可量的门槛，不能只说「别记废话」", () => {
    test("★ 写明「省 5 分钟以上」这条线", () => {
        expect(genCaptureLearnings("review").replace(/\s+/g, " "),
            "没有可量的门槛 —— 「别记废话」每个人的尺子都不一样")
            .toContain("would this have saved 5+ minutes if a future session had known it");
    });
});
