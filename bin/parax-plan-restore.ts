#!/usr/bin/env bun
/**
 * @fileoverview 捕获并严格读取 Autoplan 恢复点 Markdown
 */

import {resolve} from "node:path";
import {captureRestore, readRestore} from "../lib/artifacts/plan-restore-artifact.ts";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {validateExistingPlanPath} from "./parax-plan.ts";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug.ts";

/**
 * 读取 Git 命令输出
 * @param args Git 参数
 * @param cwd Git 工作目录
 * @returns 成功时的输出或空值
 */
function gitOutput(args: string[], cwd: string): string | null {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        return null;
    }
    return result.stdout.toString().trim();
}

/**
 * 返回当前仓库根目录
 * @returns 规范仓库根目录
 */
function repositoryRoot(): string {
    const root = gitOutput(["rev-parse", "--show-toplevel"], process.cwd());
    if (!root) {
        throw new Error("AUTOPLAN_RESTORE: NOT_GIT_REPOSITORY");
    }
    return resolve(root);
}

/**
 * 执行恢复点命令
 * @param argv 命令参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    try {
        const root = repositoryRoot();
        assertAbsoluteStateRoot();
        if (argv[0] === "capture" && argv.length === 2) {
            const plan = validateExistingPlanPath(argv[1]!);
            const branch = gitOutput(["branch", "--show-current"], root);
            if (!branch) {
                process.stderr.write("parax-plan-restore: AUTOPLAN_RESTORE: DETACHED_HEAD\n");
                return 1;
            }
            const commit = gitOutput(["rev-parse", "--verify", "HEAD"], root) || "unknown";
            process.stdout.write(`RESTORE_FILE=${captureRestore(paraxStateRoot(), plan, branch, commit)}\n`);
            return 0;
        }
        if (argv[0] === "read" && argv.length === 2) {
            const restored = readRestore(paraxStateRoot(), deriveSlug(process.cwd(), false), argv[1]!);
            process.stdout.write(`${JSON.stringify(restored)}\n`);
            return 0;
        }
        process.stderr.write("Usage: parax-plan-restore <capture <plan-ref> | read <restore-id>>\n");
        return 1;
    } catch (error) {
        process.stderr.write(`parax-plan-restore: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = dispatch(process.argv.slice(2));
}
