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
 * @returns 执行结果及 Git 诊断
 */
function runChangedFiles(cwd: string, base: string) {
    const block = OUTPUT.match(/```bash\n([\s\S]*?)\n\s*```/)![1]!;
    const result = spawnSync("bash", ["-c", block], {cwd, env: {...process.env, BASE_BRANCH: base}, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return result;
}

describe("genTestFailureTriage", () => {
    test("uses one current file list per batch and handles an unknown list through T2", () => {
        expect(OUTPUT).toContain("Collect the changed paths once for this batch.");
        expect(OUTPUT).toContain("If a required read already failed for this target, keep its diagnostic and use the unknown-list rule below without retrying it.");
        expect(OUTPUT).toContain("`BASE_UNRESOLVED` means the branch's file list is **unknown**, NOT empty.");
        expect(OUTPUT).toContain("classify every failure as in-branch (T2)");
    });

    test("stops on in-branch failures and defaults ambiguous ones to the branch", () => {
        expect(OUTPUT).toContain("**STOP.** Show these failures and do not proceed.");
        expect(OUTPUT).toContain("If ownership is still unknown, say why.");
        expect(OUTPUT).toContain("**When ambiguous, default to in-branch.**");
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
        expect(OUTPUT).toContain("  A) Investigate and fix now (human ~2-4h / AI ~15min) — Completeness: 10/10\n"
            + "  B) Add as P0 TODO, fix after this branch lands — Completeness: 7/10\n"
            + "  C) Skip this group and continue the current workflow — Completeness: 3/10");
        expect(OUTPUT).toContain("- Recommendation: A (fix now while the context is fresh).");
    });

    test("lists both renamed paths and untracked files from a subdirectory and reports an unknown base", () => {
        const repo = mkdtempSync(join(tmpdir(), "parax-triage-"));
        try {
            git(repo, ["init", "-q", "-b", "release(qa)"]);
            git(repo, ["config", "user.name", "fixture"]);
            git(repo, ["config", "user.email", "fixture@example.test"]);
            writeFileSync(join(repo, "base.ts"), "export const base = 1;\n");
            git(repo, ["add", "base.ts"]);
            git(repo, ["commit", "-qm", "base"]);
            git(repo, ["switch", "-q", "-c", "feature"]);
            expect(runChangedFiles(repo, "release(qa)").stdout.trim()).toBe("");
            git(repo, ["mv", "base.ts", "指南.ts"]);
            git(repo, ["commit", "-qm", "change"]);
            const subdir = join(repo, "src");
            mkdirSync(subdir);
            writeFileSync(join(repo, "库存.test.ts"), "export {};\n");
            expect(runChangedFiles(subdir, "release(qa)").stdout.trim().split("\n")).toEqual(["base.ts", "指南.ts", "库存.test.ts"]);
            const missing = runChangedFiles(repo, "missing-base");
            expect(missing.stdout.trim()).toBe("BASE_UNRESOLVED");
            expect(missing.stderr).toContain("missing-base");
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
        expect(add.indexOf(genTodosPolicy("failure"))).toBeGreaterThan(reuse);
    });

    test("notes a skipped failure", () => {
        expect(OUTPUT).toContain("Note in output: \"Pre-existing test failure skipped: <test-name>\"");
    });
});
