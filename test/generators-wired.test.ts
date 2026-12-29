/**
 * @fileoverview 检查解析器入口和前言生成器的静态导入是否覆盖全部生成模块
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {danglingGenerators} from "./helpers/skill-invariants";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

describe("generator wiring", () => {
    test("reaches every generator through static imports from index.ts or gen-preamble.ts", () => {
        expect(danglingGenerators(ROOT)).toEqual([]);
    });
});
