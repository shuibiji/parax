/**
 * @fileoverview 验证全部分段 Skill 的登记完整性和执行顺序
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {
    checkCarveCompleteness,
    checkCarveOrdering,
    checkSectionOrphans,
} from "./helpers/carve-guard-checks.ts";

const ROOT = join(import.meta.dir, "..");

describe("carve guard completeness", () => {
    test("keeps sectioned Skills synchronized with the registry", () => {
        expect(checkCarveCompleteness(ROOT)).toEqual([]);
    });

    test("keeps every generated section backed by a template", () => {
        expect(checkSectionOrphans(ROOT)).toEqual([]);
    });
});

describe("carve execution order", () => {
    for (const guard of Object.values(CARVE_GUARDS)) {
        test(`${guard.skill}: STOP order, prerequisites, moved body, and final gate`, () => {
            expect(checkCarveOrdering(ROOT, guard)).toEqual([]);
        });
    }
});
