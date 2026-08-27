#!/usr/bin/env bun
/**
 * @fileoverview 检查生成产物新鲜度并输出仓库 Skill 概览
 */

import {existsSync, mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {ALL_HOST_NAMES, getHostConfig} from "../hosts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

interface HostBuildCheck {
    host: string;
    mode: "tracked" | "transient";
    exit: number;
}

/**
 * 执行子命令并返回退出码
 * @param command 命令及参数
 * @param loud 是否继承标准输出和错误输出
 * @param env 需要覆盖的环境变量
 * @returns 子进程退出码
 */
function exitCode(
    command: string[],
    loud: boolean,
    env: Record<string, string> = {},
): number {
    return Bun.spawnSync(command, {
        cwd: ROOT,
        env: {...process.env, ...env},
        stdout: loud ? "inherit" : "ignore",
        stderr: loud ? "inherit" : "ignore",
    }).exitCode ?? -1;
}

/**
 * 检查一个宿主的生成结果
 * @param host 宿主名称
 * @returns 构建模式和退出码
 */
function checkHostBuild(host: string): HostBuildCheck {
    const config = getHostConfig(host);
    if (config.install.linkingStrategy !== "symlink-generated") {
        return {
            host,
            mode: "tracked",
            exit: exitCode(
                ["bun", "scripts/gen-skill-docs.ts", "--dry-run"],
                true,
                {PARAX_HOST: host},
            ),
        };
    }

    const outputRoot = mkdtempSync(join(tmpdir(), `parax-skill-check-${host}-`));
    try {
        return {
            host,
            mode: "transient",
            exit: exitCode(
                ["bun", "scripts/gen-skill-docs.ts"],
                true,
                {
                    PARAX_HOST: host,
                    PARAX_GENERATED_ROOT: outputRoot,
                },
            ),
        };
    } finally {
        rmSync(outputRoot, {recursive: true, force: true});
    }
}

process.stdout.write("\n=== skill:check ===\n");

const hostChecks = ALL_HOST_NAMES.map(checkHostBuild);
const trackedFresh = hostChecks
    .filter(({mode}) => mode === "tracked")
    .every(({exit}) => exit === 0);
const transientBuilt = hostChecks
    .filter(({mode}) => mode === "transient")
    .every(({exit}) => exit === 0);
const buildsStarted = hostChecks.every(({mode, exit}) =>
    mode === "tracked" ? exit === 0 || exit === 1 : exit === 0,
);
const sourceOutputAbsent = !existsSync(join(ROOT, ".agents"));

// 统计 Skill 和命令数量
const skills = readdirSync(join(ROOT, "skills"), {withFileTypes: true})
    .filter((entry) => entry.isDirectory()).length;
const bins = readdirSync(join(ROOT, "bin"))
    .filter((file) => file.endsWith(".ts")).length;

process.stdout.write(`  [${buildsStarted ? "✓" : "✗"}] build\n`);
for (const {host, mode, exit} of hostChecks) {
    process.stdout.write(
        `  [${exit === 0 ? "✓" : "✗"}] ${host} ${mode} host output\n`,
    );
}
process.stdout.write(
    `  [${sourceOutputAbsent ? "✓" : "✗"}] source checkout has no transient .agents output\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = buildsStarted && trackedFresh && transientBuilt && sourceOutputAbsent;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
