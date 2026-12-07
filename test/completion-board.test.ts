/**
 * @fileoverview 验证完成度看板的固定维度与单向棘轮
 */

import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {board, UPSTREAM_PAID_DENSITY} from "./helpers/completion-board.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
const dimensions = board(ROOT);

// 前三项待办须保持为零，付费用例密度须达到下限
const RATCHET = {
    remaining: 0,
    paidDensityMinimum: UPSTREAM_PAID_DENSITY,
};

describe("completion board dimensions", () => {
    test("keeps the four dimension names and directions in order", () => {
        expect(dimensions.map(({name, direction}) => [name, direction])).toEqual([
            ["Resolvers without guards", "down"],
            ["Resolvers without an upstream comparison", "down"],
            ["Scripts without guards", "down"],
            ["Paid cases per Skill", "up"],
        ]);
    });

    test("explains how every dimension is calculated", () => {
        const anchors = [
            ["resolver-coverage-registry.ts", "empty guards"],
            ["resolver coverage registry", "upstream state is unknown"],
            ["SCRIPT_GUARD_TODO", "unreferenced by tests"],
            ["test/skill-e2e-*.test.ts", "divided by", "Skill"],
        ];
        for (const [index, terms] of anchors.entries()) {
            for (const term of terms) {
                expect(dimensions[index]!.source).toContain(term);
            }
        }
    });
});

describe("completion board forward ratchet", () => {
    test("keeps all three backlogs at zero", () => {
        for (const dimension of dimensions.filter((entry) => entry.direction === "down")) {
            expect(dimension.current, `${dimension.name}:\n  ${dimension.items.join("\n  ")}`).toBe(RATCHET.remaining);
        }
    });

    test("does not fall below the upstream paid-case density", () => {
        const dimension = dimensions[3]!;
        expect(
            dimension.current,
            `${dimension.current} paid cases per Skill is below the upstream ` +
            `${UPSTREAM_PAID_DENSITY.toFixed(2)} floor`,
        ).toBeGreaterThanOrEqual(RATCHET.paidDensityMinimum);
    });
});
