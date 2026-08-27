#!/usr/bin/env bun
/**
 * @fileoverview 在多个项目计划之间安全选择当前计划
 */

import {execFileSync} from "node:child_process";
import {existsSync, readdirSync} from "node:fs";
import {join, resolve} from "node:path";

import {collaborationPaths, resolveArtifactScope} from "../lib/project-settings.ts";
import {deriveSlug, sanitizeBranch} from "./parax-slug.ts";

/**
 * 项目计划按来源分支分类后的结果
 */
export interface LocateResult {
    // 唯一匹配当前来源分支的计划
    mine: string[];
    // 无法唯一归入当前来源分支的计划
    others: string[];
    // 同时匹配多个真实分支键的计划
    ambiguous: string[];
    // 每个歧义计划对应的竞争分支键
    competingKeys: string[][];
    // 可用于解释文件名来源的分支键
    branchKeys: string[];
}

/**
 * 项目计划的选择结果
 */
export interface PlanSelection {
    selected: string | null;
    candidates: string[];
    reason: "origin" | "only-project-candidate" | "choice-required" | "none";
}

/**
 * 清理后键值相同的原始分支集合
 */
export interface BranchKeyCollision {
    key: string;
    branches: string[];
}

/**
 * 读取仓库中的本地分支名称
 * @param cwd Git 工作目录
 * @returns 排序后的原始分支名称
 */
function repoBranches(cwd?: string): string[] {
    try {
        const output = execFileSync(
            "git",
            ["for-each-ref", "refs/heads", "--format=%(refname:short)"],
            {
                encoding: "utf8",
                cwd,
                stdio: ["ignore", "pipe", "ignore"],
            },
        );
        return output.split("\n")
            .map((branch) => branch.trim())
            .filter(Boolean)
            .sort();
    } catch {
        return [];
    }
}

/**
 * 读取仓库中经过清理的本地分支键
 * @param cwd Git 工作目录
 * @returns 去重后的分支键
 */
export function repoBranchKeys(cwd?: string): string[] {
    return [...new Set(repoBranches(cwd).map(sanitizeBranch))];
}

/**
 * 查找清理后键值相同的本地分支
 * @param cwd Git 工作目录
 * @returns 按键值排序的分支冲突
 */
export function repoBranchKeyCollisions(cwd?: string): BranchKeyCollision[] {
    const byKey = new Map<string, string[]>();
    for (const branch of repoBranches(cwd)) {
        const key = sanitizeBranch(branch);
        const branches = byKey.get(key) ?? [];
        branches.push(branch);
        byKey.set(key, branches);
    }
    return [...byKey.entries()]
        .filter(([, branches]) => branches.length > 1)
        .map(([key, branches]) => ({key, branches}))
        .sort((left, right) => left.key.localeCompare(right.key));
}

/**
 * 查找能够解释计划文件名来源的分支键
 * @param fileName 计划文件名
 * @param keys 可用分支键
 * @returns 匹配的分支键
 */
export function explainingKeys(fileName: string, keys: readonly string[]): string[] {
    return keys.filter((key) =>
        fileName.includes(`-${key}-plan-`) || fileName.startsWith(`${key}-plan-`)
    );
}

/**
 * 提取计划文件名中的时间戳
 * @param fileName 计划文件名
 * @returns 十四位时间戳或空字符串
 */
function planStamp(fileName: string): string {
    return /-plan-(\d{8}-\d{6})\.md$/.exec(fileName)?.[1] ?? "";
}

/**
 * 按文件名时间戳读取项目计划
 * @param dir 项目计划目录
 * @returns 稳定排序后的计划文件名
 */
function planFiles(dir: string): string[] {
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir)
        .filter((file) => file.includes("-plan-") && file.endsWith(".md"))
        .sort((left, right) =>
            planStamp(right).localeCompare(planStamp(left)) || right.localeCompare(left)
        );
}

/**
 * 按当前来源分支分类项目计划
 *
 * 分支只用于解释文件名来源不表示计划所有权
 * @param options 计划目录和分支键
 * @returns 分类后的项目计划
 */
