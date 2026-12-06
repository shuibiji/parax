#!/usr/bin/env bun
/**
 * @fileoverview 检查本地 Git 配置和分支顶端提交中的测试夹具痕迹
 */

import {spawnSync} from "node:child_process";

/**
 * 判断姓名是否符合测试夹具的命名规则
 * @param value Git 用户名或提交作者名
 */
function isTestUserName(value: string): boolean {
    const name = value.toLowerCase();
    return ["t", "fixture", "test", "test user", "plan user", "qa test", "careful test", "generator test"].includes(name)
        || name.startsWith("parax ") || name.endsWith(" fixture");
}

/**
 * 判断邮箱是否符合测试夹具的命名规则
 * @param value Git 用户或提交作者的邮箱地址
 */
function isTestEmail(value: string): boolean {
    const email = value.toLowerCase();
    return email === "t@t" || email === "decision-fixture@example.com"
        || (email.includes("@") && (email.endsWith(".test") || email.endsWith(".invalid")));
}

/**
 * 执行只读 Git 命令并返回标准输出
 * @param args Git 参数
 * @returns 去除首尾空白的标准输出
 */
function git(args: string[]): string {
    const result = spawnSync("git", args, {encoding: "utf8", timeout: 10_000});
    // 查询缺失的配置键时 Git 返回 1
    const missingKey = args[0] === "config" && result.status === 1;
    if (result.error || (result.status !== 0 && !missingKey)) {
        process.stderr.write(result.error ? `${result.error.message}\n` : result.stderr);
        process.exit(1);
    }
    return result.stdout.trim();
}

const problems: string[] = [];
const fixes: string[] = [];

// 检查本地 Git 配置中的测试残留
for (const [key, matches] of [
    ["user.name", isTestUserName],
    ["user.email", isTestEmail],
    ["diff.external", (value: string) => /(?:^|[/\\])uninstalled-diff-viewer$/.test(value)],
] as const) {
    const value = git(["config", "--local", "--get", key]);
    if (matches(value)) {
        problems.push(`Local Git setting: ${key}=${value}`);
        fixes.push(`git config --local --unset ${key}`);
    }
}

// 检查各本地分支顶端提交的作者身份
const branches = git(["for-each-ref", "--format=%(refname:short)%09%(authorname)%09%(authoremail)", "refs/heads"]);
for (const line of branches.split("\n").filter(Boolean)) {
    const [branch, author, email] = line.split("\t");
    if (isTestUserName(author!) || isTestEmail(email!.slice(1, -1))) {
        problems.push(`Inspect the tip commit on ${branch} (author: ${author} ${email}).`);
    }
}

if (problems.length === 0) {
    console.log("No known test fixture traces found in local Git settings or branch tips.");
    process.exit(0);
}

console.error("\nKnown test fixture traces found:\n");
for (const problem of problems) {
    console.error(`  - ${problem}`);
}
if (fixes.length > 0) {
    console.error("\nCleanup commands:\n");
    for (const fix of fixes) {
        console.error(`  ${fix}`);
    }
}
console.error("");
process.exit(1);
