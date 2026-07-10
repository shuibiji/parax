/**
 * @fileoverview 生成器接线:每个 gen-*.ts 必须被 index.ts(普通宏)或 gen-preamble.ts
 * (开场白组装)之一引用,否则是写了没接、构建永不会调的悬空生成器。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {danglingGenerators} from "./helpers/skill-invariants";

const ROOT = join(import.meta.dir, "..");

describe("生成器接线", () => {
    test("每个 gen-*.ts 都接进 index.ts 或 gen-preamble.ts", () => {
        expect(danglingGenerators(ROOT)).toEqual([]);
    });
});
