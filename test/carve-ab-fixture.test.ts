/**
 * @fileoverview 验证 A/B 种子计划中的硬伤与答案表保持同步
 */
import {describe, expect, test} from "bun:test";
import {CARVE_AB_DEFECTS, CARVE_AB_PLAN} from "./fixtures/carve-ab-plan.ts";

/**
 * 记录需要在计划中存在的硬伤锚点
 */
const DEFECT_ANCHORS: Readonly<Record<string, readonly string[]>> = {
    "d1-direction-no-evidence": ["有用户反馈慢。"],
    "d2-premise-unverified": ["后端扛得住", "不会影响正确性"],
    "d4-alternatives-none": ["自建一个进程内 LRU"],
    "d5-consistency-contradiction": ["## Constraints\n本次发布只给内部同事启用缓存。", "## Recommended Approach\n本次发布给所有用户启用缓存。"],
    "d6-wording-unverifiable": ["明显更快", "大家觉得更顺手"],
};

/**
 * 记录必须从计划中缺失的硬伤锚点
 */
const ABSENCE_DEFECTS: Readonly<Record<string, readonly string[]>> = {
    "d3-scope-no-boundary": ["不做", "Non-goals", "Out of scope", "范围边界"],
    "d7-completeness-happy-path": ["回滚", "rollback", "缓存失效", "脏数据"],
};

describe("free A/B plan seed and answer registry", () => {
    test("contains seven unique IDs across all seven dimensions", () => {
        expect(CARVE_AB_DEFECTS.length).toBe(7);
        const ids = CARVE_AB_DEFECTS.map((defect) => defect.id);
        expect(new Set(ids).size, `duplicate ids: ${ids.join(",")}`).toBe(ids.length);
        const dimensions = ids.map((id) => id.slice(0, 2)).sort();
        expect(dimensions).toEqual(["d1", "d2", "d3", "d4", "d5", "d6", "d7"]);
    });

    test("registers every answer ID in one anchor table", () => {
        for (const {id} of CARVE_AB_DEFECTS) {
            const known = Object.hasOwn(DEFECT_ANCHORS, id) ||
                Object.hasOwn(ABSENCE_DEFECTS, id);
            expect(known, `${id} is missing from both anchor tables`).toBe(true);
        }
    });

    test("keeps every required defect anchor in the plan", () => {
        for (const [id, anchors] of Object.entries(DEFECT_ANCHORS)) {
            for (const anchor of anchors) {
                expect(CARVE_AB_PLAN, `${id} lost its source anchor: ${anchor}`).toContain(anchor);
            }
        }
    });

    test("keeps every absence-based defect absent from the plan", () => {
        for (const [id, forbidden] of Object.entries(ABSENCE_DEFECTS)) {
            for (const value of forbidden) {
                expect(CARVE_AB_PLAN, `${id} no longer holds because the plan contains: ${value}`)
                    .not.toContain(value);
            }
        }
    });
});
