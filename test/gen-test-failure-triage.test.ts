/**
 * @fileoverview 验证测试失败的归属判断和三种处理
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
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
 * 取出 T1 的 bash 并代入基线分支后运行
 * @param cwd 临时仓库目录
 * @param base 代入 <base> 的分支名
 * @returns 标准输出
 */
function runChangedFiles(cwd: string, base: string): string {
    const block = OUTPUT.match(/```bash\n([\s\S]*?)\n\s*```/)![1]!;
    const result = spawnSync("bash", ["-c", block.replaceAll("<base>", base)], {cwd, encoding: "utf8"});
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
        expect(OUTPUT).toContain("Use AskUserQuestion (follow the AUQ format from the preamble), one question per\nfailure group:");
        const list = OUTPUT.indexOf("- List each failure with file:line and a brief error description.");
        const options = OUTPUT.indexOf("- Options:");
        expect(list).toBeGreaterThan(-1);
        expect(options).toBeGreaterThan(list);
        expect(OUTPUT).toContain("  A) Investigate and fix now (human ~2-4h / CC ~15min) — Completeness: 10/10\n"
            + "  B) Add as P0 TODO, fix after this branch lands — Completeness: 7/10\n"
            + "  C) Skip — I know about this, ship anyway — Completeness: 3/10");
        expect(OUTPUT).toContain("- Recommendation: A (fix now while the context is fresh).");
    });

    test("the branch file list includes committed changes and reports an unresolved base", () => {
        const repo = mkdtempSync(join(tmpdir(), "parax-triage-"));
        try {
            git(repo, ["init", "-q", "-b", "main"]);
            git(repo, ["config", "user.name", "fixture"]);
            git(repo, ["config", "user.email", "fixture@example.test"]);
            writeFileSync(join(repo, "base.ts"), "export const base = 1;\n");
            git(repo, ["add", "base.ts"]);
            git(repo, ["commit", "-qm", "base"]);
            git(repo, ["switch", "-q", "-c", "feature"]);
            writeFileSync(join(repo, "changed.ts"), "export const changed = 1;\n");
            git(repo, ["add", "changed.ts"]);
            git(repo, ["commit", "-qm", "change"]);
            expect(runChangedFiles(repo, "main").trim().split("\n")).toEqual(["changed.ts"]);
            expect(runChangedFiles(repo, "missing-base").trim()).toBe("BASE_UNRESOLVED");
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });

    test("fixes the root cause minimally, commits it separately, and continues only after a green rerun", () => {
        const fix = OUTPUT.slice(OUTPUT.indexOf("If **\"Investigate and fix now\"**:"), OUTPUT.indexOf("If **\"Add as P0 TODO\"**:"));
        expect(fix).toContain("- Root cause first, then minimal fix.");
        expect(fix).toContain("- Commit the fix separately from the branch's changes:\n  `git commit -m \"fix: pre-existing test failure in <test-file>\"`");
        expect(fix).toContain("- Re-run the tests to confirm green, then continue with the workflow.");
    });

    test("records a TODO through the failure-mode policy", () => {
        expect(OUTPUT).toContain(genTodosPolicy("failure"));
    });

    test("notes a skipped failure", () => {
        expect(OUTPUT).toContain("Note in output: \"Pre-existing test failure skipped: <test-name>\"");
    });
});
