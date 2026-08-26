/**
 * @fileoverview 验证完成度看板的固定维度与单向棘轮
 */

import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {board, UPSTREAM_PAID_DENSITY} from "./helpers/completion-board.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

// 四个维度只允许朝完成方向变化
const RATCHET = {
    unguardedResolvers: 0,
    upstreamUnknownResolvers: 0,
    scriptsWithoutGuards: 0,
    paidDensityMinimum: UPSTREAM_PAID_DENSITY,
};

/**
 * 读取四个完成度维度
 * @returns 完成度维度的当前读数
 */
function dimensions() {
    return board(ROOT);
}

describe("completion board dimensions", () => {
    test("keeps exactly four dimensions", () => {
        expect(
            dimensions().length,
            "The dimension count changed. Propose any new dimension before changing this contract.",
        ).toBe(4);
    });

    test("explains how every dimension is calculated", () => {
        for (const dimension of dimensions()) {
            expect(
                dimension.source.trim().length,
                `${dimension.name}: source must explain how the value is calculated`,
            ).toBeGreaterThan(10);
        }
    });
});

describe("completion board forward ratchet", () => {
    test("does not increase unguarded resolvers", () => {
        const dimension = dimensions()[0]!;
        expect(
            dimension.current,
            `${dimension.current} resolvers lack guards, above the ${RATCHET.unguardedResolvers} ratchet:\n  ` +
            dimension.items.join("\n  "),
        ).toBeLessThanOrEqual(RATCHET.unguardedResolvers);
    });

    test("does not increase upstream-unknown resolvers", () => {
        const dimension = dimensions()[1]!;
        expect(
            dimension.current,
            `${dimension.current} resolvers lack an upstream comparison, above the ` +
            `${RATCHET.upstreamUnknownResolvers} ratchet`,
        ).toBeLessThanOrEqual(RATCHET.upstreamUnknownResolvers);
    });

    test("does not increase scripts without guards", () => {
        const dimension = dimensions()[2]!;
        expect(
            dimension.current,
            `${dimension.current} scripts lack guards, above the ${RATCHET.scriptsWithoutGuards} ratchet:\n  ` +
            dimension.items.join("\n  "),
        ).toBeLessThanOrEqual(RATCHET.scriptsWithoutGuards);
    });

    test("does not fall below the upstream paid-case density", () => {
        const dimension = dimensions()[3]!;
        expect(
            dimension.current,
            `${dimension.current} paid cases per Skill is below the upstream ` +
            `${UPSTREAM_PAID_DENSITY.toFixed(2)} floor`,
        ).toBeGreaterThanOrEqual(Number(RATCHET.paidDensityMinimum.toFixed(2)));
    });
});

describe("completion board ratchet freshness", () => {
    test("updates the unguarded-resolver ratchet after improvement", () => {
        const actual = dimensions()[0]!.current;
        expect(
            RATCHET.unguardedResolvers,
            `Actual value is ${actual}; update the ratchet from ${RATCHET.unguardedResolvers}`,
        ).toBe(actual);
    });

    test("updates the upstream-unknown ratchet after improvement", () => {
        const actual = dimensions()[1]!.current;
        expect(
            RATCHET.upstreamUnknownResolvers,
            `Actual value is ${actual}; update the ratchet from ${RATCHET.upstreamUnknownResolvers}`,
        ).toBe(actual);
    });

    test("updates the scripts-without-guards ratchet after improvement", () => {
        const actual = dimensions()[2]!.current;
        expect(
            RATCHET.scriptsWithoutGuards,
            `Actual value is ${actual}; update the ratchet from ${RATCHET.scriptsWithoutGuards}`,
        ).toBe(actual);
    });
});
