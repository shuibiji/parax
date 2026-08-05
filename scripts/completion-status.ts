#!/usr/bin/env bun
/**
 * @fileoverview 打印完成度看板。`bun run status`
 *
 * 四个分母，全部到位就是完。数全部从盘上算出来，不是手填的 ——
 * 所以不用信谁的说法，跑一次就知道还剩多少。
 *
 * 棘轮在 test/completion-board.test.ts：这些数只许朝完成方向走，
 * 而且维度个数钉死在 4，想加第五个必须先问人。
 */
import {join} from "node:path";
import {board, UPSTREAM_PAID_DENSITY} from "../test/helpers/completion-board.ts";

const ROOT = join(import.meta.dir, "..");
const showItems = process.argv.includes("--items");

const dims = board(ROOT);
let remaining = 0;

process.stdout.write("\n完成度看板\n");
process.stdout.write("─".repeat(64) + "\n");

for (const d of dims) {
    const done = d.direction === "down"
        ? d.current === 0
        : d.current >= Number(UPSTREAM_PAID_DENSITY.toFixed(2));
    const mark = done ? "✔" : "·";
    const target = d.direction === "down" ? "→ 0" : `≥ ${UPSTREAM_PAID_DENSITY.toFixed(2)}`;
    process.stdout.write(
        `${mark} ${d.name.padEnd(28)} ${String(d.current).padStart(6)}  ${target}\n`,
    );
    process.stdout.write(`  ${d.source}\n`);
    if (showItems && d.items.length > 0) {
        for (const i of d.items) { process.stdout.write(`    ${i}\n`); }
    }
    if (d.direction === "down") { remaining += d.current; }
}

process.stdout.write("─".repeat(64) + "\n");
process.stdout.write(
    remaining === 0
        ? "全部到位。\n\n"
        : `还剩 ${remaining} 项${showItems ? "" : "（加 --items 看具体条目）"}\n\n`,
);
