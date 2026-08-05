#!/usr/bin/env bun
/**
 * @fileoverview 按 diff 挑付费用例并（可选）直接跑。
 *
 * 对应参考实现的 eval:select。挑选逻辑全在 test/helpers/touchfiles.ts,
 * 这里只负责取改动清单、打印结果、按需转交给 bun test。
 *
 * 用法:
 *   bun scripts/test-select.ts                  # 只打印挑中哪些
 *   bun scripts/test-select.ts --run            # 挑完直接跑(gate 档)
 *   bun scripts/test-select.ts --run --tier periodic
 *   bun scripts/test-select.ts --base origin/dev
 *   bun scripts/test-select.ts --all            # 无视 diff,全跑
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {E2E_TOUCHFILES, detectBaseBranch, getChangedFiles, selectTests} from "../test/helpers/touchfiles.ts";

const ROOT = join(import.meta.dir, "..");

/** 认得的旗标。给错的当场停,不要静默按缺省跑掉一堆钱。 */
const FLAGS = ["--run", "--all", "--tier", "--base", "--help", "-h"] as const;

function main(): number {
    const argv = process.argv.slice(2);
    for (const a of argv) {
        if (a.startsWith("-") && !FLAGS.includes(a as typeof FLAGS[number])) {
            process.stderr.write(`test-select: 不认识的参数 ${a}\n`);
            return 2;
        }
    }
    if (argv.includes("--help") || argv.includes("-h")) {
        process.stdout.write(
            "用法: bun scripts/test-select.ts [--run] [--all] [--tier gate|periodic] [--base <ref>]\n",
        );
        return 0;
    }

    const tierIdx = argv.indexOf("--tier");
    const tier = tierIdx >= 0 ? argv[tierIdx + 1] : "gate";
    if (tier !== "gate" && tier !== "periodic") {
        process.stderr.write(`test-select: --tier 只能是 gate 或 periodic,收到 ${tier}\n`);
        return 2;
    }
    const baseIdx = argv.indexOf("--base");
    const all = argv.includes("--all");

    let selected: string[];
    let reason: string;
    if (all) {
        selected = Object.keys(E2E_TOUCHFILES);
        reason = "--all";
    } else {
        const base = baseIdx >= 0 ? argv[baseIdx + 1] : detectBaseBranch(ROOT);
        if (!base) {
            process.stderr.write("test-select: 定不出基线 ref(试过 origin/main、origin/master、main、master)\n");
            return 1;
        }
        const changed = getChangedFiles(base, ROOT);
        if (changed === null) {
            // git 算不出这个 ref。**不能当成「没有改动」** —— 那会打印
            // 「没有需要跑的」并退 0，而真相是该跑哪些还没算出来。
            process.stderr.write(
                `test-select: 取不到 ${base}...HEAD 的改动清单（ref 不存在，或不是 git 仓库）。\n` +
                "这不是「没有改动」——是算不出该跑哪些。检查 --base 的值。\n",
            );
            return 1;
        }
        const r = selectTests(changed);
        selected = r.selected;
        reason = `${r.reason}（基线 ${base}，改动 ${changed.length} 个文件）`;
    }

    process.stdout.write(`挑中 ${selected.length}/${Object.keys(E2E_TOUCHFILES).length} 个付费用例文件 — ${reason}\n`);
    for (const f of selected) { process.stdout.write(`  → ${f}\n`); }
    if (selected.length === 0) {
        process.stdout.write("没有需要跑的。\n");
        return 0;
    }
    if (!argv.includes("--run")) {
        process.stdout.write("\n(只是预览。加 --run 才真跑，会花钱。)\n");
        return 0;
    }

    const p = spawnSync("bun", ["test", "--retry", "2", ...selected], {
        cwd: ROOT,
        stdio: "inherit",
        env: {...process.env, PARAX_EVALS: "1", PARAX_EVALS_TIER: tier},
    });
    return p.status ?? 1;
}

if (import.meta.main) {
    process.exit(main());
}
