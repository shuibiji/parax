/**
 * @fileoverview 验证版本写入、下一版本选择和 PR 标题改写工具
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join, win32} from "node:path";
import {compareVersionParts, resolveVersionPath, VERSION_PATTERN} from "../lib/services/version.ts";
import {parseNextVersionArgv} from "../bin/parax-next-version.ts";

const ROOT = join(import.meta.dir, "..");

describe("version-bump state classification", () => {
    test("classifies package drift, bumps and rollback against a local base", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-state-"));
        const manifest = join(dir, "package.json");
        const version = join(dir, "VERSION");
        try {
            expect(Bun.spawnSync(["git", "init", "-qb", "main"], {cwd: dir}).exitCode).toBe(0);
            writeFileSync(version, "1.2.3\n");
            expect(Bun.spawnSync(["git", "add", "VERSION"], {cwd: dir}).exitCode).toBe(0);
            expect(Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "base"], {cwd: dir}).exitCode).toBe(0);
            for (const [current, pkg, state] of [
                ["1.2.3", "1.2.3", "FRESH"],
                ["1.2.3", "", "FRESH"],
                ["1.2.3", null, "FRESH"],
                ["1.2.3", "9.9.9", "DRIFT_UNEXPECTED"],
                ["0.9.9", null, "DRIFT_UNEXPECTED"],
                ["0.9.9", "0.9.9", "DRIFT_UNEXPECTED"],
                ["0.9.9", "1.2.3", "DRIFT_UNEXPECTED"],
                ["1.2.4", "1.2.4", "ALREADY_BUMPED"],
                ["1.2.4", "", "DRIFT_STALE_PKG"],
                ["1.2.4", "1.2.3", "DRIFT_STALE_PKG"],
            ] as const) {
                writeFileSync(version, `${current}\n`);
                if (pkg === null) {
                    rmSync(manifest, {force: true});
                } else {
                    writeFileSync(manifest, JSON.stringify(pkg ? {version: pkg} : {}));
                }
                const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-version-bump.ts"),
                    "classify", "--base", "main"], {cwd: dir});
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                expect(JSON.parse(result.stdout.toString())).toEqual({
                    state, currentVersion: current, baseVersion: "1.2.3", pkgExists: pkg !== null, pkgVersion: pkg || null,
                });
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("VERSION_PATTERN accepts canonical three-part SemVer only", () => {
        expect(VERSION_PATTERN.test("1.2.3")).toBe(true);
        expect(VERSION_PATTERN.test("0.0.0")).toBe(true);
        expect(VERSION_PATTERN.test("1.2.3.4")).toBe(false);
        expect(VERSION_PATTERN.test("v1.2.3")).toBe(false);
        expect(VERSION_PATTERN.test("01.2.3")).toBe(false);
        expect(VERSION_PATTERN.test("1.02.3")).toBe(false);
        expect(VERSION_PATTERN.test("1.2.03")).toBe(false);
    });
});

describe("version-bump write and repair CLI", () => {
    test("write synchronizes VERSION and package.json while repair restores drift", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-"));
        try {
            writeFileSync(
                join(dir, "package.json"),
                JSON.stringify({name: "x", version: "0.0.0"}) + "\n",
            );
            const write = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "1.2.3",
            ], {cwd: dir});
            expect(write.exitCode).toBe(0);
            expect(readFileSync(join(dir, "VERSION"), "utf8")).toBe("1.2.3\n");
            const packageBytes = readFileSync(join(dir, "package.json"), "utf8");
            expect((JSON.parse(packageBytes) as {version: string}).version).toBe("1.2.3");
            const rerun = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "1.2.3",
            ], {cwd: dir});
            expect(rerun.exitCode).toBe(0);
            expect(readFileSync(join(dir, "VERSION"), "utf8")).toBe("1.2.3\n");
            expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(packageBytes);
            expect(readdirSync(dir).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
                .toBe(false);

            writeFileSync(
                join(dir, "package.json"),
                JSON.stringify({name: "x", version: "0.0.0"}) + "\n",
            );
            const repair = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "repair",
            ], {cwd: dir});
            expect(repair.exitCode).toBe(0);
            expect((JSON.parse(readFileSync(
                join(dir, "package.json"),
                "utf8",
            )) as {version: string}).version).toBe("1.2.3");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("concurrent identical writes preserve canonical version artifacts", async () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-concurrent-"));
        try {
            writeFileSync(join(dir, "VERSION"), "1.2.2\n");
            writeFileSync(
                join(dir, "package.json"),
                `${JSON.stringify({name: "x", version: "1.2.2"}, null, 2)}\n`,
            );
            const children = Array.from({length: 5}, () => Bun.spawn([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "1.2.3",
            ], {cwd: dir, stdout: "pipe", stderr: "pipe"}));
            const exitCodes = await Promise.all(children.map((child) => child.exited));
            expect(exitCodes).toEqual([0, 0, 0, 0, 0]);
            expect(readFileSync(join(dir, "VERSION"), "utf8")).toBe("1.2.3\n");
            expect((JSON.parse(readFileSync(
                join(dir, "package.json"),
                "utf8",
            )) as {version: string}).version).toBe("1.2.3");
            expect(readdirSync(dir).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
                .toBe(false);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("write identifies an explicitly empty manifest path before writing VERSION", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-"));
        try {
            const result = Bun.spawnSync([
                "bun", join(ROOT, "bin", "parax-version-bump.ts"), "write", "--version", "1.2.3", "--manifest", "",
            ], {cwd: dir});
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString()).toBe("parax-version-bump: --manifest must contain one canonical repository-relative path\n");
            expect(existsSync(join(dir, "VERSION"))).toBe(false);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("write rejects four-part versions and repair rejects malformed VERSION", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-"));
        try {
            const write = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "1.2.3.4",
            ], {cwd: dir});
            expect(write.exitCode).toBe(2);
            writeFileSync(join(dir, "VERSION"), "garbage\n");
            writeFileSync(
                join(dir, "package.json"),
                JSON.stringify({version: "1.0.0"}) + "\n",
            );
            const repair = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "repair",
            ], {cwd: dir});
            expect(repair.exitCode).toBe(2);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("repair rejects noncanonical VERSION bytes without changing package.json", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-bytes-"));
        try {
            const mutations = [
                "1.2.3",
                "1.2.3\r\n",
                "1.2.3\n\n",
                " 1.2.3\n",
                "1.2.3 \n",
                "1. 2.3\n",
                "01.2.3\n",
                "1.02.3\n",
                "1.2.03\n",
            ];
            for (const mutation of mutations) {
                writeFileSync(join(dir, "VERSION"), mutation);
                const manifest = `${JSON.stringify({name: "x", version: "9.9.9"})}\n`;
                writeFileSync(join(dir, "package.json"), manifest);
                const result = Bun.spawnSync([
                    "bun",
                    join(ROOT, "bin", "parax-version-bump.ts"),
                    "repair",
                ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
                expect(result.exitCode, mutation).toBe(2);
                expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(manifest);
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("repair refuses to invent a version when VERSION is missing", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-missing-"));
        try {
            const manifest = `${JSON.stringify({name: "x", version: "9.9.9"})}\n`;
            writeFileSync(join(dir, "package.json"), manifest);
            const result = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "repair",
            ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).toBe(2);
            expect(existsSync(join(dir, "VERSION"))).toBe(false);
            expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(manifest);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("version-path pins cannot escape the repository", () => {
        const outer = mkdtempSync(join(tmpdir(), "parax-vb-contained-"));
        const dir = join(outer, "repo");
        const victimDir = join(outer, "victim");
        try {
            mkdirSync(join(dir, ".parax"), {recursive: true});
            mkdirSync(victimDir, {recursive: true});
            writeFileSync(join(dir, ".parax", "version-path"), "../victim/VERSION\n");
            writeFileSync(join(dir, "package.json"), `${JSON.stringify({version: "0.0.0"})}\n`);
            writeFileSync(join(victimDir, "VERSION"), "9.9.9\n");
            const result = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "1.2.3",
            ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).toBe(2);
            expect(readFileSync(join(victimDir, "VERSION"), "utf8")).toBe("9.9.9\n");
            expect((JSON.parse(readFileSync(
                join(dir, "package.json"),
                "utf8",
            )) as {version: string}).version).toBe("0.0.0");
        } finally {
            rmSync(outer, {recursive: true, force: true});
        }
    });

    test("version-path pins cannot follow a symlink outside the repository", () => {
        if (process.platform === "win32") {
            return;
        }
        const outer = mkdtempSync(join(tmpdir(), "parax-vb-symlink-"));
        const dir = join(outer, "repo");
        const victimDir = join(outer, "victim");
        try {
            mkdirSync(join(dir, ".parax"), {recursive: true});
            mkdirSync(victimDir, {recursive: true});
            symlinkSync(victimDir, join(dir, "linked"));
            writeFileSync(join(dir, ".parax", "version-path"), "linked/VERSION\n");
            writeFileSync(join(dir, "package.json"), `${JSON.stringify({version: "0.0.0"})}\n`);
            writeFileSync(join(victimDir, "VERSION"), "9.9.9\n");
            const result = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "1.2.3",
            ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).toBe(2);
            expect(readFileSync(join(victimDir, "VERSION"), "utf8")).toBe("9.9.9\n");
        } finally {
            rmSync(outer, {recursive: true, force: true});
        }
    });

    test("classify reads the pinned path from exact remote or local branches", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-pin-base-"));
        /**
         * 运行必须成功的夹具 Git 命令
         * @param args Git 参数
         */
        const git = (...args: string[]): void => {
            const result = Bun.spawnSync(["git", ...args], {
                cwd: dir,
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
        };
        try {
            mkdirSync(join(dir, ".parax"), {recursive: true});
            mkdirSync(join(dir, "sub"), {recursive: true});
            writeFileSync(join(dir, ".parax", "version-path"), "sub/VERSION\n");
            writeFileSync(join(dir, "sub", "VERSION"), "1.2.3\n");
            writeFileSync(join(dir, "package.json"), `${JSON.stringify({version: "1.2.3"})}\n`);
            git("init", "--quiet", "--initial-branch=main");
            git("add", ".parax/version-path", "sub/VERSION", "package.json");
            git(
                "-c",
                "user.name=parax test",
                "-c",
                "user.email=parax@test.invalid",
                "commit",
                "--quiet",
                "-m",
                "base",
            );
            writeFileSync(join(dir, "sub", "VERSION"), "1.2.4\n");
            writeFileSync(join(dir, "package.json"), `${JSON.stringify({version: "1.2.4"})}\n`);

            git("-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qam", "next");
            git("branch", "release/local");

            /**
             * 在夹具仓库按指定基线运行版本分类
             * @param base 基线分支名
             */
            const classify = (base: string) => Bun.spawnSync([
                "bun", join(ROOT, "bin", "parax-version-bump.ts"), "classify", "--base", base,
            ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
            git("update-ref", "refs/remotes/origin/main", "HEAD");
            git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
            for (const base of ["main~1", "HEAD"]) {
                const rejected = classify(base);
                expect(rejected.exitCode, base).toBe(2);
                expect(rejected.stdout.toString()).toBe("");
            }

            git("update-ref", "refs/remotes/origin/main", "HEAD~1");
            git("tag", "origin/main");
            const result = classify("main");
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(JSON.parse(result.stdout.toString())).toMatchObject({
                state: "ALREADY_BUMPED",
                baseVersion: "1.2.3",
                currentVersion: "1.2.4",
            });

            const local = classify("release/local");
            expect(local.exitCode, local.stderr.toString()).toBe(0);
            expect(JSON.parse(local.stdout.toString())).toMatchObject({state: "FRESH", baseVersion: "1.2.4"});

            writeFileSync(join(dir, "sub", "VERSION"), "1.2.2\n");
            writeFileSync(join(dir, "package-lock.json"), JSON.stringify({version: "1.2.4"}));
            const rollback = classify("main");
            expect(rollback.exitCode, rollback.stderr.toString()).toBe(0);
            expect(JSON.parse(rollback.stdout.toString()).state).toBe("DRIFT_UNEXPECTED");

            const invalidPackage = `${JSON.stringify({version: "01.2.4"})}\n`;
            writeFileSync(join(dir, "package.json"), invalidPackage);
            const invalid = classify("main");
            expect(invalid.exitCode).toBe(2);
            expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(invalidPackage);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("next-version component calculations", () => {
    test("compares version components numerically", () => {
        expect(compareVersionParts([1, 2, 3], [1, 2, 4])).toBeLessThan(0);
        expect(compareVersionParts([2, 0, 0], [1, 9, 9])).toBeGreaterThan(0);
    });

    test("resolves VERSION path by flag then pin file then default", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-nv-"));
        try {
            expect(resolveVersionPath(dir).relativePath).toBe("VERSION");
            mkdirSync(join(dir, ".parax"), {recursive: true});
            writeFileSync(join(dir, ".parax", "version-path"), "packages/core/VERSION\n");
            expect(resolveVersionPath(dir, "sub/VERSION").relativePath).toBe("sub/VERSION");
            expect(resolveVersionPath(dir).relativePath).toBe("packages/core/VERSION");
            const windowsJoin = Bun.spawnSync([process.execPath, "-e", `
                import {mock} from "bun:test";
                import path from "node:path";
                const native = {...path};
                mock.module("node:path", () => ({...native, join: native.win32.join}));
                const {resolveVersionPath} = await import(process.argv[1]);
                console.log(resolveVersionPath(process.cwd()).relativePath);
            `, join(ROOT, "lib/services/version.ts")], {cwd: dir});
            expect(windowsJoin.exitCode, windowsJoin.stderr.toString()).toBe(0);
            expect(windowsJoin.stdout.toString().trim()).toBe("packages/core/VERSION");
            expect(() => resolveVersionPath(dir, win32.join("packages", "core", "VERSION"))).toThrow("canonical");
            expect(() => resolveVersionPath(dir, "../VERSION")).toThrow("outside");
            expect(() => resolveVersionPath(dir, "./VERSION")).toThrow("alias");
            writeFileSync(join(dir, ".parax", "version-path"), "packages/core/VERSION");
            expect(() => resolveVersionPath(dir)).toThrow("followed by LF");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("pr-title-rewrite CLI contract", () => {
    /**
     * 运行 PR 标题改写命令
     * @param args 命令参数
     * @returns 退出码和标准输出
     */
    const run = (...args: string[]) => {
        const processResult = Bun.spawnSync([
            "bun",
            join(ROOT, "bin", "parax-pr-title-rewrite.ts"),
            ...args,
        ], {stdout: "pipe", stderr: "pipe"});
        return {code: processResult.exitCode, out: processResult.stdout.toString()};
    };

    test.each([
        ["v1.2.3 feat: x", "feat: x"],
        ["v1.2.2 feat: x", "feat: x"],
        ["v1.2.3.4 feat: x", "feat: x"],
        ["v1.2 feat: x", "feat: x"],
        ["feat: x", "feat: x"],
        ["version 5 things", "version 5 things"],
        ["v5 things", "v5 things"],
        ["feat: x\n", "feat: x"],
    ])("rewrites %s with exactly one trailing newline", (title, rest) => {
        expect(run("1.2.3", title)).toEqual({code: 0, out: `v1.2.3 ${rest}\n`});
    });

    test("rejects malformed NEW_VERSION values with exit two", () => {
        expect(run("01.02.03", "feat: x").code).toBe(2);
        expect(run("1.2;rm", "feat: x").code).toBe(2);
        expect(run("1\nabc", "feat: x").code).toBe(2);
        expect(run("1.2.3.4", "feat: x").code).toBe(2);
    });

    test("rejects missing arguments with exit two", () => {
        expect(run("1.2.3").code).toBe(2);
    });
});

test("rejects fractional request IDs while preserving automatic exclusion", () => {
    const parsed = parseNextVersionArgv(["--bump", "patch", "--exclude-pr", "1.5"]);
    expect(parsed.ok && parsed.value.excludePR).toBeNull();
});

/**
 * 在临时目录安装本地命令替身
 * @param dir 命令目录
 * @param name 命令名
 * @param script Node 脚本正文
 */
function installCommand(dir: string, name: string, script: string): void {
    const stub = join(dir, name);
    if (process.platform === "win32") {
        writeFileSync(`${stub}.cjs`, script);
        writeFileSync(`${stub}.cmd`, `@node "%~dp0${name}.cjs" %*\r\n`);
    } else {
        writeFileSync(stub, `#!/usr/bin/env node\n${script}`, {mode: 0o755});
    }
}

/**
 * 在临时仓库运行版本命令并读取成功结果
 * @param dir 仓库目录
 */
function versionQueue(dir: string) {
    const env = {...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GIT_ALLOW_PROTOCOL: "file"};
    /**
     * 调用版本队列入口
     * @param args 工具参数
     */
    const queue = (...args: string[]) => Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-next-version.ts"), ...args], {cwd: dir, env});
    /**
     * 读取成功命令的标准输出
     * @param args 工具参数
     */
    const read = (...args: string[]) => {
        const result = queue(...args);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stderr.toString()).toBe("");
        return JSON.parse(result.stdout.toString());
    };
    /**
     * 设置本地基线和工作树
     * @param args Git 参数
     */
    const git = (...args: string[]) => expect(Bun.spawnSync(["git", ...args], {cwd: dir, env}).exitCode).toBe(0);
    git("init", "-qb", "main");
    return {queue, read, git};
}

test("allocates past recent siblings and retains the queue if worktree discovery fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "parax-nv-siblings-"));
    try {
        const {git, read} = versionQueue(dir);
        git("remote", "add", "origin", "https://github.com/example/fx");
        const id = ["-c", "user.name=Fixture", "-c", "user.email=t@t"];
        const old = Bun.spawnSync(["git", ...id, "commit", "--allow-empty", "-qm", "old"], {
            cwd: dir, env: {...process.env, GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z"},
        });
        expect(old.exitCode, old.stderr.toString()).toBe(0);
        git(...id, "commit", "--allow-empty", "-qm", "recent");
        const sibling = join(dir, "release candidate");
        git("worktree", "add", "-qb", "release-candidate", sibling);
        writeFileSync(join(sibling, "VERSION"), "0.0.3\n");
        installCommand(dir, "gh", `
const request = process.argv.slice(2, 4).join(" ");
if (request === "pr list") {
    process.stdout.write(require("node:fs").readFileSync("list"));
} else if (request.startsWith("api ")) {
    console.log(Buffer.from("0.0.3\\n").toString("base64"));
} else {
    process.exit(1);
}`);
        const args = ["--base", "main", "--bump", "patch", "--current-version", "0.0.2"];
        const list = join(dir, "list");
        writeFileSync(list, "[]");
        expect(read(...args)).toMatchObject({
            version: "0.0.4", active_siblings: [{path: sibling, version: "0.0.3", is_active: true}],
        });
        git("worktree", "add", "-qb", "stale", join(dir, "stale"), "HEAD~1");
        git("worktree", "add", "-qb", "equal", join(dir, "equal"));
        writeFileSync(join(dir, "stale", "VERSION"), "0.0.4\n");
        writeFileSync(join(dir, "equal", "VERSION"), "0.0.2\n");
        writeFileSync(list, JSON.stringify([{number: 7, headRefName: "release-candidate", isCrossRepository: false}]));
        expect(read(...args)).toMatchObject({
            version: "0.0.4", active_siblings: [], claimed: [{pr: 7, version: "0.0.3"}],
            siblings: expect.arrayContaining([
                expect.objectContaining({branch: "release-candidate", has_open_pr: true, is_active: false}),
                expect.objectContaining({branch: "stale", has_open_pr: false, is_active: false}),
                expect.objectContaining({branch: "equal", has_open_pr: false, is_active: false}),
            ]),
        });
        installCommand(dir, "git", `
if (process.argv[2] === "worktree") {
    console.error("listing unavailable");
    process.exit(1);
}
const git = require("node:child_process").spawnSync(${JSON.stringify(Bun.which("git"))}, process.argv.slice(2), {stdio: "inherit"});
process.exit(git.status);`);
        writeFileSync(list, "[]");
        expect(read(...args)).toMatchObject({
            host: "github", offline: false, version: "0.0.3", siblings: [], warnings: [],
        });
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
});

test("uses host-specific source branches and keeps malformed queue responses distinct from offline", () => {
    const dir = mkdtempSync(join(tmpdir(), "ship-queue-"));
    try {
        const {queue, read, git} = versionQueue(dir);
        const [versionPath, encodedName]: [string, string] = process.platform === "win32"
            ? ["pkg/ver# tag", "ver%23%20tag"] : ["pkg/ver#?", "ver%23%3F"];
        for (const name of ["gh", "glab"]) {
            installCommand(dir, name, `
const request = process.argv.slice(2, 4).join(" ");
switch ("${name} " + request) {
    case "gh pr list":
    case "glab mr list":
        if (!require("node:fs").existsSync("list")) {
            console.error("queue unavailable");
            process.exit(1);
        }
        process.stdout.write(require("node:fs").readFileSync("list"));
        break;
    case "gh pr view":
    case "glab mr view":
        process.stdout.write(require("node:fs").readFileSync("view"));
        break;
    case "gh api repos/{owner}/{repo}/contents/pkg/${encodedName}?ref=topic%2Fa":
        console.log("MS4yLjQK");
        break;
    case "gh api repos/{owner}/{repo}/contents/pkg/${encodedName}?ref=1.2.5":
    case "gh api repos/{owner}/{repo}/contents/pkg/${encodedName}?ref=1.2.9":
    case "gh api repos/{owner}/{repo}/contents/pkg/${encodedName}?ref=1.10.0":
        console.log(Buffer.from(request.split("=")[1] + "\\n").toString("base64"));
        break;
    case "glab api projects/77/repository/files/pkg%2F${encodedName}?ref=topic%2Fa":
        console.log('{"content":"MS4yLjQK"}');
        break;
    default:
        process.exit(1);
}
`);
        }
        git("remote", "add", "origin", "https://gitlab.invalid/example/fx");
        const args = ["--bump", "patch", "--current-version", "1.2.3", "--version-path", versionPath];
        const list = join(dir, "list");
        const view = join(dir, "view");
        writeFileSync(view, '{"iid":10}');
        writeFileSync(list, JSON.stringify([{iid: 10, source_branch: "self", source_project_id: 1, target_project_id: 1}, {iid: 12, source_branch: "topic/a", source_project_id: 77, target_project_id: 1}]));
        const mr = read(...args);
        expect(mr).toMatchObject({version: "1.2.5", offline: false, claimed: [{pr: 12, branch: "topic/a"}]});
        expect(mr.warnings).toEqual(["auto-excluded MR !10 (current branch's own MR)"]);
        git("-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "base");
        const sibling = join(dir, "sibling");
        git("worktree", "add", "-qb", "topic/a", sibling);
        mkdirSync(join(sibling, "pkg"));
        writeFileSync(join(sibling, versionPath), "1.2.5\n");
        const fork = read(...args);
        expect(fork).toMatchObject({version: "1.2.6", active_siblings: [{branch: "topic/a", has_open_pr: false}]});
        git("worktree", "remove", "--force", sibling);
        for (const output of ["", "{", "null"]) {
            writeFileSync(view, output);
            const result = queue(...args);
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(JSON.parse(result.stdout.toString())).toMatchObject({
                version: "1.2.5", offline: false, claimed: [{pr: 12}], warnings: [expect.stringContaining("MR !10:")],
            });
        }
        writeFileSync(view, '{"iid":10}');
        for (const host of ["gitlab", "github"]) {
            git("remote", "set-url", "origin", `https://${host}.com/example/fx`);
            const command = host === "github" ? "gh pr list" : "glab mr list";
            for (const [output, error] of [["[", "returned invalid JSON"], ['""', "must return a JSON array"]] as const) {
                writeFileSync(list, output);
                const result = queue(...args);
                expect(result.exitCode).toBe(3);
                expect(result.stderr.toString()).toContain(`${command} ${error}`);
            }
        }
        writeFileSync(view, "10");
        const topic = {number: 3, headRefName: "topic/a", isCrossRepository: false};
        writeFileSync(list, JSON.stringify([topic, {number: 10, headRefName: "self"}]));
        expect(read(...args)).toMatchObject({version: "1.2.5", claimed: [{pr: 3}],
            warnings: ["auto-excluded PR #10 (current branch's own PR)"]});
        writeFileSync(view, "");
        writeFileSync(list, JSON.stringify(Array(200).fill({...topic, isCrossRepository: true})));
        expect(read(...args)).toMatchObject({version: "1.2.4", offline: false, claimed: [], warnings: []});
        rmSync(list);
        expect(read(...args)).toMatchObject({version: "1.2.4", offline: true, claimed: [], warnings: ["gh pr list failed: queue unavailable"]});
        writeFileSync(list, "[]");
        for (const [level, version] of [["patch", "1.2.4"], ["minor", "1.3.0"], ["major", "2.0.0"]] as const) {
            expect(read("--bump", level, "--current-version", "1.2.3")).toMatchObject({version, reason: "no collision; clean bump from base"});
        }
        for (const value of ["1.2.3.4", "01.2.3", "1.2.3\n", "a.b.c"]) {
            const invalid = queue("--bump", "patch", "--current-version", value);
            expect(invalid.exitCode).toBe(2);
            expect(invalid.stderr.toString()).toContain("could not parse base version");
        }
        for (const [first, second, highest, version] of [
            ["topic/a", "1.2.5", "1.2.5", "1.2.6"],
            ["1.2.5", "topic/a", "1.2.5", "1.2.6"],
            ["1.10.0", "1.2.9", "1.10.0", "1.10.1"],
        ] as const) {
            writeFileSync(list, JSON.stringify([first, second].map((headRefName, number) => ({number: number + 1, headRefName}))));
            expect(read(...args)).toMatchObject({version, reason: `bumped past claimed ${highest}`, warnings: []});
        }
        writeFileSync(list, "[".repeat(2 * 1024 * 1024));
        const limited = queue(...args);
        expect(limited.exitCode).toBe(3);
        expect(limited.stderr.toString()).toContain("response was truncated");
        writeFileSync(join(dir, "VERSION"), "invalid\n");
        git("add", "VERSION");
        git("-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "base");
        git("update-ref", "refs/remotes/origin/main", "HEAD");
        git("tag", "origin/main", "HEAD~1");
        writeFileSync(list, "[]");
        const invalid = queue("--bump", "patch");
        expect(invalid.exitCode).toBe(2);
        expect(invalid.stderr.toString()).toContain("VERSION at origin/main is not a canonical VERSION artifact");
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
});
