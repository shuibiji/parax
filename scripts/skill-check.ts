#!/usr/bin/env bun
/**
 * @fileoverview 检查生成产物新鲜度并输出仓库 Skill 概览
 */

import {readdirSync} from "node:fs";
import {join} from "node:path";

import {ALL_HOST_NAMES} from "../hosts/index.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 执行子命令并返回退出码
 * @param cmd 命令及参数
 * @param loud 是否继承标准输出和错误输出
 * @param env 需要覆盖的环境变量
 * @returns 子进程退出码
 */
function exitCode(
    cmd: string[],
    loud: boolean,
    env: Record<string, string> = {},
): number {
    return Bun.spawnSync(cmd, {
        cwd: ROOT,
        env: {...process.env, ...env},
        stdout: loud ? "inherit" : "ignore",
        stderr: loud ? "inherit" : "ignore",
    }).exitCode ?? -1;
}

process.stdout.write("\n=== skill:check ===\n");

// 对每个宿主执行只读构建并检查盘上产物
const freshExits = ALL_HOST_NAMES.map((host) => ({
    host,
    exit: exitCode(
        ["bun", "scripts/gen-skill-docs.ts", "--dry-run"],
        true,
        {PARAX_HOST: host},
    ),
}));
const built = freshExits.every(({exit}) => exit === 0 || exit === 1);
const stale = freshExits.some(({exit}) => exit !== 0);

// 统计 Skill 和命令数量
const skills = readdirSync(join(ROOT, "skills"), {withFileTypes: true})
    .filter((entry) => entry.isDirectory()).length;
const bins = readdirSync(join(ROOT, "bin"))
    .filter((file) => file.endsWith(".ts")).length;

process.stdout.write(`  [${built ? "✓" : "✗"}] build\n`);
process.stdout.write(
    `  [${stale ? "✗" : "✓"}] generated docs and llms.txt in sync with .tmpl`
    + `${stale ? " — stale files and matching PARAX_HOST build commands are shown above" : ""}\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = built && !stale;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
