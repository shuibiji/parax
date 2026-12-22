#!/usr/bin/env bun
/**
 * @fileoverview 检查受保护分支并执行 ask 或 smart 命名策略
 */

import {readFileSync} from "node:fs";
import {resolve} from "node:path";

import {
    BRANCH_TYPES,
    isProtectedBranch,
    suggestBranchName,
    suggestSmartBranchName,
    validateBranchName,
    type BranchType,
} from "../lib/safety/branch-guard.ts";
import {
    resolveBranchSettings,
    writeProjectSettings,
    type BranchNamingSettings,
    type ProjectSettings,
    type ResolvedBranchSettings,
} from "../lib/config/settings.ts";
import {deriveSlug} from "./parax-slug.ts";

// 支持的分支策略操作
const ACTIONS = ["status", "suggest", "validate", "configure"] as const;
type BranchAction = (typeof ACTIONS)[number];

// 远端分支查询结果
interface RemoteBranches {
    state: "ready" | "unknown";
    names: Set<string>;
}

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
    "Usage: parax branch <status|suggest|validate|configure> [options]",
    "",
    "  status [--project <path>] [--slug <slug>]",
    "  suggest [--project <path>] [--slug <slug>] --type <feat|fix|refactor|docs|test|chore> --text <slug> [--ticket <id>]",
    "  validate [--project <path>] [--slug <slug>] --name <branch>",
    "  configure [--project <path>] [--slug <slug>] < project-settings-patch.json",
    "    supply at least one field: branch_naming, base_branch, protected_branches",
    "    omitted fields are preserved; null removes one field",
].join("\n");

/**
 * 执行 Git 命令并保留退出状态
 * @param args Git 参数
 * @param cwd 工作目录
 * @param env 本次 Git 查询的环境
 * @returns 退出码、标准输出和错误输出
 */
function gitResult(args: string[], cwd: string, env: Readonly<NodeJS.ProcessEnv> = process.env): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {
            ...env,
            GIT_TERMINAL_PROMPT: "0",
        },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 20_000,
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 执行 Git 命令并在成功时返回输出
 * @param args Git 参数
 * @param cwd 工作目录
 * @returns 标准输出或空字符串
 */
function git(args: string[], cwd: string): string {
    const result = gitResult(args, cwd);
    return result.exitCode === 0 ? result.stdout : "";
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
    const action = rawAction as BranchAction;
    const flags = ["--project", "--slug"];
    if (action === "suggest") {
        flags.push("--type", "--text", "--ticket");
    } else if (action === "validate") {
        flags.push("--name");
    }
    const values = new Map<string, string>();
    for (let index = 0; index < rest.length; index += 2) {
        const flag = rest[index] ?? "";
        const value = rest[index + 1] ?? "";
        if (!flags.includes(flag) || !value) {
            throw new Error(`invalid branch option "${flag}"`);
        }
        if (values.has(flag)) {
            throw new Error(`duplicate branch option "${flag}"`);
        }
        values.set(flag, value);
    }
    const type = values.get("--type");
    const text = values.get("--text");
    const name = values.get("--name");
    if (action === "suggest" && (!(BRANCH_TYPES as readonly string[]).includes(type ?? "") || !text)) {
        throw new Error("suggest requires --type and --text");
    }
    if (action === "validate" && !name) {
        throw new Error("validate requires --name");
    }
    const project = values.get("--project");
    const projectRoot = project ? resolve(project) : defaultProjectRoot();
    return {
        action,
        projectRoot,
        slug: values.get("--slug") ?? deriveSlug(project ? projectRoot : process.cwd(), action === "configure"),
        ...(type ? {type: type as BranchType} : {}),
        ...(text ? {text} : {}),
        ...(values.get("--ticket") ? {ticket: values.get("--ticket")!} : {}),
        ...(name ? {name} : {}),
    };
}

/**
 * 查询真实远端的默认分支
 * @param root 仓库根目录
 * @returns 默认分支或空字符串
 */
function remoteDefaultBranch(root: string): string {
    const result = gitResult(["ls-remote", "--symref", "origin", "HEAD"], root);
    if (result.exitCode !== 0) {
        return "";
    }
    return result.stdout.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/m)?.[1] ?? "";
}

/**
 * 从配置、真实远端和本地引用确定默认分支
 * @param root 仓库根目录
 * @param configured 明确配置的分支
 * @returns 默认分支或未知状态
 */
