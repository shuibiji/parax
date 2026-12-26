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
import {classifyState} from "../bin/parax-version-bump.ts";
import {compareVersionParts, resolveVersionPath, VERSION_PATTERN} from "../lib/services/version.ts";
import {
    bumpVersion,
    markActiveSiblings,
    parseNextVersionArgv,
    parseVersion,
    pickNextSlot,
} from "../bin/parax-next-version.ts";
import {rewriteTitle} from "../bin/parax-pr-title-rewrite.ts";

const ROOT = join(import.meta.dir, "..");

describe("version-bump state classification", () => {
    test("returns FRESH when VERSION equals the base without package drift", () => {
        expect(classifyState("1.2.3", "1.2.3", true, "1.2.3")).toBe("FRESH");
        expect(classifyState("1.2.3", "1.2.3", true, "")).toBe("FRESH");
        expect(classifyState("1.2.3", "1.2.3", false, "")).toBe("FRESH");
    });

    test("returns DRIFT_UNEXPECTED when package.json differs at the base version", () => {
        expect(classifyState("1.2.3", "1.2.3", true, "9.9.9"))
            .toBe("DRIFT_UNEXPECTED");
    });

    test("rejects version rollback regardless of the package state", () => {
        expect(classifyState("0.9.9", "1.0.0", false, "")).toBe("DRIFT_UNEXPECTED");
        expect(classifyState("0.9.9", "1.0.0", true, "0.9.9")).toBe("DRIFT_UNEXPECTED");
        expect(classifyState("0.9.9", "1.0.0", true, "1.0.0")).toBe("DRIFT_UNEXPECTED");
    });

    test("returns ALREADY_BUMPED when VERSION advanced with package.json", () => {
        expect(classifyState("1.2.4", "1.2.3", true, "1.2.4"))
            .toBe("ALREADY_BUMPED");
    });

    test("returns DRIFT_STALE_PKG when package.json trails VERSION", () => {
        expect(classifyState("1.2.4", "1.2.3", true, "")).toBe("DRIFT_STALE_PKG");
        expect(classifyState("1.2.4", "1.2.3", true, "1.2.3"))
            .toBe("DRIFT_STALE_PKG");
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
                writeFileSync(
                    join(dir, "package.json"),
                    `${JSON.stringify({name: "x", version: "9.9.9"})}\n`,
                );
                expect(readFileSync(join(dir, "VERSION"), "utf8")).toBe(mutation);
                const result = Bun.spawnSync([
                    "bun",
                    join(ROOT, "bin", "parax-version-bump.ts"),
                    "repair",
                ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
                expect(result.exitCode, mutation).toBe(2);
                expect((JSON.parse(readFileSync(
                    join(dir, "package.json"),
                    "utf8",
                )) as {version: string}).version).toBe("9.9.9");
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("repair refuses to invent a version when VERSION is missing", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-missing-"));
        try {
            writeFileSync(
                join(dir, "package.json"),
                `${JSON.stringify({name: "x", version: "9.9.9"})}\n`,
            );
            expect(existsSync(join(dir, "VERSION"))).toBe(false);
            const result = Bun.spawnSync([
                "bun",
                join(ROOT, "bin", "parax-version-bump.ts"),
                "repair",
            ], {cwd: dir, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).toBe(2);
            expect((JSON.parse(readFileSync(
                join(dir, "package.json"),
                "utf8",
            )) as {version: string}).version).toBe("9.9.9");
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
            git("-c", "user.name=parax test", "-c", "user.email=parax@test.invalid", "add", ".");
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
    test("three-level bumps reset lower SemVer components", () => {
        expect(bumpVersion([1, 2, 3], "patch")).toEqual([1, 2, 4]);
        expect(bumpVersion([1, 2, 3], "minor")).toEqual([1, 3, 0]);
        expect(bumpVersion([1, 2, 3], "major")).toEqual([2, 0, 0]);
    });

    test("bumps cleanly from the base when no version is claimed", () => {
        const {version, reason} = pickNextSlot([1, 2, 3], [], "patch");
        expect(version).toEqual([1, 2, 4]);
        expect(reason).toContain("no collision");
    });

    test("bumps past the highest claimed version while preserving release intent", () => {
        const {version, reason} = pickNextSlot(
            [1, 2, 3],
            [[1, 2, 4], [1, 2, 5]],
            "patch",
        );
        expect(version).toEqual([1, 2, 6]);
        expect(reason).toContain("bumped past claimed 1.2.5");
    });

    test("parseVersion accepts canonical three-part values and compareVersionParts compares each component", () => {
        expect(parseVersion("1.2.3")).toEqual([1, 2, 3]);
        expect(parseVersion("1.2.3.4")).toBeNull();
        expect(parseVersion("01.2.3")).toBeNull();
        expect(parseVersion("1.2.3\n")).toBeNull();
        expect(parseVersion("a.b.c")).toBeNull();
        expect(compareVersionParts([1, 2, 3], [1, 2, 4])).toBeLessThan(0);
        expect(compareVersionParts([2, 0, 0], [1, 9, 9])).toBeGreaterThan(0);
    });

    test("marks only recent unclaimed sibling versions above the base as active", () => {
        const now = Math.floor(Date.now() / 1000);

        /**
         * 构建兄弟版本记录
         * @param version 版本号
         * @param timestamp 最后提交时间
         * @param hasOpenPr 是否已有开放 PR
         * @returns 兄弟版本记录
         */
        const sibling = (version: string, timestamp: number, hasOpenPr: boolean) => ({
            path: "/x",
            branch: "b",
            version,
            last_commit_ts: timestamp,
            has_open_pr: hasOpenPr,
            is_active: false,
        });
        const output = markActiveSiblings([
            sibling("1.2.4", now - 100, false),
            sibling("1.2.4", now - 100, true),
            sibling("1.2.4", now - 200000, false),
            sibling("1.2.3", now - 100, false),
        ], [1, 2, 3]);
        expect(output.map((entry) => entry.is_active)).toEqual([true, false, false, false]);
    });

    test("resolves VERSION path by flag then pin file then default", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-nv-"));
        try {
            expect(resolveVersionPath(dir, "sub/VERSION").relativePath).toBe("sub/VERSION");
            expect(resolveVersionPath(dir).relativePath).toBe("VERSION");
            mkdirSync(join(dir, ".parax"), {recursive: true});
            writeFileSync(join(dir, ".parax", "version-path"), "packages/core/VERSION\n");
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

describe("pr-title-rewrite pure function", () => {
    test("keeps the correct version prefix", () => {
        expect(rewriteTitle("1.2.3", "v1.2.3 feat: x")).toBe("v1.2.3 feat: x");
    });

    test("replaces old two three and four-part version prefixes", () => {
        expect(rewriteTitle("1.2.3", "v1.2.2 feat: x")).toBe("v1.2.3 feat: x");
        expect(rewriteTitle("1.2.3", "v1.2.3.4 feat: x")).toBe("v1.2.3 feat: x");
        expect(rewriteTitle("1.2.3", "v1.2 feat: x")).toBe("v1.2.3 feat: x");
    });

    test("adds a missing prefix without stripping ordinary words or v5", () => {
        expect(rewriteTitle("1.2.3", "feat: x")).toBe("v1.2.3 feat: x");
        expect(rewriteTitle("1.2.3", "version 5 things"))
            .toBe("v1.2.3 version 5 things");
        expect(rewriteTitle("1.2.3", "v5 things")).toBe("v1.2.3 v5 things");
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
        return {code: processResult.exitCode, out: processResult.stdout.toString().trim()};
    };

    test("writes a normal rewrite to stdout and exits zero", () => {
        const result = run("1.2.3", "v1.2.2 feat: x");
        expect(result.code).toBe(0);
        expect(result.out).toBe("v1.2.3 feat: x");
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

    test("strips trailing title newlines and emits exactly one newline", () => {
        const result = Bun.spawnSync([
            "bun",
            join(ROOT, "bin", "parax-pr-title-rewrite.ts"),
            "1.2.3",
            "feat: x\n",
        ], {stdout: "pipe"});
        expect(result.stdout.toString()).toBe("v1.2.3 feat: x\n");
    });
});

test("rejects fractional request IDs while preserving automatic exclusion", () => {
    const parsed = parseNextVersionArgv(["--bump", "patch", "--exclude-pr", "1.5"]);
    expect(parsed.ok && parsed.value.excludePR).toBeNull();
});

test("uses host-specific source branches and keeps malformed queue responses distinct from offline", () => {
    const dir = mkdtempSync(join(tmpdir(), "ship-queue-"));
    try {
        const env = {...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GIT_ALLOW_PROTOCOL: "file"};
        const [versionPath, encodedName]: [string, string] = process.platform === "win32"
            ? ["pkg/ver# tag", "ver%23%20tag"] : ["pkg/ver#?", "ver%23%3F"];
        for (const name of ["gh", "glab"]) {
            const stub = join(dir, name);
            const script = `#!/usr/bin/env node
const request = process.argv.slice(2, 4).join(" ");
switch ("${name} " + request) {
    case "gh pr list":
    case "glab mr list":
        process.stdout.write(require("node:fs").readFileSync("list"));
        break;
    case "glab mr view":
        process.stdout.write(require("node:fs").readFileSync("view"));
        break;
    case "gh api repos/{owner}/{repo}/contents/pkg/${encodedName}?ref=topic%2Fa":
        console.log("MS4yLjQK");
        break;
    case "glab api projects/77/repository/files/pkg%2F${encodedName}?ref=topic%2Fa":
        console.log('{"content":"MS4yLjQK"}');
        break;
    default:
        process.exit(1);
}
`;
            if (process.platform === "win32") {
                writeFileSync(`${stub}.cjs`, script);
                writeFileSync(`${stub}.cmd`, `@node "%~dp0${name}.cjs" %*\r\n`);
            } else {
                writeFileSync(stub, script, {mode: 0o755});
            }
        }
        /**
         * 在临时仓库执行版本队列命令
         * @param args 工具参数
         */
        const queue = (...args: string[]) => Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-next-version.ts"), "--bump", "patch", ...args], {cwd: dir, env});
        /**
         * 在本地夹具中设置基线与宿主
         * @param args Git 参数
         */
        const git = (...args: string[]) => expect(Bun.spawnSync(["git", ...args], {cwd: dir, env}).exitCode).toBe(0);
        git("init", "-qb", "main");
        git("remote", "add", "origin", "https://gitlab.invalid/example/fx");
        const args = ["--current-version", "1.2.3", "--version-path", versionPath];
        const list = join(dir, "list");
        const view = join(dir, "view");
        writeFileSync(view, '{"iid":10}');
        writeFileSync(list, JSON.stringify([{iid: 10, source_branch: "self", source_project_id: 1, target_project_id: 1}, {iid: 12, source_branch: "topic/a", source_project_id: 77, target_project_id: 1}]));
        const mr = JSON.parse(queue(...args).stdout.toString());
        expect(mr).toMatchObject({version: "1.2.5", offline: false, claimed: [{pr: 12, branch: "topic/a"}]});
        expect(mr.warnings).toHaveLength(1);
        git("-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "base");
        const sibling = join(dir, "sibling");
        git("worktree", "add", "-qb", "topic/a", sibling);
        mkdirSync(join(sibling, "pkg"));
        writeFileSync(join(sibling, versionPath), "1.2.5\n");
        const fork = JSON.parse(queue(...args).stdout.toString());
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
        writeFileSync(list, "[");
        expect(queue(...args).stderr.toString()).toContain("invalid JSON");
        writeFileSync(list, '""');
        expect(queue(...args).stderr.toString()).toContain("glab mr list must return a JSON array");
        git("remote", "set-url", "origin", "https://github.com/example/fx");
        const wrongType = queue(...args);
        expect(wrongType.exitCode).not.toBe(0);
        expect(wrongType.stderr.toString()).toContain("gh pr list must return a JSON array");
        writeFileSync(list, JSON.stringify([{number: 3, headRefName: "topic/a", isCrossRepository: false}]));
        expect(JSON.parse(queue(...args).stdout.toString())).toMatchObject({version: "1.2.5", claimed: [{pr: 3}]});
        writeFileSync(list, "[");
        const broken = queue(...args);
        expect(broken.exitCode).not.toBe(0);
        expect(broken.stderr.toString()).toContain("invalid JSON");
        writeFileSync(list, JSON.stringify(Array(200).fill({number: 3, isCrossRepository: true})));
        expect(JSON.parse(queue(...args).stdout.toString())).toMatchObject({version: "1.2.4", offline: false});
        writeFileSync(list, "[".repeat(2 * 1024 * 1024));
        const limited = queue(...args);
        expect(limited.exitCode).not.toBe(0);
        expect(limited.stderr.toString()).toContain("response was truncated");
        writeFileSync(join(dir, "VERSION"), "invalid\n");
        git("add", "VERSION");
        git("-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "base");
        git("update-ref", "refs/remotes/origin/main", "HEAD");
        git("tag", "origin/main", "HEAD~1");
        writeFileSync(list, "[]");
        const invalid = queue();
        expect(invalid.exitCode).toBe(2);
        expect(invalid.stderr.toString()).toContain("VERSION at origin/main is not a canonical VERSION artifact");
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
});
