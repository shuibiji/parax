/**
 * @fileoverview 验证宿主运行时所有权标记的闭集身份合同
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {isLegacyParaxSkill, isOwnedRuntimeRoot, readRuntimeOwnership} from "../lib/platform/host-install.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 创建隔离的临时目录
 * @param prefix 临时目录前缀
 * @returns 临时目录
 */
function temporaryRoot(prefix = "parax-platform-host-install-"): string {
    const root = mkdtempSync(join(tmpdir(), prefix));
    roots.push(root);
    return root;
}

/**
 * 创建带指定所有权标记的运行时目录
 * @param marker 所有权标记
 * @returns 运行时目录
 */
function runtime(marker: Record<string, unknown>): string {
    const root = temporaryRoot();
    writeFileSync(
        join(root, ".parax-owned.json"),
        `${JSON.stringify(marker, null, 2)}\n`,
    );
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("platform runtime ownership marker", () => {
    test("accepts exact release and git installation identities", () => {
        expect(isOwnedRuntimeRoot(runtime({
            package: "parax-skills",
            version: "1.0.0",
            host: "claude",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        }), "claude")).toBe(true);
        expect(isOwnedRuntimeRoot(runtime({
            package: "parax-skills",
            version: "1.0.0",
            host: "agy",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        }), "agy")).toBe(true);
        expect(isOwnedRuntimeRoot(runtime({
            package: "parax",
            version: "1.0.0",
            host: "codex",
            installation: {method: "git", source: temporaryRoot()},
        }), "codex")).toBe(true);
    });

    test("rejects a valid runtime owned by another host", () => {
        const root = runtime({package: "parax-skills", version: "1.0.0", host: "codex",
            installation: {method: "release", baseUrl: "https://example.test/releases"}});
        expect(isOwnedRuntimeRoot(root, "claude")).toBe(false);
    });

    test("rejects open missing and contradictory marker fields", () => {
        const mutations = [
            {
                package: "parax",
                version: "1.0.0",
                host: "claude",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
                unexpected: true,
            },
            {package: "parax"},
            {
                package: "parax",
                version: "1.0.0",
                host: "other",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            },
            {
                package: "parax",
                version: "1.0.0",
                host: "claude",
                installation: {method: "release", baseUrl: "https://example.test/releases", unexpected: true},
            },
            {
                package: "parax",
                version: "1.0.0",
                host: "claude",
                installation: {method: "git", source: "relative/path"},
            },
            {
                package: "other",
                version: "1.0.0",
                host: "claude",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            },
            {
                package: "parax",
                version: "",
                host: "claude",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            },
            {
                package: "parax",
                version: `1${"a".repeat(128)}`,
                host: "claude",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            },
            {
                package: "parax",
                version: "1.0.0",
                host: "claude",
                installation: {method: "release", baseUrl: "file:///local"},
            },
            {
                package: "parax",
                version: "1.0.0",
                host: "claude",
                installation: {method: "git", source: "/srv/../srv/parax"},
            },
        ];
        for (const [index, marker] of mutations.entries()) {
            expect(readRuntimeOwnership(runtime(marker)), `marker ${index}`).toBeNull();
        }
    });

    test("recognizes a legacy skill only inside a real directory", () => {
        const root = temporaryRoot();
        const directory = join(root, "personal");
        const entry = join(root, "parax-plan");
        mkdirSync(directory);
        symlinkSync(join(ROOT, "skills/plan/SKILL.md"), join(directory, "SKILL.md"), "file");
        symlinkSync(directory, entry, "junction");
        expect(isLegacyParaxSkill(directory)).toBe(true);
        expect(isLegacyParaxSkill(entry)).toBe(false);
    });

    test("does not infer ownership from a markerless legacy symlink", () => {
        const root = temporaryRoot();
        const source = join(root, "source");
        mkdirSync(join(source, "bin"), {recursive: true});
        writeFileSync(
            join(source, "package.json"),
            `${JSON.stringify({name: "parax", version: "1.0.0"})}\n`,
        );
        symlinkSync(join(source, "bin"), join(root, "bin"));
        expect(isOwnedRuntimeRoot(root, "claude")).toBe(false);
    });

    test("publishes a validated canonical marker and preserves it after rejection", () => {
        const root = temporaryRoot("parax-platform-host-install-writer-");
        const home = join(root, "home");
        const source = join(root, "source");
        const runner = join(root, "write-platform-host-install.ts");
        mkdirSync(source, {recursive: true});
        writeFileSync(
            join(source, "package.json"),
            `${JSON.stringify({name: "parax-skills", version: "1.0.0"})}\n`,
        );
        writeFileSync(runner, `
import {mkdirSync} from "node:fs";
import {getHostConfig} from ${JSON.stringify(join(ROOT, "hosts", "index.ts"))};
import {
    runtimeRoot,
    writeRuntimeOwnership,
} from ${JSON.stringify(join(ROOT, "lib", "platform", "host-install.ts"))};
const sourceRoot = process.argv[2];
const host = getHostConfig("claude");
mkdirSync(runtimeRoot(host), {recursive: true});
writeRuntimeOwnership(host, sourceRoot, {method: "git", source: sourceRoot});
`);
        const env = {HOME: home, USERPROFILE: home, TMPDIR: root};
        const first = Bun.spawnSync([process.execPath, runner, source], {
            cwd: root,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        const decoder = new TextDecoder();
        expect(first.exitCode, decoder.decode(first.stderr)).toBe(0);
        const markerPath = join(home, ".parax/runtimes/claude/.parax-owned.json");
        const before = readFileSync(markerPath, "utf8");
        expect(JSON.parse(before)).toEqual({
            package: "parax-skills",
            version: "1.0.0",
            host: "claude",
            installation: {method: "git", source},
        });

        writeFileSync(
            join(source, "package.json"),
            `${JSON.stringify({name: "parax-skills", version: "bad version"})}\n`,
        );
        const rejected = Bun.spawnSync([process.execPath, runner, source], {
            cwd: root,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(rejected.exitCode).not.toBe(0);
        expect(decoder.decode(rejected.stderr)).toContain("invalid ParaX runtime ownership marker");
        expect(readFileSync(markerPath, "utf8")).toBe(before);
    });
});
