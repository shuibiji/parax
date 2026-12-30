/**
 * @fileoverview 验证选测命令的预览、执行参数和 Git 诊断
 */

import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test} from "bun:test";
import {execFileSync, spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {E2E_TOUCHFILES} from "./helpers/touchfiles.ts";

// 付费评测选择命令
const CLI = join(import.meta.dir, "..", "scripts", "test-select.ts");

let sandbox: string;
let repo: string;
let calls: string;

let runnerDir: string;

beforeAll(() => {
    runnerDir = mkdtempSync(join(tmpdir(), "parax-select-bin-"));
    if (process.platform === "win32") {
        const entry = join(runnerDir, "stub.ts");
        writeFileSync(entry, `import {appendFileSync} from "node:fs";
const {TEST_SELECT_CALLS, PARAX_EVALS, PARAX_EVALS_TIER, PARAX_EVALS_ALL} = process.env;
appendFileSync(TEST_SELECT_CALLS, [PARAX_EVALS, PARAX_EVALS_TIER, PARAX_EVALS_ALL, ...process.argv.slice(2), ""].join("\\n"));
process.exit(7);
`);
        execFileSync(process.execPath, ["build", "--compile", entry, "--outfile", join(runnerDir, "bun.exe")]);
        return;
    }
    writeFileSync(join(runnerDir, "bun"), `#!/bin/sh
printf '%s\\n' "$PARAX_EVALS" "$PARAX_EVALS_TIER" "$PARAX_EVALS_ALL" "$@" >> "$TEST_SELECT_CALLS"
exit 7
`, {mode: 0o755});
});

afterAll(() => {
    rmSync(runnerDir, {recursive: true, force: true});
});

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-select-cli-"));
    repo = join(sandbox, "repo");
    calls = join(sandbox, "calls");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 用当前 Bun 启动选择器，子命令由替身记录
 * @param args 命令行参数
 */
function run(...args: string[]) {
    const env = {...process.env};
    delete env.PARAX_STATE_ROOT;
    return spawnSync(process.execPath, [CLI, ...args], {
        cwd: sandbox, encoding: "utf8", timeout: 60_000,
        env: {
            ...env, HOME: sandbox, TMPDIR: sandbox,
            CLAUDE_CONFIG_DIR: join(sandbox, "claude"), CODEX_HOME: join(sandbox, "codex"),
            PATH: [runnerDir, process.env.PATH].join(delimiter), TEST_SELECT_CALLS: calls,
            GIT_DIR: join(repo, ".git"), GIT_WORK_TREE: repo, LC_ALL: "C",
            PARAX_EVALS_ALL: "1", PARAX_EVALS: "", PARAX_EVALS_CODEX: "",
        },
    });
}

/**
 * 在临时仓库中准备基线和改动
 * @param args Git 参数
 */
function git(...args: string[]): void {
    execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args], {cwd: repo});
}

