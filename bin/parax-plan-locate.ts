#!/usr/bin/env bun
/**
 * @fileoverview 定位本分支的计划文件，消掉分支键嵌套带来的歧义。
 *
 * 计划文件名是 `{user}-{branch_safe}-plan-{YYYYMMDD}-{HHMMSS}.md`。用户名和分支键
 * 都可能含连字符，中间没有不可混淆的分隔符 —— 所以
 * `*-${branch_safe}-plan-*.md` 这种 glob 会把兄弟分支的计划一起捞进来：
 * 站在 `b` 上，`wujq-a-b-plan-….md` 同样匹配。`ls -t | head -1` 再把最新那份取走，
 * 于是**静默拿到别的分支的计划**。上游同一处实现有同样的缺陷且无守卫（8 处全 head -1）；
 * `skills/plan` 建档时有硬停守卫，但读端一处都没有。这个命令就是那道守卫的读端版本。
 *
 * 消歧办法：光看文件名分不出来，所以**问 git 要真实分支列表**。对每个候选文件，
 * 找出仓库里哪些分支的键能解释它的 `{user}-{key}-plan-` 前缀；只有当前分支能解释 →
 * 是我的；还有别的分支也能解释 → 归到 ambiguous，交调用方决定，绝不替它挑。
 *
 * 用法:
 *   bun parax-plan-locate.ts [--slug S] [--branch B] [--dir D] [--json]
 * 输出（默认，逐行）:
 *   PLAN: <path>        —— 确定属于本分支的，按新到旧
 *   AMBIGUOUS: <path>   —— 文件名同时能被别的分支解释，需要人来定
 *   NO_PLAN             —— 一份都没有
 * 退出码恒为 0：找不到计划是正常状态（独立模式），不是错误。
 */
import {readdirSync, existsSync} from "node:fs";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {sanitizeBranch, deriveSlug, projectDir} from "./parax-slug.ts";

export interface LocateResult {
    /** 确定属于本分支的计划，新到旧。 */
    mine: string[];
    /** 文件名同时能被别的分支解释的，新到旧。 */
    ambiguous: string[];
    /** 每个 ambiguous 文件分别与哪些分支键相撞（同序）。调用方拿它去问人。 */
    competingKeys: string[][];
    /** 参与消歧的分支键（用于诊断）。 */
    branchKeys: string[];
}

/** 仓库里所有分支的清洗后键。拿不到分支列表就返回空数组（消歧退化为不消歧）。 */
export function repoBranchKeys(cwd?: string): string[] {
    try {
        const out = execFileSync("git", ["for-each-ref", "refs/heads", "--format=%(refname:short)"], {
            encoding: "utf8",
            cwd,
            stdio: ["ignore", "pipe", "ignore"],
        });
        return [...new Set(out.split("\n").map((b) => b.trim()).filter(Boolean).map(sanitizeBranch))];
    } catch {
        return [];
    }
}

/**
 * 一个文件名能被哪些分支键解释。
 *
 * 文件名形如 `<prefix>-<key>-plan-<stamp>.md`。给定 key，只要文件名里存在
 * `-<key>-plan-` 这个片段（或以 `<key>-plan-` 开头，用户名为空的历史形态），
 * 这个 key 就能解释它。多个 key 都能解释 = 歧义。
 */
export function explainingKeys(fileName: string, keys: readonly string[]): string[] {
    return keys.filter((k) => fileName.includes(`-${k}-plan-`) || fileName.startsWith(`${k}-plan-`));
}

/** 计划文件按修改时间新到旧。用例文件（`-plan-case.md`）不算计划。 */
function planFilesNewestFirst(dir: string): string[] {
    if (!existsSync(dir)) {
        return [];
    }
    const {statSync} = require("node:fs") as typeof import("node:fs");
    return readdirSync(dir)
        .filter((f) => f.includes("-plan-") && f.endsWith(".md") && !f.endsWith("-plan-case.md"))
        .map((f) => ({f, t: statSync(join(dir, f)).mtimeMs}))
        .sort((a, b) => b.t - a.t)
        .map((x) => x.f);
}

export function locate(opts: {dir: string; branchKey: string; branchKeys: readonly string[]}): LocateResult {
    const mine: string[] = [];
    const ambiguous: string[] = [];
    const competingKeys: string[][] = [];
    // 当前分支的键必须在候选集里 —— 否则它自己的计划会被判成"没人能解释"。
    const keys = opts.branchKeys.includes(opts.branchKey)
        ? opts.branchKeys
        : [...opts.branchKeys, opts.branchKey];
    for (const f of planFilesNewestFirst(opts.dir)) {
        const explains = explainingKeys(f, keys);
        if (!explains.includes(opts.branchKey)) {
            continue; // 本分支解释不了 → 不是我的
        }
        if (explains.length > 1) {
            ambiguous.push(join(opts.dir, f));
            competingKeys.push(explains.filter((k) => k !== opts.branchKey));
        } else {
            mine.push(join(opts.dir, f));
        }
    }
    return {mine, ambiguous, competingKeys, branchKeys: [...keys]};
}

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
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
    if (rawBranch === "") {
        // detached HEAD：没有分支就没有本分支的计划。与 NO_PLAN 同一条出口，
        // 让调用方的"没有计划就跳过"那条路照常生效。
        process.stdout.write("NO_PLAN\n");
        process.exit(0);
    }
    const branchKey = sanitizeBranch(rawBranch);
    const dir = arg("dir") ?? projectDir(arg("slug") ?? deriveSlug()).replace(/^~/, process.env["HOME"] ?? "~");
    const res = locate({dir, branchKey, branchKeys: repoBranchKeys()});

    if (process.argv.includes("--json")) {
        process.stdout.write(`${JSON.stringify(res)}\n`);
        process.exit(0);
    }
    if (res.mine.length === 0 && res.ambiguous.length === 0) {
        process.stdout.write("NO_PLAN\n");
        process.exit(0);
    }
    for (const p of res.mine) {
        process.stdout.write(`PLAN: ${p}\n`);
    }
    for (const [i, p] of res.ambiguous.entries()) {
        // 带上竞争者,调用方才问得出有用的问题("这份是 b 的还是 a-b 的?")。
        process.stdout.write(`AMBIGUOUS: ${p} (also explainable by: ${(res.competingKeys[i] ?? []).join(", ")})\n`);
    }
}
