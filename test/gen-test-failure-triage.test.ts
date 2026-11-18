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
 * @returns 标准输出
 */
function runChangedFiles(cwd: string, base: string): string {
    const block = OUTPUT.match(/```bash\n([\s\S]*?)\n\s*```/)![1]!;
    const result = spawnSync("bash", ["-c", block], {cwd, env: {...process.env, BASE_BRANCH: base}, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
}

describe("genTestFailureTriage", () => {
    test("treats an unresolved base as unknown and attributes everything to the branch", () => {
        expect(OUTPUT).toContain("`BASE_UNRESOLVED` means the branch's file list is **unknown**, NOT empty.");
        expect(OUTPUT).toContain("classify every failure as in-branch (T2)");
    });

    test("stops on in-branch failures and defaults ambiguous ones to the branch", () => {
        expect(OUTPUT).toContain("**STOP.** These are your failures.");
        expect(OUTPUT).toContain("**When ambiguous, default to in-branch.**");
    });

    test("lists pre-existing failures before three scored options and recommends fixing now", () => {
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
            git(repo, ["mv", "base.ts", "changed.ts"]);
            git(repo, ["commit", "-qm", "change"]);
            const subdir = join(repo, "src");
            mkdirSync(subdir);
            writeFileSync(join(repo, "new.test.ts"), "export {};\n");
            expect(runChangedFiles(subdir, "release(qa)").trim().split("\n")).toEqual(["base.ts", "changed.ts", "new.test.ts"]);
            expect(runChangedFiles(repo, "missing-base").trim()).toBe("BASE_UNRESOLVED");
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });

    test("verifies the fix before any permitted separate commit", () => {
        const fix = OUTPUT.slice(OUTPUT.indexOf("If **\"Investigate and fix now\"**:"), OUTPUT.indexOf("If **\"Add as P0 TODO\"**:"));
        expect(fix).toContain("- Root cause first, then minimal fix.");
        const rerun = fix.indexOf("Re-run the tests and confirm they pass before continuing.");
        expect(rerun).toBeGreaterThan(-1);
        expect(fix.indexOf("commit only this fix separately")).toBeGreaterThan(rerun);
        expect(fix).toContain("If the caller and this run permit commits");
        expect(fix).toContain("leave the fix in the working tree");
    });

    test("records a TODO through the failure-mode policy", () => {
        expect(OUTPUT).toContain(genTodosPolicy("failure"));
    });

    test("notes a skipped failure", () => {
        expect(OUTPUT).toContain("Note in output: \"Pre-existing test failure skipped: <test-name>\"");
    });
});
