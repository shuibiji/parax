/**
 * @fileoverview 所有分段 skill 的静态顺序门。manifest、骨架和分段产物必须一起移动。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {checkCarveCompleteness, checkCarveOrdering} from "./helpers/carve-guard-checks.ts";

const ROOT = join(import.meta.dir, "..");

describe("分段守卫完整性", () => {
    test("盘上分段 skill 与唯一登记表双向一致", () => {
        expect(checkCarveCompleteness(ROOT)).toEqual([]);
    });
});

describe("分段执行顺序", () => {
    for (const guard of Object.values(CARVE_GUARDS)) {
        test(`${guard.skill}:STOP 顺序、前置步骤、移出正文与收尾闸`, () => {
            expect(checkCarveOrdering(ROOT, guard)).toEqual([]);
        });
    }
});
