#!/usr/bin/env bun
/**
 * @fileoverview 检查测试是否污染真实仓库的配置和分支
 */

import {spawnSync} from "node:child_process";

// 测试夹具可能写入本地 Git 配置的值
const JUNK_CONFIG_VALUES = ["parax e2e", "e2e@parax.test", "t@t", "t"];

// 测试夹具创建提交时使用的作者名
const JUNK_AUTHORS = ["t", "parax test", "parax e2e"];

/**
 * 执行只读 Git 命令并返回标准输出
 * @param args Git 参数
 * @returns 去除首尾空白的标准输出
 */
function git(args: string[]): string {
    const result = spawnSync("git", args, {encoding: "utf8", timeout: 10_000});
    return (result.stdout ?? "").trim();
}

const problems: string[] = [];
const fixes: string[] = [];

// 检查本地 Git 配置中的测试残留
for (const key of ["user.name", "user.email", "diff.external"]) {
    const value = git(["config", "--local", "--get", key]);
    if (!value) {
        continue;
    }
    const isTestJunk = JUNK_CONFIG_VALUES.includes(value) || value.startsWith("/nonexistent");
    if (isTestJunk) {
        problems.push(`Test fixture wrote ${key}=${value} to .git/config`);
        fixes.push(`git config --local --unset ${key}`);
    }
}

// 检查测试身份创建的本地分支
const branches = git(["for-each-ref", "--format=%(refname:short)|%(authorname)", "refs/heads"])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
        const [name, author] = line.split("|");
        return {name: name!, author: author ?? ""};
    })
    .filter((branch) => JUNK_AUTHORS.includes(branch.author));

if (branches.length > 0) {
    problems.push(
        `${branches.length} branch(es) were created by test fixtures: ${branches.map((branch) => branch.name).join(", ")}`,
    );
    fixes.push(`git branch -D ${branches.map((branch) => branch.name).join(" ")}`);
}

if (problems.length === 0) {
    console.log("Repository clean: tests did not write to the real checkout.");
    process.exit(0);
}

console.error("\nTests polluted the real checkout:\n");
for (const problem of problems) {
    console.error(`  - ${problem}`);
}
console.error("\nCleanup commands:\n");
for (const fix of fixes) {
    console.error(`  ${fix}`);
}
console.error("");
process.exit(1);
