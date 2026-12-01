#!/usr/bin/env bun
/**
 * @fileoverview 根据 Git 改动选择并按需运行付费评测文件
 */

import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {E2E_TOUCHFILES, detectBaseBranch, getChangedFiles, selectTests} from "../test/helpers/touchfiles.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

// 支持的命令行选项
const FLAGS = ["--run", "--all", "--tier", "--base", "--help", "-h"] as const;

/**
 * 解析改动范围并选择或运行付费评测
 * @returns 进程退出码
 */
function main(): number {
    const argv = process.argv.slice(2);
    for (const argument of argv) {
        if (argument.startsWith("-") && !FLAGS.includes(argument as typeof FLAGS[number])) {
            process.stderr.write(`test-select: unknown option ${argument}\n`);
            return 2;
        }
    }
    if (argv.includes("--help") || argv.includes("-h")) {
        process.stdout.write(
            "usage: bun scripts/test-select.ts [--run] [--all] [--tier gate|periodic] [--base <ref>]\n",
        );
        return 0;
    }

    const tierIndex = argv.indexOf("--tier");
    const tier = tierIndex >= 0 ? argv[tierIndex + 1] : "gate";
    if (tier !== "gate" && tier !== "periodic") {
        process.stderr.write(`test-select: --tier must be gate or periodic, got ${tier}\n`);
        return 2;
    }
    const baseIndex = argv.indexOf("--base");
    const all = argv.includes("--all");

    let selected: string[];
    let reason: string;
    if (all) {
        selected = Object.keys(E2E_TOUCHFILES);
        reason = "--all";
    } else {
        const base = baseIndex >= 0 ? argv[baseIndex + 1] : detectBaseBranch(ROOT);
        if (!base) {
            process.stderr.write("test-select: cannot determine a base ref (tried origin/main, origin/master, main, master)\n");
            return 1;
        }
        const changed = getChangedFiles(base, ROOT);
        if (changed === null) {
            // 无法读取改动清单不能当成没有改动
            process.stderr.write(
                `test-select: cannot read changed files for ${base}...HEAD (missing ref or not a Git repository).\n`
                + "This is not 'no changes'; selection could not be determined. Check --base.\n",
            );
            return 1;
        }
        const result = selectTests(changed);
        selected = result.selected;
        reason = `${result.reason} (base ${base}, ${changed.length} changed files)`;
    }

    process.stdout.write(
        `Selected ${selected.length}/${Object.keys(E2E_TOUCHFILES).length} paid test files — ${reason}\n`,
    );
    for (const file of selected) {
        process.stdout.write(`  -> ${file}\n`);
    }
    if (selected.length === 0) {
        process.stdout.write("No tests selected.\n");
        return 0;
    }
    if (!argv.includes("--run")) {
        process.stdout.write("\n(Preview only. Add --run to execute paid tests.)\n");
        return 0;
    }

    const processResult = spawnSync("bun", ["test", ...selected], {
        cwd: ROOT,
        stdio: "inherit",
        env: {...process.env, PARAX_EVALS_ALL: "", PARAX_EVALS: "1", PARAX_EVALS_TIER: tier},
    });
    return processResult.status ?? 1;
}

if (import.meta.main) {
    process.exit(main());
}
