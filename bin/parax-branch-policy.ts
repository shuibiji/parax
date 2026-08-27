#!/usr/bin/env bun
/**
 * @fileoverview 检查受保护分支和分支名称
 */

import {resolve} from "node:path";

import {
    BRANCH_TYPES,
    isProtectedBranch,
    suggestBranchName,
    validateBranchName,
    type BranchType,
} from "../lib/branch-policy.ts";
import {resolveBranchSettings} from "../lib/project-settings.ts";
import {deriveSlug} from "./parax-slug.ts";

// 支持的分支策略操作
const ACTIONS = ["status", "suggest", "validate"] as const;
type BranchAction = (typeof ACTIONS)[number];

/**
 * 分支策略命令参数
 */
interface BranchArgs {
    action: BranchAction;
    projectRoot: string;
    slug: string;
    type?: BranchType;
    text?: string;
    ticket?: string;
    name?: string;
}

// 分支策略命令帮助文本
const USAGE = [
    "Usage: parax branch <status|suggest|validate> [options]",
    "",
    "  status [--project <path>] [--slug <slug>]",
    "  suggest --type <feat|fix|refactor|docs|test|chore> --text <slug> [--ticket <id>]",
    "  validate --name <branch>",
].join("\n");

/**
 * 执行 Git 命令并返回输出
 * @param args Git 参数
 * @param cwd 工作目录
 * @returns 标准输出或空字符串
 */
function git(args: string[], cwd: string): string {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

/**
 * 返回当前仓库根目录
 * @returns 仓库根目录或当前目录
 */
function defaultProjectRoot(): string {
    const value = git(["rev-parse", "--show-toplevel"], process.cwd());
    return resolve(value || process.cwd());
}

/**
 * 解析分支策略命令参数
 * @param argv 命令参数
 * @returns 已校验参数
 */
function parseArgs(argv: readonly string[]): BranchArgs {
    const [rawAction = "", ...rest] = argv;
    if (!(ACTIONS as readonly string[]).includes(rawAction)) {
        throw new Error(`unknown branch action "${rawAction}"`);
    }
    const values = new Map<string, string>();
    for (let index = 0; index < rest.length; index += 2) {
        const flag = rest[index] ?? "";
        const value = rest[index + 1] ?? "";
        if (
            !["--project", "--slug", "--type", "--text", "--ticket", "--name"].includes(flag)
            || !value
        ) {
            throw new Error(`invalid branch option "${flag}"`);
        }
        if (values.has(flag)) {
            throw new Error(`duplicate branch option "${flag}"`);
        }
        values.set(flag, value);
    }
    const action = rawAction as BranchAction;
    const type = values.get("--type");
    const text = values.get("--text");
    const name = values.get("--name");
    if (action === "suggest" && (!(BRANCH_TYPES as readonly string[]).includes(type ?? "") || !text)) {
        throw new Error("suggest requires --type and --text");
    }
    if (action === "validate" && !name) {
        throw new Error("validate requires --name");
    }
    return {
        action,
        projectRoot: resolve(values.get("--project") ?? defaultProjectRoot()),
        slug: values.get("--slug") ?? deriveSlug(),
        ...(type ? {type: type as BranchType} : {}),
        ...(text ? {text} : {}),
        ...(values.get("--ticket") ? {ticket: values.get("--ticket")!} : {}),
        ...(name ? {name} : {}),
    };
}

/**
 * 从本地引用确定默认分支
 * @param root 仓库根目录
 * @param configured 明确配置的分支
 * @returns 默认分支
 */
function detectBase(root: string, configured?: string): string {
    if (configured) {
        return configured;
    }
    const symbolic = git(["symbolic-ref", "refs/remotes/origin/HEAD"], root);
    if (symbolic) {
        return symbolic.replace(/^refs\/remotes\/origin\//, "");
    }
    for (const candidate of ["main", "master"]) {
        if (
            git(["rev-parse", "--verify", `origin/${candidate}`], root)
            || git(["rev-parse", "--verify", candidate], root)
        ) {
            return candidate;
        }
    }
    return "main";
}

/**
 * 检查本地或远端分支是否存在
 * @param root 仓库根目录
 * @param name 分支名称
 * @returns 本地和远端存在状态
 */
function branchExistence(root: string, name: string): {local: boolean; remote: boolean} {
    return {
        local: Boolean(git(["show-ref", "--verify", `refs/heads/${name}`], root)),
        remote: Boolean(git(["show-ref", "--verify", `refs/remotes/origin/${name}`], root)),
    };
}

/**
 * 执行分支策略命令
 * @param args 已解析参数
 * @returns 进程退出码
 */
function dispatch(args: BranchArgs): number {
    const settings = resolveBranchSettings(args.projectRoot, args.slug);
    if (args.action === "status") {
        const current = git(["branch", "--show-current"], args.projectRoot);
        const base = detectBase(args.projectRoot, settings.baseBranch);
        process.stdout.write(`${JSON.stringify({
            current: current || null,
            detached: current === "",
            base,
            protected: current !== "" && isProtectedBranch(
                current,
                base,
                settings.protectedBranches,
            ),
            protectedPatterns: settings.protectedBranches,
            naming: settings.naming,
        })}\n`);
        return 0;
    }
    if (args.action === "suggest") {
        const pattern = settings.naming.mode === "project" ? settings.naming.pattern : undefined;
        const name = suggestBranchName({
            type: args.type!,
            slug: args.text!,
            ...(args.ticket ? {ticket: args.ticket} : {}),
            ...(pattern ? {pattern} : {}),
        });
        process.stdout.write(`${JSON.stringify({
            name,
            ...branchExistence(args.projectRoot, name),
        })}\n`);
        return 0;
    }
    const result = validateBranchName(args.name!);
    process.stdout.write(`${JSON.stringify({
        name: args.name,
        ...result,
        ...branchExistence(args.projectRoot, args.name!),
    })}\n`);
    return result.valid ? 0 : 2;
}

/**
 * 执行分支策略命令入口
 */
function main(): void {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
        process.stdout.write(`${USAGE}\n`);
        return;
    }
    try {
        process.exitCode = dispatch(parseArgs(argv));
    } catch (error) {
        process.stderr.write(`branch: ${(error as Error).message}\n${USAGE}\n`);
        process.exitCode = 2;
    }
}

if (import.meta.main) {
    main();
}
