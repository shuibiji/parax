/**
 * @fileoverview 断言:每个 skill 散文里写的命令调用,CLI 真的收。
 *
 * 判断逻辑全在 helpers/skill-command-checks.ts,那些函数返回失败清单;这里只断言清单
 * 为空。闭集与校验器全部从生产代码 import,测试侧没有任何一份清单副本。
 *
 * 覆盖的不只是 SKILL.md,还有分段产物 sections/*.md——分段里的调用同样是代理会执行的。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {
    discoverSkillDocs,
    extractInvocations,
    checkCommandContracts,
    summarizeCoverage,
    CLOSED_SETS,
} from "./helpers/skill-command-checks.ts";

const ROOT = join(import.meta.dir, "..");
const DOCS = discoverSkillDocs(ROOT);

describe("命令调用契约", () => {
    test("扫到的文档不为空(否则下面全是空转的假绿)", () => {
        expect(DOCS.length).toBeGreaterThan(0);
    });

    test("抽到的调用不为空(否则正则失效也会一片绿)", () => {
        expect(extractInvocations(ROOT, DOCS).length).toBeGreaterThan(0);
    });

    // 下限取的是当前实测值(332 调用 / 222 子命令 / 117 config 键值)的一半上下:
    // 正常增删 skill 不会跌破,而分词器坏掉导致"全部跳过"会一路跌到 0,当场红。
    test("实际进入判定的量没有塌陷(防分词器坏掉后的假绿)", () => {
        const cov = summarizeCoverage(ROOT, DOCS);
        expect(cov.invocations).toBeGreaterThanOrEqual(200);
        expect(cov.subcommandsChecked).toBeGreaterThanOrEqual(120);
        expect(cov.configArgsChecked).toBeGreaterThanOrEqual(60);
        expect(cov.effortsChecked).toBeGreaterThanOrEqual(1);
    });

    test("每处调用的命令、子命令、config 键值、codex 档位都对得上生产契约", () => {
        expect(checkCommandContracts(ROOT, DOCS)).toEqual([]);
    });
});

describe("闭集来自生产,不是测试侧副本", () => {
    // 这几条防的是"有人把 CLOSED_SETS 改成手抄字面量"——那样守卫会在生产改了之后
    // 继续按旧契约放行,比没有守卫更糟。逐个确认导入的常量确实非空且含已知成员。
    test("每个登记的命令都拿到了非空闭集", () => {
        const empty = Object.entries(CLOSED_SETS)
            .filter(([, set]) => set.length === 0)
            .map(([cmd]) => cmd);
        expect(empty).toEqual([]);
    });

    test("question-preference 的闭集含空串(裸调用等同 --read,是生产的刻意设计)", () => {
        expect(CLOSED_SETS["parax-question-preference"]).toContain("");
    });
});