function detectBase(root: string, configured?: string): string | null {
    if (configured) {
        return configured;
    }
    const remote = remoteDefaultBranch(root);
    if (remote) {
        return remote;
    }
    const symbolic = git(["symbolic-ref", "refs/remotes/origin/HEAD"], root);
    if (symbolic) {
        return symbolic.replace(/^refs\/remotes\/origin\//, "");
    }
    for (const candidate of ["main", "master"]) {
        if (
            gitResult(["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`], root).exitCode === 0
            || gitResult(["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], root).exitCode === 0
        ) {
            return candidate;
        }
    }
    return null;
}

/**
 * 读取本地分支名称
 * @param root 仓库根目录
 * @param env 本次 Git 查询的环境
 * @returns 本地分支名称
 */
export function localBranches(root: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string[] {
    const result = gitResult(["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"], root, env);
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trimEnd());
    }
    return result.stdout ? result.stdout.split("\n") : [];
}

/**
 * 查询真实远端的全部分支名称
 * @param root 仓库根目录
 * @returns 可用名称或未知状态
 */
function remoteBranches(root: string): RemoteBranches {
    const result = gitResult(["ls-remote", "--heads", "origin"], root);
    if (result.exitCode !== 0) {
        return {state: "unknown", names: new Set()};
    }
    const names = new Set<string>();
    for (const line of result.stdout.split("\n")) {
        const match = line.match(/\srefs\/heads\/(.+)$/);
        if (match) {
            names.add(match[1]!);
        }
    }
    return {state: "ready", names};
}

/**
 * 返回已知保护状态，只有判断依赖未知基线时才返回空值
 * @param name 分支名称
 * @param base 基线分支
 * @param patterns 生效的保护规则
 */
function protectionStatus(name: string, base: string | null, patterns: readonly string[]): boolean | null {
    if (isProtectedBranch(name, base, patterns)) {
        return true;
    }
    return base === null ? null : false;
}

/**
 * 查询候选分支的存在情况，远端可查时一并判断是否受保护
 * @param root 仓库根目录
 * @param name 分支名称
 * @param remote 已完成的远端查询
 * @param settings 项目生效的分支策略
 * @returns 候选名称的存在情况和保护状态
 */
function candidateStatus(
    root: string,
    name: string,
    remote: RemoteBranches,
    settings: ResolvedBranchSettings,
): {local: boolean; remote: "exists" | "absent" | "unknown"; protected?: boolean | null} {
    const local = gitResult(["show-ref", "--verify", `refs/heads/${name}`], root).exitCode === 0;
    if (remote.state === "unknown") {
        return {local, remote: "unknown"};
    }
    const base = detectBase(root, settings.baseBranch);
    return {
        local,
        remote: remote.names.has(name) ? "exists" : "absent",
        protected: protectionStatus(name, base, settings.protectedBranches),
    };
}

/**
 * 读取并校验项目设置补丁输入
 * @returns 省略字段保留且空值删除的设置补丁
 */
function projectSettingsPatch(): ProjectSettings {
    const content = readFileSync(0, "utf8");
    if (!content.trim()) {
        throw new Error("configure requires one JSON object on stdin");
    }
    let value: unknown;
    try {
        value = JSON.parse(content) as unknown;
    } catch (error) {
        throw new Error(`configure input is not valid JSON: ${(error as Error).message}`);
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("configure input must be one JSON object");
    }
    const input = value as Record<string, unknown>;
    const allowed = new Set(["branch_naming", "base_branch", "protected_branches"]);
    const keys = Object.keys(input);
    if (keys.length === 0) {
        throw new Error("configure input must contain at least one project setting");
    }
    for (const key of keys) {
        if (!allowed.has(key)) {
            throw new Error(`configure input contains unknown field ${key}`);
        }
    }
    const patch: ProjectSettings = {};
    if (Object.hasOwn(input, "branch_naming")) {
        patch.branch_naming = input.branch_naming === null
            ? undefined
            : input.branch_naming as BranchNamingSettings;
    }
    if (Object.hasOwn(input, "base_branch")) {
        patch.base_branch = input.base_branch === null
            ? undefined
            : input.base_branch as string;
    }
    if (Object.hasOwn(input, "protected_branches")) {
        patch.protected_branches = input.protected_branches === null
            ? undefined
            : input.protected_branches as string[];
    }
    return patch;
}

/**
 * 执行分支策略命令
 * @param args 已解析参数
 * @returns 进程退出码
 */
function dispatch(args: BranchArgs): number {
    if (args.action === "configure") {
        const result = writeProjectSettings(args.slug, projectSettingsPatch(), process.env, args.projectRoot);
        process.stdout.write(`${JSON.stringify(result)}\n`);
        return 0;
    }
    const settings = resolveBranchSettings(args.slug);
    if (args.action === "status") {
        const branch = gitResult(["branch", "--show-current"], args.projectRoot);
        if (branch.exitCode !== 0) {
            process.stderr.write(branch.stderr);
            return branch.exitCode;
        }
        const current = branch.stdout;
        const base = detectBase(args.projectRoot, settings.baseBranch);
        const protection = current ? protectionStatus(current, base, settings.protectedBranches) : false;
        process.stdout.write(`${JSON.stringify({
            current: current || null,
            detached: current === "",
            base,
            protected: protection,
            protectedPatterns: settings.protectedBranches,
            naming: settings.naming,
        })}\n`);
        return base === null ? 3 : 0;
    }
    if (args.action === "suggest") {
        if (settings.naming.mode === "ask") {
            process.stdout.write(`${JSON.stringify({mode: "ask", name: null})}\n`);
            return 0;
        }
        const remote = remoteBranches(args.projectRoot);
        const configuredPattern = settings.naming.pattern;
        const options = {
            type: args.type!,
            slug: args.text!,
            ...(args.ticket ? {ticket: args.ticket} : {}),
        };
        let suggestion;
        if (configuredPattern) {
            suggestion = {
                name: suggestBranchName({...options, pattern: configuredPattern}),
                pattern: configuredPattern,
                source: "configured" as const,
            };
        } else {
            suggestion = suggestSmartBranchName({
                ...options,
                observedBranches: [...localBranches(args.projectRoot), ...remote.names],
            });
        }
        const candidate = candidateStatus(args.projectRoot, suggestion.name, remote, settings);
        process.stdout.write(`${JSON.stringify({
            mode: "smart",
            ...suggestion,
            ...candidate,
        })}\n`);
        return candidate.remote === "unknown" ? 3 : 0;
    }
    const result = validateBranchName(args.name!);
    if (!result.valid) {
        process.stdout.write(`${JSON.stringify({name: args.name, ...result})}\n`);
        return 2;
    }
    const candidate = candidateStatus(
        args.projectRoot,
        args.name!,
        remoteBranches(args.projectRoot),
        settings,
    );
    process.stdout.write(`${JSON.stringify({
        name: args.name,
        ...result,
        ...candidate,
    })}\n`);
    return candidate.remote === "unknown" ? 3 : 0;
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