export function locate(options: {
    dir: string;
    branchKey: string;
    branchKeys: readonly string[];
}): LocateResult {
    const mine: string[] = [];
    const others: string[] = [];
    const ambiguous: string[] = [];
    const competingKeys: string[][] = [];
    const keys = options.branchKey !== "" && !options.branchKeys.includes(options.branchKey)
        ? [...options.branchKeys, options.branchKey]
        : [...options.branchKeys];

    for (const file of planFiles(options.dir)) {
        const path = join(options.dir, file);
        const explains = explainingKeys(file, keys);
        if (
            options.branchKey !== ""
            && explains.length === 1
            && explains[0] === options.branchKey
        ) {
            mine.push(path);
            continue;
        }
        others.push(path);
        if (
            options.branchKey !== ""
            && explains.includes(options.branchKey)
            && explains.length > 1
        ) {
            ambiguous.push(path);
            competingKeys.push(explains.filter((key) => key !== options.branchKey));
        }
    }
    return {
        mine,
        others,
        ambiguous,
        competingKeys,
        branchKeys: keys,
    };
}

/**
 * 在候选数量能够唯一确定时选择计划
 * @param result 已分类的项目计划
 * @returns 计划选择结果
 */
export function selectPlan(result: LocateResult): PlanSelection {
    const candidates = [...result.mine, ...result.others];
    if (result.mine.length === 1) {
        return {selected: result.mine[0]!, candidates, reason: "origin"};
    }
    if (candidates.length === 1) {
        return {selected: candidates[0]!, candidates, reason: "only-project-candidate"};
    }
    if (candidates.length === 0) {
        return {selected: null, candidates: [], reason: "none"};
    }
    return {selected: null, candidates, reason: "choice-required"};
}

/**
 * 读取命令行选项值
 * @param name 选项名称
 * @returns 选项值或空值
 */
function arg(name: string): string | undefined {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : undefined;
}

/**
 * 读取当前仓库根目录
 * @returns 仓库根目录或当前目录
 */
function repositoryRoot(): string {
    try {
        return resolve(execFileSync(
            "git",
            ["rev-parse", "--show-toplevel"],
            {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            },
        ).trim());
    } catch {
        return resolve(process.cwd());
    }
}

/**
 * 读取当前 Git 分支
 * @returns 当前分支名或空字符串
 */
function currentBranch(): string {
    try {
        return execFileSync("git", ["branch", "--show-current"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return "";
    }
}

if (import.meta.main) {
    const rawBranch = arg("branch") ?? currentBranch();
    const branchKey = rawBranch === "" ? "" : sanitizeBranch(rawBranch);
    const root = repositoryRoot();
    const slug = arg("slug") ?? deriveSlug();
    const scope = resolveArtifactScope(root, slug);
    const dir = arg("dir") ?? collaborationPaths(root, slug, scope).planDir;
    const collision = repoBranchKeyCollisions(root)
        .find((item) => item.key === branchKey);
    if (collision) {
        process.stdout.write(
            `KEY_COLLISION: ${collision.key} <- ${collision.branches.join(", ")}\n`,
        );
        process.exitCode = 2;
    } else if (process.argv.includes("--print-dir")) {
        process.stdout.write(`${dir}\n`);
    } else {
        const result = locate({
            dir,
            branchKey,
            branchKeys: repoBranchKeys(root),
        });
        const selection = selectPlan(result);

        if (process.argv.includes("--json")) {
            process.stdout.write(`${JSON.stringify({
                ...result,
                selection,
                dir,
            })}\n`);
        } else if (selection.reason === "none") {
            process.stdout.write("NO_PLAN\n");
        } else if (selection.selected !== null) {
            process.stdout.write(`PLAN: ${selection.selected}\n`);
        } else {
            for (const candidate of selection.candidates) {
                const origin = result.mine.includes(candidate) ? " (current origin branch)" : "";
                process.stdout.write(`CANDIDATE: ${candidate}${origin}\n`);
            }
        }
    }
}
