// * @fileoverview 验证 Skill 覆盖登记表的完整性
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

describe("coverage registry", () => {
    test("the registry reconciles with disk and remains internally consistent", () => {
        expect(checkRegistryCompleteness(ROOT)).toEqual([]);
    });

    test("every Skill has at least one coverage entry", () => {
        const registered = new Set(SKILL_COVERAGE.map((c) => c.skill));
        const missing = discoverSkills(ROOT).filter((s) => !registered.has(s));
        expect(missing).toEqual([]);
    });
});

describe("structural floor for each Skill", () => {
    for (const skill of discoverSkills(ROOT)) {
        test(`${skill}: 文件在、frontmatter 全、是产物、正文够、无残留占位符`, () => {
            expect(checkSkillFloor(ROOT, skill)).toEqual([]);
        });
    }
});

describe("section wiring for each sectioned Skill", () => {
    for (const skill of discoverCarvedSkills(ROOT)) {
        test(`${skill}: 每个分段都有产物、都是生成的、骨架都引用了`, () => {
            expect(checkCarvedSkill(ROOT, skill)).toEqual([]);
        });
    }
});