describe("test selection cost gates", () => {
    test("rejects an unknown option with exit code two", () => {
        const result = run("--nope");
        expect(result.status, "Unknown option did not return exit code two").toBe(2);
        expect(result.stderr, "Error did not identify the unknown option").toContain("--nope");
    });

    test("rejects an invalid tier and lists valid tiers", () => {
        const result = run("--tier", "expensive");
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("gate");
        expect(result.stderr).toContain("periodic");
    });

    test("previews all registered files in order without running them", () => {
        const result = run("--all");
        const files = Object.keys(E2E_TOUCHFILES);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(`Selected ${files.length}/${files.length} `);
        expect(result.stdout.split("\n").filter((line) => line.startsWith("  -> ")))
            .toEqual(files.map((file) => `  -> ${file}`));
        expect(result.stdout).toContain("(Preview only. Add --run to execute paid tests.)");
        expect(existsSync(calls)).toBe(false);
    });

    test("distinguishes mixed suites from tier skips and the separate Codex switch", () => {
        const preview = run("--all", "--tier", "periodic");
        expect(preview.status, preview.stderr).toBe(0);
        expect(preview.stdout).toContain("  enabled: test/skill-e2e-main-workflows.test.ts");
        expect(preview.stdout).toContain("  skipped (tier): test/skill-e2e-case-review.test.ts");
        expect(preview.stdout).toContain("  skipped (PARAX_EVALS_CODEX): test/skill-e2e-codex-real.test.ts");
        expect(preview.stdout).toContain("  enabled: test/skill-e2e-design-shotgun.test.ts");
        expect(existsSync(calls)).toBe(false);
    });

    test("rejects malformed arguments before selection or execution", () => {
        for (const args of [
            ["--base", "--all", "--run"], ["--base"], ["--base", "--run"],
            ["--tier"], ["--tier", "--run"], ["--all", "--run", "extra"],
            ["--tier", "gate", "--tier", "bogus", "--all", "--run"],
        ]) {
            const result = run(...args);
            expect(existsSync(calls), args.join(" ")).toBe(false);
            expect(result.status, args.join(" ")).toBe(2);
            expect(result.stdout).toBe("");
        }
    });

    test.each([
        [[], "gate"],
        [["--tier", "gate"], "gate"],
        [["--tier", "gate", "--tier", "periodic"], "periodic"],
    ] as const)("runs all files once for %j with tier %s and returns the child status", (args, tier) => {
        const result = run("--all", ...args, "--run");
        expect(result.status, result.stderr).toBe(7);
        expect(readFileSync(calls, "utf8")).toBe(`1\n${tier}\n\ntest\n${Object.keys(E2E_TOUCHFILES).join("\n")}\n`);
    });

    test("help exits zero and lists every option", () => {
        const result = run("--help");
        expect(result.status).toBe(0);
        for (const flag of ["--run", "--all", "--tier", "--base"]) {
            expect(result.stdout, `Help did not list ${flag}`).toContain(flag);
        }
    });
});

describe("test selection from a Git diff", () => {
    beforeEach(() => {
        mkdirSync(repo);
        git("init", "-q", "-b", "main");
        git("commit", "-qm", "base", "--allow-empty");
    });

    test.each([{prefix: []}, {prefix: ["--base", "HEAD"]}])("reports Git's error for a missing final base after $prefix", ({prefix}) => {
        const bad = "refs/heads/missing";
        const result = run(...prefix, "--base", bad, "--run");
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`fatal: ambiguous argument '${bad}...HEAD'`);
        expect(result.stdout).toBe("");
        expect(existsSync(calls)).toBe(false);
    });

    test("an empty diff with --run never starts the runner", () => {
        const result = run("--run");
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("No tests selected.");
        expect(existsSync(calls)).toBe(false);
    });

    test("previews the final base diff and runs just the selected suites at the periodic tier", () => {
        const path = "scripts/resolvers/gen-plan-direction.ts";
        const suites = ["test/skill-e2e-carve-ab.test.ts", "test/skill-e2e-plan-review-interruption-recovery.test.ts"];
        mkdirSync(join(repo, "scripts/resolvers"), {recursive: true});
        writeFileSync(join(repo, path), "change");
        git("add", path);
        git("commit", "-qm", "change");
        const preview = run("--base", "HEAD", "--base", "HEAD~1");
        expect(preview.status, preview.stderr).toBe(0);
        expect(preview.stdout.split("\n").filter((line) => line.startsWith("  -> "))).toEqual(suites.map(suite => `  -> ${suite}`));
        expect(existsSync(calls)).toBe(false);

        expect(preview.stdout).toContain("Enabled 0, skipped 2 (tier: gate)");
        const result = run("--base", "HEAD~1", "--tier", "periodic", "--run");
        for (const suite of suites) {
            expect(preview.stdout).toContain(`  skipped (tier): ${suite}`);
            expect(result.stdout).toContain(`  enabled: ${suite}`);
        }
        expect(result.stdout).toContain("Enabled 2, skipped 0 (tier: periodic)");
        expect(result.status, result.stderr).toBe(7);
        expect(readFileSync(calls, "utf8")).toBe(`1\nperiodic\n\ntest\n${suites.join("\n")}\n`);
    });
});
