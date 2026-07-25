/**
 * @fileoverview 覆盖登记表与结构地板的断言。
 *
 * 判断逻辑全在 helpers/skill-coverage-checks.ts,那些函数返回失败清单;这里只负责
 * 断言清单是空的。分开是为了能给那些函数喂坏样例——见
 * skill-coverage-negative.test.ts。
 *
 * 地板那部分**遍历盘上每一个 skill**,不是挑几个写。于是新加 skill 自动被纳入,
 * 不需要谁记得回来补一条。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {
    discoverSkills,
    discoverCarvedSkills,
    checkRegistryCompleteness,
    checkSkillFloor,
    checkCarvedSkill,
} from "./helpers/skill-coverage-checks.ts";
import {SKILL_COVERAGE} from "./helpers/skill-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

describe("覆盖登记表", () => {
    test("登记表与盘上双向对账,且表内自洽", () => {
        expect(checkRegistryCompleteness(ROOT)).toEqual([]);
    });

    test("每个 skill 都至少有一条登记", () => {
        const registered = new Set(SKILL_COVERAGE.map((c) => c.skill));
        const missing = discoverSkills(ROOT).filter((s) => !registered.has(s));
        expect(missing).toEqual([]);
    });
});

describe("结构地板(逐个 skill)", () => {
    for (const skill of discoverSkills(ROOT)) {
        test(`${skill}: 文件在、frontmatter 全、是产物、正文够、无残留占位符`, () => {
            expect(checkSkillFloor(ROOT, skill)).toEqual([]);
        });
    }
});

describe("分段机制(逐个分段化 skill)", () => {
    for (const skill of discoverCarvedSkills(ROOT)) {
        test(`${skill}: 每个分段都有产物、都是生成的、骨架都引用了`, () => {
            expect(checkCarvedSkill(ROOT, skill)).toEqual([]);
        });
    }
});
