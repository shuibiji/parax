/**
 * @fileoverview 验证差异范围 CLI 对真实 Git 路径和失败基线的分类
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";

// 生产脚本、临时目录和固定输出键
const SCRIPT = join(import.meta.dir, "..", "bin", "parax-diff-scope.ts");
const dirs: string[] = [];
const KEYS = ["FRONTEND", "BACKEND", "TESTS", "DOCS", "CONFIG", "MIGRATIONS", "API", "AUTH"];

interface ScopeResult {
    exitCode: number;
    scope: Record<string, string>;
    stderr: string;
}

/**
 * 在指定仓库执行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 */
function git(cwd: string, ...args: string[]): void {
    const result = spawnSync("git", args, {cwd, stdio: "pipe", timeout: 5000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
}

/**
 * 创建并登记临时目录
 * @param prefix 目录名前缀
 * @returns 临时目录
 */
function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

/**
 * 创建带指定变更文件的临时仓库
 * @param files 变更文件路径
 * @returns 临时仓库目录
 */
function createRepo(files: string[]): string {
    const dir = tempDir("parax-diff-scope-");
    git(dir, "init", "-b", "main");
    git(dir, "config", "user.email", "test@parax.invalid");
    git(dir, "config", "user.name", "parax test");
    writeFileSync(join(dir, "baseline"), "base\n");
    writeFileSync(join(dir, "README.md"), "base\n");
    writeFileSync(join(dir, "settings.json"), "{}\n");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "base");
    git(dir, "checkout", "-b", "feature/test");
    for (const file of files) {
        const path = join(dir, file);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, "fixture\n");
    }
    if (files.length > 0) {
        git(dir, "add", ".");
        git(dir, "commit", "-m", "feature");
    }
    return dir;
}

/**
 * 运行差异范围分类 CLI
 * @param cwd 仓库目录
 * @param base 基线分支
 * @returns 分类结果
 */
