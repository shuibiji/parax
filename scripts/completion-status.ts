#!/usr/bin/env bun
/**
 * @fileoverview 打印完成度看板的当前读数
 */

import {join} from "node:path";
import {board, UPSTREAM_PAID_DENSITY} from "../test/helpers/completion-board.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 是否显示每个维度的具体条目
const showItems = process.argv.includes("--items");

const dimensions = board(ROOT);
// 对齐所有维度名称后的读数列
const nameWidth = Math.max(...dimensions.map((dimension) => dimension.name.length));
let remaining = 0;

process.stdout.write("\nCompletion board\n");
process.stdout.write("─".repeat(64) + "\n");

for (const dimension of dimensions) {
    const done = dimension.direction === "down"
        ? dimension.current === 0
        : dimension.current >= Number(UPSTREAM_PAID_DENSITY.toFixed(2));
    const mark = done ? "✔" : "·";
    const target = dimension.direction === "down" ? "→ 0" : `≥ ${UPSTREAM_PAID_DENSITY.toFixed(2)}`;
    process.stdout.write(
        `${mark} ${dimension.name.padEnd(nameWidth)} ${String(dimension.current).padStart(6)}  ${target}\n`,
    );
    process.stdout.write(`  ${dimension.source}\n`);
    if (showItems && dimension.items.length > 0) {
        for (const item of dimension.items) {
            process.stdout.write(`    ${item}\n`);
        }
    }
    if (dimension.direction === "down") {
        remaining += dimension.current;
    }
}

process.stdout.write("─".repeat(64) + "\n");
process.stdout.write(
    remaining === 0
        ? "All dimensions complete.\n\n"
        : `${remaining} items remaining${showItems ? "" : " (use --items for details)"}\n\n`,
);
