#!/usr/bin/env bun
/**
 * @fileoverview 根据 Git 改动选择并按需运行付费评测文件
 */

import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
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
    let tier: "gate" | "periodic" = "gate";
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
            tier = value;
        } else if (argument === "--base") {
            const value = argv[++i];
            if (!value || value.startsWith("-")) {
                process.stderr.write("test-select: --base requires a ref\n");
                return 2;
            }
            baseRef = value;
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
    // 仅读取开关声明，混合套件有一组启用就计入该档
    let enabled = 0;
    for (const file of selected) {
        const source = readFileSync(join(ROOT, file), "utf8");
        const switches = source.split("\n").filter(line => line.includes(`evalsEnabled("${tier}")`) || line.includes(`suite("${tier}")`));
        let decision = "enabled";
        if (switches.length === 0) {
            decision = "skipped (tier)";
        } else if (process.env.PARAX_EVALS_CODEX !== "1" && switches.every(line => line.includes("PARAX_EVALS_CODEX"))) {
            decision = "skipped (PARAX_EVALS_CODEX)";
        } else {
            enabled++;
        }
        process.stdout.write(`  ${decision}: ${file}\n`);
    }
    process.stdout.write(`Enabled ${enabled}, skipped ${selected.length - enabled} (tier: ${tier})\n`);
    if (!run) {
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
