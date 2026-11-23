/**
 * @fileoverview 验证测试失败的归属判断和三种处理
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genTestFailureTriage} from "../scripts/resolvers/gen-test-failure-triage.ts";
import {genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

const OUTPUT = genTestFailureTriage();

/**
 * 在临时仓库里运行 git 并要求成功
 * @param cwd 临时仓库目录
 * @param args git 参数
 * @returns 标准输出
 */
function git(cwd: string, args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
}

/**
 * 使用指定的基线分支运行 T1 生成的 Bash
 * @param cwd 临时仓库目录
 * @param base 已探测到的基线分支名
 * @param setup 在运行生成命令前设置测试条件的 Bash 片段
 * @returns 执行结果及 Git 诊断
 */
function runChangedFiles(cwd: string, base: string, setup = "") {
    const block = OUTPUT.match(/```bash\n([\s\S]*?)\n\s*```/)![1]!;
    const result = spawnSync("bash", ["-c", `${setup}\n${block}`], {cwd, env: {...process.env, BASE_BRANCH: base}, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return result;
}

describe("genTestFailureTriage", () => {
    test("uses a shared path list only for unresolved failures and sends unknowns to T2", () => {
        expect(OUTPUT).toContain("for T2 without reading more paths for them");
        expect(OUTPUT).toContain("If any failures remain, use one complete path list for the batch");
        expect(OUTPUT).toContain("If the reported base is empty, the tracked comparison is unavailable; use the unknown-list rule instead of running the diff. Look up the base only if it is needed and has not been checked.");
        expect(OUTPUT).toContain("If a required read already failed for this target, keep its diagnostic and use the unknown-list rule below without retrying it.");
        expect(OUTPUT).toContain("`BASE_UNRESOLVED` means the branch's file list is **unknown**, NOT empty.");
        expect(OUTPUT).toContain("For the remaining failures, stop at T2 and say which changed-path information is missing.");
    });

    test("stops for both in-branch and unresolved failures without assigning unknown ownership", () => {
        expect(OUTPUT).toContain("**STOP.** Show these failures and do not proceed.");
        expect(OUTPUT).toContain("For each failure that meets a T1 in-branch criterion, cite the specific change that matched it.");
        expect(OUTPUT).toContain("If the cause is already known, point to what needs fixing.");
        expect(OUTPUT).toContain("If ownership is still unknown, say why.");
        expect(OUTPUT).toContain("If ownership is ambiguous, report it as unknown and stop at T2.");
    });

    test("lists pre-existing failures before three scored options and recommends fixing now", () => {
        expect(OUTPUT).toContain("Group failures only when the available evidence points to the same pre-existing problem.");
        expect(OUTPUT).toContain("Reuse an explicit decision already made for the same failure group in this run.");
        expect(OUTPUT).toContain("one question per undecided failure group");
        const list = OUTPUT.indexOf("List each failure with file:line and a brief error description.");
        const options = OUTPUT.indexOf("- Options:");
        expect(list).toBeGreaterThan(-1);
        expect(OUTPUT.indexOf("Reuse an explicit decision")).toBeGreaterThan(list);
        expect(options).toBeGreaterThan(list);
        const choices = OUTPUT.slice(options, OUTPUT.indexOf("- Recommendation:", options)).match(/^[ \t]*[A-Z]\).*$/gm);
        expect(choices).toEqual([
            expect.stringMatching(/^\s*A\).*Investigate and fix now.*Completeness:\s*10\/10\b/),
            expect.stringMatching(/^\s*B\).*P0 TODO.*after this branch lands.*Completeness:\s*7\/10\b/),
            expect.stringMatching(/^\s*C\).*Skip this group.*continue.*Completeness:\s*3\/10\b/),
        ]);
        expect(OUTPUT).toContain("- Recommendation: A");
    });

    test("lists both renamed paths and untracked files from a subdirectory and reports an unknown base", () => {
        const repo = mkdtempSync(join(tmpdir(), "parax-triage-"));
        try {
            git(repo, ["init", "-q", "-b", "release(qa)"]);
            git(repo, ["config", "user.name", "fixture"]);
            git(repo, ["config", "user.email", "fixture@example.test"]);
            writeFileSync(join(repo, "base.ts"), "export const base = 1;\n");
            writeFileSync(join(repo, "tracked.ts"), "export const value = 1;\n");
            writeFileSync(join(repo, ".gitignore"), "/ignored-output.txt\n");
            git(repo, ["add", "base.ts", "tracked.ts", ".gitignore"]);
            git(repo, ["commit", "-qm", "base"]);
            git(repo, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", repo, "dep"]);
            git(repo, ["commit", "-qm", "track dependency"]);
            git(repo, ["config", "diff.ignoreSubmodules", "all"]);
            git(repo, ["switch", "-q", "-c", "feature"]);
            expect(runChangedFiles(repo, "release(qa)").stdout.trim()).toBe("");
            git(join(repo, "dep"), ["-c", "user.name=fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", "update"]);
            git(repo, ["mv", "base.ts", "指南.ts"]);
            git(repo, ["commit", "-qm", "change"]);
            git(repo, ["tag", "release(qa)"]);
            const subdir = join(repo, "src");
            mkdirSync(subdir);
            writeFileSync(join(repo, "库存.test.ts"), "export {};\n");
            writeFileSync(join(repo, "tracked.ts"), "export const value = 2;\n");
            writeFileSync(join(repo, "ignored-output.txt"), "ignored\n");
            expect(runChangedFiles(subdir, "release(qa)").stdout.trim().split("\n")).toEqual(["base.ts", "dep", "tracked.ts", "指南.ts", "库存.test.ts"]);
            // 让未跟踪路径查询触发真实的 Git 错误，跟踪路径查询照常执行
            const partial = runChangedFiles(repo, "release(qa)", `git() {
    if [[ " $* " == *" ls-files "* ]]; then
        command git -C missing-worktree "$@"
    else
        command git "$@"
    fi
}`);
            expect(partial.stdout.trim()).toBe("BASE_UNRESOLVED");
            expect(partial.stderr).toContain("missing-worktree");
            const missing = runChangedFiles(repo, "missing-base");
            expect(missing.stdout.trim()).toBe("BASE_UNRESOLVED");
            expect(missing.stderr).toContain("refs/heads/missing-base");
            expect(missing.stderr).not.toContain("refs/remotes/origin/missing-base");
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });

    test("verifies the repaired group before any permitted separate commit", () => {
        const fix = OUTPUT.slice(OUTPUT.indexOf("If **\"Investigate and fix now\"**:"), OUTPUT.indexOf("If **\"Add as P0 TODO\"**:"));
        expect(fix).toContain("- Root cause first, then minimal fix.");
        const rerun = fix.indexOf("Re-run the relevant tests and confirm that this group's tests pass before continuing.");
        expect(rerun).toBeGreaterThan(-1);
        expect(fix).toContain("Report the actual results for other groups and follow the decision for each.");
        expect(fix.indexOf("commit only this fix separately")).toBeGreaterThan(rerun);
        expect(fix).toContain("If the caller and this run permit commits");
        expect(fix).toContain("leave the fix in the working tree");
    });

    test("reuses an open P0 receipt for the same group before applying the failure policy", () => {
        const add = OUTPUT.slice(OUTPUT.indexOf('If **"Add as P0 TODO"**:'), OUTPUT.indexOf('If **"Skip"**:'));
        const reuse = add.indexOf("If a receipt from this run still confirms an open P0 TODO for this group, report the failure as deferred without preparing new input or running `add` again.");
        expect(reuse).toBeGreaterThan(-1);
        const fallback = add.indexOf("Otherwise, follow the policy below for a first attempt or for the outcome of the previous write.");
        expect(fallback).toBeGreaterThan(reuse);
        expect(add.indexOf(genTodosPolicy("failure"))).toBeGreaterThan(fallback);
    });

    test("continues the workflow and notes a skipped failure", () => {
        const skip = OUTPUT.slice(OUTPUT.indexOf('If **"Skip"**:'));
        expect(skip).toContain("Continue with the workflow.");
        expect(skip).toContain("Note in output: \"Pre-existing test failure skipped: <test-name>\"");
    });
});