function run(cwd: string, base = "main"): ScopeResult {
    const result = Bun.spawnSync([process.execPath, SCRIPT, base], {
        cwd,
        env: {HOME: tempDir("parax-diff-home-"), PATH: process.env.PATH ?? "/usr/bin:/bin"},
        stdout: "pipe",
        stderr: "pipe",
    });
    const scope: Record<string, string> = {};
    for (const line of result.stdout.toString().trim().split("\n")) {
        const [key, value] = line.split("=");
        if (key && value) {
            scope[key] = value;
        }
    }
    return {exitCode: result.exitCode, scope, stderr: result.stderr.toString()};
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("parax-diff-scope", () => {
    test("classifies multiple paths and always prints eight variables", () => {
        const result = run(createRepo([
            "src/components/Card.tsx",
            "server.mts",
            "test/app.test.ts",
            "docs/guide.md",
            ".github/workflows/ci.yml",
            "db/migrate/001_users.sql",
            "src/routes/users.ts",
            "src/auth/session.ts",
        ]));
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(Object.keys(result.scope)).toEqual(KEYS.map((key) => `SCOPE_${key}`));
        for (const key of KEYS) {
            expect(result.scope[`SCOPE_${key}`]).toBe("true");
        }
    });

    test("classifies every explicit ESM and CJS extension as backend", () => {
        for (const file of ["server.mjs", "worker.cjs", "config.mts", "legacy.cts"]) {
            expect(run(createRepo([file])).scope.SCOPE_BACKEND).toBe("true");
        }
    });

    test("classifies migration roots, Alembic, and Prisma as migrations", () => {
        for (const file of [
            "migrations/001.sql",
            "alembic/versions/001.py",
            "prisma/migrations/001/migration.sql",
        ]) {
            expect(run(createRepo([file])).scope.SCOPE_MIGRATIONS).toBe("true");
        }
    });

    test("classifies dependency manifests as config changes", () => {
        for (const file of ["Gemfile", "requirements.txt", "go.mod"]) {
            expect(run(createRepo([file])).scope.SCOPE_CONFIG, `${file} was not classified as config`).toBe("true");
        }
    });

    test("classifies test and spec suffixes with any extension as tests", () => {
        for (const file of ["src/cache.test.mjs", "src/Card.spec.vue", "src/cache_test.kt"]) {
            expect(run(createRepo([file])).scope.SCOPE_TESTS, `${file} was not classified as tests`).toBe("true");
        }
    });

    test("keeps frontend files out of the backend scope", () => {
        const helper = run(createRepo(["src/components/helper.js"])).scope;
        expect(helper.SCOPE_FRONTEND).toBe("true");
        expect(helper.SCOPE_BACKEND).toBe("false");
        const button = run(createRepo(["src/Button.test.jsx"])).scope;
        expect(button.SCOPE_FRONTEND).toBe("true");
        expect(button.SCOPE_TESTS).toBe("true");
        expect(button.SCOPE_BACKEND).toBe("false");
        expect(run(createRepo(["src/util.test.ts"])).scope.SCOPE_BACKEND).toBe("true");
    });

    test("classifies data migration directories as migrations and backend", () => {
        for (const file of ["db/data/20260804123456_backfill_x.rb", "data_migrations/backfill.rb"]) {
            const scope = run(createRepo([file])).scope;
            expect(scope.SCOPE_MIGRATIONS, `${file} was not classified as a migration`).toBe("true");
            expect(scope.SCOPE_BACKEND, `${file} was not classified as backend`).toBe("true");
        }
    });

    test("does not classify docs and config as migration, API, or auth", () => {
        const scope = run(createRepo(["docs/readme.md", "config/app.yml"])).scope;
        expect(scope.SCOPE_DOCS).toBe("true");
        expect(scope.SCOPE_CONFIG).toBe("true");
        expect(scope.SCOPE_MIGRATIONS).toBe("false");
        expect(scope.SCOPE_API).toBe("false");
        expect(scope.SCOPE_AUTH).toBe("false");
    });

    test("classifies dependency lock files as config changes", () => {
        for (const lock of ["bun.lock", "package-lock.json", "pnpm-lock.yaml", "Cargo.lock", "go.sum"]) {
            expect(run(createRepo([lock])).scope.SCOPE_CONFIG, `${lock} was not classified as config`)
                .toBe("true");
        }
    });

    test("includes staged, unstaged, and untracked files", () => {
        const dir = createRepo([]);
        writeFileSync(join(dir, "settings.json"), '{"changed":true}\n');
        git(dir, "add", "settings.json");
        writeFileSync(join(dir, "README.md"), "changed\n");
        mkdirSync(join(dir, "src", "auth"), {recursive: true});
        writeFileSync(join(dir, "src", "auth", "session.ts"), "export const token = true;\n");
        const scope = run(dir).scope;
        expect(scope.SCOPE_CONFIG).toBe("true");
        expect(scope.SCOPE_DOCS).toBe("true");
        expect(scope.SCOPE_AUTH).toBe("true");
    });

    test("includes both old and new scopes when Git detects a rename", () => {
        const dir = createRepo(["db/migrate/015.rb"]);
        git(dir, "config", "diff.renames", "true");
        git(dir, "mv", "db/migrate/015.rb", "archive.txt");
        const result = run(dir, "feature/test");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.scope.SCOPE_MIGRATIONS).toBe("true");
        expect(result.scope.SCOPE_DOCS).toBe("true");
    });

    test("classifies against a remote-only base branch", () => {
        const dir = createRepo(["src/auth/session.ts"]);
        const remote = tempDir("parax-diff-origin-");
        git(remote, "init", "--bare");
        git(dir, "remote", "add", "origin", remote);
        git(dir, "push", "origin", "main");
        git(dir, "branch", "-D", "main");
        const scope = run(dir).scope;
        expect(scope.SCOPE_BACKEND).toBe("true");
        expect(scope.SCOPE_AUTH).toBe("true");
    });

    test("prints all false for an empty diff and exits successfully", () => {
        const result = run(createRepo([]));
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.scope).toEqual(
            Object.fromEntries(KEYS.map((key) => [`SCOPE_${key}`, "false"])),
        );
    });

    test.each(["missing-base", "--independent"])("reports the Git diagnostic for invalid base %s", (base) => {
        const result = run(createRepo([]), base);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(base);
        expect(result.scope).toEqual({});
    });

    test("includes root-level untracked files when called from a subdirectory", () => {
        const dir = createRepo([]);
        mkdirSync(join(dir, "nested"));
        writeFileSync(join(dir, "server.ts"), "export {};\n");
        const result = run(join(dir, "nested"));
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.scope.SCOPE_BACKEND).toBe("true");
    });
});
