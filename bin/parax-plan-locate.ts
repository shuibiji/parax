#!/usr/bin/env bun
/**
 * @fileoverview 在多个需求计划之间不猜测，安全选出一个项目级计划。
 *
 * 各技能会先处理对话中明确点名的路径，本命令只负责兜底发现。优先选择文件名来源
 * 分支提示与当前分支唯一匹配的计划，其次选择项目中唯一的候选；其余多计划状态
 * 一律返回给用户选择。
 */
import {execFileSync} from "node:child_process";
import {existsSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {deriveSlug, projectDir, sanitizeBranch} from "./parax-slug.ts";

export interface LocateResult {
    /** 文件名带有唯一当前来源分支提示的计划。 */
    mine: string[];
    /** 无法由当前来源分支提示唯一解释的项目计划。 */
    others: string[];
    /** 同时匹配其他真实分支键的当前来源文件名。 */
    ambiguous: string[];
    /** 每个歧义项对应的竞争分支键。 */
    competingKeys: string[][];
    /** 仅用于解释文件名来源提示的分支键。 */
    branchKeys: string[];
}

export interface PlanSelection {
    selected: string | null;
    candidates: string[];
    reason: "origin" | "only-project-candidate" | "choice-required" | "none";
}

/** 返回仓库中经过消毒的本地分支键。 */
export function repoBranchKeys(cwd?: string): string[] {
    try {
        const out = execFileSync("git", ["for-each-ref", "refs/heads", "--format=%(refname:short)"], {
            encoding: "utf8",
            cwd,
            stdio: ["ignore", "pipe", "ignore"],
        });
        return [...new Set(out.split("\n").map((branch) => branch.trim()).filter(Boolean)
            .map(sanitizeBranch))];
    } catch {
        return [];
    }
}

/** 返回所有能解释计划文件名来源片段的分支键。 */
export function explainingKeys(fileName: string, keys: readonly string[]): string[] {
    return keys.filter((key) =>
        fileName.includes(`-${key}-plan-`) || fileName.startsWith(`${key}-plan-`)
    );
}

function planStamp(fileName: string): string {
    return /-plan-(\d{8}-\d{6})\.md$/.exec(fileName)?.[1] ?? "";
}

/** 按文件名时间戳稳定排序候选，不使用可变的 mtime。 */
function planFiles(dir: string): string[] {
    if (!existsSync(dir)) { return []; }
    return readdirSync(dir)
        .filter((file) => file.includes("-plan-") && file.endsWith(".md"))
        .sort((left, right) =>
            planStamp(right).localeCompare(planStamp(left)) || right.localeCompare(left)
        );
}

/** 按项目计划的当前来源提示分类，但不把分支当作所有权。 */
export function locate(opts: {
    dir: string;
    branchKey: string;
    branchKeys: readonly string[];
}): LocateResult {
    const mine: string[] = [];
    const others: string[] = [];
    const ambiguous: string[] = [];
    const competingKeys: string[][] = [];
    const keys = opts.branchKey !== "" && !opts.branchKeys.includes(opts.branchKey)
        ? [...opts.branchKeys, opts.branchKey]
        : [...opts.branchKeys];

    for (const file of planFiles(opts.dir)) {
        const path = join(opts.dir, file);
        const explains = explainingKeys(file, keys);
        if (opts.branchKey !== "" && explains.length === 1 && explains[0] === opts.branchKey) {
            mine.push(path);
            continue;
        }
        others.push(path);
        if (opts.branchKey !== "" && explains.includes(opts.branchKey) && explains.length > 1) {
            ambiguous.push(path);
            competingKeys.push(explains.filter((key) => key !== opts.branchKey));
        }
    }
    return {mine, others, ambiguous, competingKeys, branchKeys: keys};
}

/** 仅在来源或项目候选数量能唯一确定时选择计划。 */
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

function arg(name: string): string | undefined {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : undefined;
}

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
    const dir = arg("dir") ?? projectDir(arg("slug") ?? deriveSlug())
        .replace(/^~/, process.env["HOME"] ?? "~");
    const result = locate({dir, branchKey, branchKeys: repoBranchKeys()});
    const selection = selectPlan(result);

    if (process.argv.includes("--json")) {
        process.stdout.write(`${JSON.stringify({...result, selection})}\n`);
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
