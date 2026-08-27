/**
 * @fileoverview 验证 Skill 覆盖登记表和所有生成产物的结构下限
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    checkCarvedSkill,
    checkRegistryCompleteness,
    checkSkillFloor,
    discoverCarvedSkills,
    discoverSkills,
} from "./helpers/skill-coverage-checks.ts";
import {SKILL_COVERAGE} from "./helpers/skill-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

describe("Skill coverage registry", () => {
    test("the registry and generated Skills agree in both directions", () => {
        expect(checkRegistryCompleteness(ROOT)).toEqual([]);
    });

    test("every generated Skill has at least one coverage entry", () => {
        const registered = new Set(SKILL_COVERAGE.map((coverage) => coverage.skill));
        const missing = discoverSkills(ROOT).filter((skill) => !registered.has(skill));
        expect(missing).toEqual([]);
    });
});

describe("structural floor for every Skill", () => {
    for (const skill of discoverSkills(ROOT)) {
        test(`${skill}: files, frontmatter, generated markers, body, and placeholders are valid`, () => {
            expect(checkSkillFloor(ROOT, skill)).toEqual([]);
        });
    }
});

describe("section contract for every carved Skill", () => {
    for (const skill of discoverCarvedSkills(ROOT)) {
        test(`${skill}: every generated section exists and is referenced by the skeleton`, () => {
            expect(checkCarvedSkill(ROOT, skill)).toEqual([]);
        });
    }
});
