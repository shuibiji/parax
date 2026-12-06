#!/usr/bin/env bun
/**
 * @fileoverview 根据 Git 改动选择并按需运行付费评测文件
 */

import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {E2E_TOUCHFILES, detectBaseBranch, getChangedFiles, selectTests} from "../test/helpers/touchfiles.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 解析改动范围并选择或运行付费评测
 * @returns 进程退出码
 */
function main(): number {
    const argv = process.argv.slice(2);
    let all = false;
    let run = false;
    let help = false;
    let baseRef: string | undefined;
    let tier: "gate" | "periodic" | undefined;
    for (let i = 0; i < argv.length; i++) {
        const argument = argv[i]!;
        if (argument === "--run") {
            run = true;
        } else if (argument === "--all") {
            all = true;
        } else if (argument === "--help" || argument === "-h") {
            help = true;
        } else if (argument === "--tier") {
            const value = argv[++i];
            if (value !== "gate" && value !== "periodic") {
                process.stderr.write(`test-select: --tier must be gate or periodic, got ${value}\n`);
                return 2;
            }
            tier ??= value;
        } else if (argument === "--base") {
            const value = argv[++i];
            if (!value || value.startsWith("-")) {
                process.stderr.write("test-select: --base requires a ref\n");
                return 2;
            }
            baseRef ??= value;
        } else {
            const error = argument.startsWith("-") ? "unknown option" : "unexpected argument";
            process.stderr.write(`test-select: ${error} ${argument}\n`);
            return 2;
        }
    }
    if (help) {
        process.stdout.write(
            "usage: bun scripts/test-select.ts [--run] [--all] [--tier gate|periodic] [--base <ref>]\n",
        );
        return 0;
    }

    let selected: string[];
    let reason: string;
    if (all) {
        selected = Object.keys(E2E_TOUCHFILES);
        reason = "--all";
    } else {
        const base = baseRef ?? detectBaseBranch(ROOT);
        if (!base) {
            process.stderr.write("test-select: cannot determine a base ref (tried origin/main, origin/master, main, master)\n");
            return 1;
        }
        const changed = getChangedFiles(base, ROOT);
        if (changed === null) {
            // 读取失败时单独报错，保留空清单的正常退出路径
            process.stderr.write(
                `test-select: cannot read committed changes since ${base}, working tree changes, or untracked files.\n`
                + "This is not 'no changes'; selection could not be determined. Check --base.\n",
            );
            return 1;
        }
        const result = selectTests(changed);
        selected = result.selected;
        reason = `${result.reason} (base ${base}, ${changed.length} changed files)`;
    }

    process.stdout.write(
        `Selected ${selected.length}/${Object.keys(E2E_TOUCHFILES).length} paid test files: ${reason}\n`,
    );
    for (const file of selected) {
        process.stdout.write(`  -> ${file}\n`);
    }
    if (selected.length === 0) {
        process.stdout.write("No tests selected.\n");
        return 0;
    }
    if (!run) {
        process.stdout.write("\n(Preview only. Add --run to execute paid tests.)\n");
        return 0;
    }

    const processResult = spawnSync("bun", ["test", ...selected], {
        cwd: ROOT,
        stdio: "inherit",
        env: {...process.env, PARAX_EVALS_ALL: "", PARAX_EVALS: "1", PARAX_EVALS_TIER: tier ?? "gate"},
    });
    return processResult.status ?? 1;
}

if (import.meta.main) {
    process.exit(main());
}
