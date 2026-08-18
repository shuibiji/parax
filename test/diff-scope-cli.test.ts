/**
 * @fileoverview diff 范围分类 CLI 的临时仓库黑盒测试。沿用 gstack 的文件路径夹具，
 * 另钉死 parax 的八行输出和 diff 失败降级契约。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-diff-scope.ts");
const dirs: string[] = [];
const KEYS = ["FRONTEND", "BACKEND", "TESTS", "DOCS", "CONFIG", "MIGRATIONS", "API", "AUTH"];

interface ScopeResult {
    exitCode: number;
    scope: Record<string, string>;
    stderr: string;
}

function git(cwd: string, ...args: string[]): void {
    const result = spawnSync("git", args, {cwd, stdio: "pipe", timeout: 5000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
}

function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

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
    test("多类路径同时命中对应范围并恒定输出八个变量", () => {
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

    test("ESM/CJS 与显式模块扩展均归入 BACKEND", () => {
        for (const file of ["server.mjs", "worker.cjs", "config.mts", "legacy.cts"]) {
            expect(run(createRepo([file])).scope.SCOPE_BACKEND).toBe("true");
        }
    });

    test("migrations 根目录、alembic 与 prisma 都触发 MIGRATIONS", () => {
        for (const file of [
            "migrations/001.sql",
            "alembic/versions/001.py",
            "prisma/migrations/001/migration.sql",
        ]) {
            expect(run(createRepo([file])).scope.SCOPE_MIGRATIONS).toBe("true");
        }
    });

    test("文档与配置改动不误报 migration/API/auth", () => {
        const scope = run(createRepo(["docs/readme.md", "config/app.yml"])).scope;
        expect(scope.SCOPE_DOCS).toBe("true");
        expect(scope.SCOPE_CONFIG).toBe("true");
        expect(scope.SCOPE_MIGRATIONS).toBe("false");
        expect(scope.SCOPE_API).toBe("false");
        expect(scope.SCOPE_AUTH).toBe("false");
    });

    test("锁文件算配置变更——依赖版本动了就是配置面动了", () => {
        for (const lock of ["bun.lock", "package-lock.json", "pnpm-lock.yaml", "Cargo.lock", "go.sum"]) {
            expect(run(createRepo([lock])).scope.SCOPE_CONFIG, `${lock} 没被判为配置`).toBe("true");
        }
    });

    test("staged、unstaged 和 untracked 文件都进入范围分类", () => {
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

    test("仅有远端基线分支时仍按该基线分类", () => {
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

    test("空 diff 输出全 false 并正常退出", () => {
        const dir = createRepo([]);
        const result = run(dir);
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.scope).toEqual(Object.fromEntries(KEYS.map((key) => [`SCOPE_${key}`, "false"])));
    });

    test("无效 base 导致 diff 失败时也输出全 false 并正常退出", () => {
        const result = run(createRepo(["app.ts"]), "missing-base");
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.scope).toEqual(Object.fromEntries(KEYS.map((key) => [`SCOPE_${key}`, "false"])));
    });
});
