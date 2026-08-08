#!/usr/bin/env bun
/**
 * @fileoverview 跑完测试后检查：测试有没有把东西写进你的真仓库。
 *
 * 为什么需要这个：测试里造临时仓库的写法普遍是
 *   `let repo = ""` → `beforeEach` 里 `repo = mkdtempSync(...)` → `spawnSync(git, {cwd: repo})`
 * 一旦 beforeEach 自己抛了（实测触发过：/tmp 被并行任务清掉，mkdtemp 或 clone 失败），
 * repo 就停在空串，而 `cwd: ""` 会被当成"没给"，git 于是落到进程当前目录 ——
 * 也就是本仓库。2026-08-08 实测后果：
 *   - 多出 19 个作者为 t / parax e2e 的分支（worktree 与主检出共享 refs/heads）
 *   - .git/config 被写入 user.name=parax e2e、user.email=e2e@parax.test
 *     （下一次提交的作者会变成它）
 *   - .git/config 被写入 diff.external=/nonexistent/differ
 *     （git diff / git show / git log -p 全部报错，git commit 也挂）
 *
 * 全仓有 94 个"拿变量当 cwd"的调用点，逐个加判断不现实；改成跑完统一查一次，
 * 不管是哪一个漏的都抓得到。
 *
 * 只报告 + 给出清理命令，不自动清 —— 自动清会把问题盖住，下次照漏。
 */
import {spawnSync} from "node:child_process";

/** 配置值里出现这些就是测试写的。 */
const JUNK_CONFIG_VALUES = ["parax e2e", "e2e@parax.test", "t@t", "t"];
/**
 * 分支作者名叫这些就是测试建的。取值来自实测 `git for-each-ref %(authorname)`：
 * 各测试用 GIT_AUTHOR_NAME=t 或 fixture 里的 "parax test" / "parax e2e"。
 * 必须逐字相等 —— 早先写成 startsWith 时，作者为空串会命中全部真分支。
 */
const JUNK_AUTHORS = ["t", "parax test", "parax e2e"];

function git(args: string[]): string {
    const r = spawnSync("git", args, {encoding: "utf8", timeout: 10_000});
    return (r.stdout ?? "").trim();
}

const problems: string[] = [];
const fixes: string[] = [];

// 1) 本地 git 配置里的测试残留
for (const key of ["user.name", "user.email", "diff.external"]) {
    const value = git(["config", "--local", "--get", key]);
    if (!value) { continue; }
    const isTestJunk = JUNK_CONFIG_VALUES.includes(value) || value.startsWith("/nonexistent");
    if (isTestJunk) {
        problems.push(`.git/config 里 ${key}=${value} 是测试写进去的`);
        fixes.push(`git config --local --unset ${key}`);
    }
}

// 2) 测试身份创建的分支
const branches = git(["for-each-ref", "--format=%(refname:short)|%(authorname)", "refs/heads"])
    .split("\n")
    .filter(Boolean)
    .map((line) => { const [name, author] = line.split("|"); return {name: name!, author: author ?? ""}; })
    .filter((b) => JUNK_AUTHORS.includes(b.author));

if (branches.length > 0) {
    problems.push(`${branches.length} 个分支是测试建的：${branches.map((b) => b.name).join(", ")}`);
    fixes.push(`git branch -D ${branches.map((b) => b.name).join(" ")}`);
}

if (problems.length === 0) {
    console.log("仓库干净：测试没往真仓库里写东西。");
    process.exit(0);
}

console.error("\n测试污染了你的真仓库：\n");
for (const p of problems) { console.error(`  - ${p}`); }
console.error("\n清理命令：\n");
for (const f of fixes) { console.error(`  ${f}`); }
console.error("");
process.exit(1);
