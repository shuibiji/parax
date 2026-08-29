#!/usr/bin/env bun
/**
 * @fileoverview 捕获并严格读取 Autoplan 恢复点 Markdown
 */

import {createHash} from "node:crypto";
import {existsSync, readFileSync} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {PLAN_FILE_PATTERN} from "../lib/plan-artifact.ts";
import {
    parsePlanRestoreArtifact,
    parsePlanRestoreFilename,
    renderPlanRestoreArtifact,
} from "../lib/plan-restore-artifact.ts";
import {collaborationPaths} from "../lib/project-settings.ts";
import {sanitizeBranch, slugify} from "./parax-slug.ts";

// 同一秒发生文件名冲突时的最大分配次数
const ALLOCATION_ATTEMPTS = 60;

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
 * 返回当前项目的规范产物目录
 * @param root 仓库根目录
 * @returns SLUG 项目目录
 */
function projectDirectory(root: string): string {
    const remote = gitOutput(["remote", "get-url", "origin"], root);
    const slug = slugify(remote || root);
    return resolve(collaborationPaths(root, slug).planDir);
}

/**
 * 校验计划路径属于当前项目
 * @param rawPath 待检查路径
 * @param root 仓库根目录
 * @returns 规范计划路径
 */
function validatePlanPath(rawPath: string, root: string): string {
    const planPath = resolve(rawPath);
    if (
        dirname(planPath) !== projectDirectory(root)
        || !PLAN_FILE_PATTERN.test(basename(planPath))
        || !existsSync(planPath)
    ) {
        throw new Error("AUTOPLAN_RESTORE: INVALID_PLAN_PATH");
    }
    return planPath;
}

/**
 * 将时间转换为恢复点文件名使用的本地时间戳
 * @param value 时间值
 * @returns 十四位时间戳
 */
function localTimestamp(value: Date): string {
    const year = String(value.getFullYear()).padStart(4, "0");
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    const hours = String(value.getHours()).padStart(2, "0");
    const minutes = String(value.getMinutes()).padStart(2, "0");
    const seconds = String(value.getSeconds()).padStart(2, "0");
    return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

/**
 * 返回秒级 UTC 时间
 * @param value 时间值
 * @returns ISO 8601 时间
 */
function capturedTimestamp(value: Date): string {
    return value.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * 严格读取规范恢复点
 * @param rawPath 恢复点路径
 * @param directory 当前项目目录
 * @returns 解析结果和规范路径
 */
function readRestore(rawPath: string, directory: string) {
    const path = resolve(rawPath);
    if (dirname(path) !== directory) {
        throw new Error("AUTOPLAN_RESTORE: INVALID_RESTORE_PATH");
    }
    const filename = parsePlanRestoreFilename(basename(path));
    if (!filename) {
        throw new Error("AUTOPLAN_RESTORE: INVALID_RESTORE_FILENAME");
    }
    const artifact = parsePlanRestoreArtifact(readFileSync(path, "utf8"));
    if (sanitizeBranch(artifact.branch) !== filename.branch) {
        throw new Error("AUTOPLAN_RESTORE: BRANCH_FILENAME_MISMATCH");
    }
    return {path, ...artifact};
}

/**
 * 分配未占用的恢复点文件名
 * @param directory 当前项目目录
 * @param branchSafe 安全分支名
 * @param now 当前时间
 * @returns 恢复点路径
 */
function allocateRestore(directory: string, branchSafe: string, now: Date): string {
    for (let attempt = 0; attempt < ALLOCATION_ATTEMPTS; attempt++) {
        const stamp = localTimestamp(new Date(now.getTime() + attempt * 1_000));
        const path = join(directory, `${branchSafe}-autoplan-restore-${stamp}.md`);
        if (!existsSync(path)) {
            return path;
        }
    }
    throw new Error("AUTOPLAN_RESTORE: FILENAME_COLLISION");
}

/**
 * 捕获一个不可变恢复点
 * @param planPath 规范计划路径
 * @param root 仓库根目录
 * @returns 已发布恢复点路径
 */
function captureRestore(planPath: string, root: string): string {
    const branch = gitOutput(["branch", "--show-current"], root);
    if (!branch) {
        throw new Error("AUTOPLAN_RESTORE: DETACHED_HEAD");
    }
    const commitValue = gitOutput(["rev-parse", "HEAD"], root) || "";
    const commit = /^[a-f0-9]{40}$/.test(commitValue) ? commitValue : "unknown";
    const directory = projectDirectory(root);
    return withFileLock(planPath, "parax autoplan restore plan read", () => {
        const originalPlan = readFileSync(planPath, "utf8");
        const now = new Date();
        const content = renderPlanRestoreArtifact({
            captured: capturedTimestamp(now),
            branch,
            commit,
            originalPlan,
        });
        return withFileLock(
            join(directory, ".autoplan-restore"),
            "parax autoplan restore capture",
            () => {
                const path = allocateRestore(directory, sanitizeBranch(branch), now);
                writeFileAtomic(path, content);
                readRestore(path, directory);
                return path;
            },
        );
    });
}

/**
 * 计算原始计划摘要
 * @param content 原始计划正文
 * @returns 十六进制 SHA-256
 */
function planSha256(content: string): string {
    return createHash("sha256").update(content).digest("hex");
}

/**
 * 执行恢复点命令
 * @param argv 命令参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    try {
        const root = repositoryRoot();
        const directory = projectDirectory(root);
        if (argv[0] === "capture" && argv.length === 2) {
            const planPath = validatePlanPath(argv[1]!, root);
            const restorePath = captureRestore(planPath, root);
            process.stdout.write(`RESTORE_FILE=${restorePath}\n`);
            return 0;
        }
        if (argv[0] === "read" && argv.length === 2) {
            const restored = withFileLock(
                join(directory, ".autoplan-restore"),
                "parax autoplan restore read",
                () => readRestore(argv[1]!, directory),
            );
            process.stdout.write(`${JSON.stringify({
                restorePath: restored.path,
                captured: restored.captured,
                branch: restored.branch,
                commit: restored.commit,
                originalPlanSha256: planSha256(restored.originalPlan),
                originalPlan: restored.originalPlan,
            })}\n`);
            return 0;
        }
        process.stderr.write("Usage: parax-plan-restore <capture <plan.md> | read <restore.md>>\n");
        return 1;
    } catch (error) {
        process.stderr.write(`parax-plan-restore: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = dispatch(process.argv.slice(2));
}
