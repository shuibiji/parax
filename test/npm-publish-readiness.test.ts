/**
 * @fileoverview 验证正式版本格式和 npm 发布包的完整性
 *
 * Tier: gate. Cost: free. Method: real npm publish dry-run in an isolated HOME.
 */
import {expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {VERSION_RE} from "../bin/parax-version-bump.ts";
import {
    bumpVersion,
    parseNextVersionArgv,
    parseVersion,
} from "../bin/parax-next-version.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");

test("release versions use three-part SemVer without a micro bump", () => {
    expect(VERSION_RE.test("1.2.3")).toBe(true);
    expect(VERSION_RE.test("1.2.3.4")).toBe(false);
    expect(parseVersion("1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion("1.2.3.4")).toBeNull();
    expect(bumpVersion([1, 2, 3], "patch")).toEqual([1, 2, 4]);
    expect(parseNextVersionArgv(["--bump", "micro"]).ok).toBe(false);
});

test("the package version matches VERSION and passes npm publish dry-run", () => {
    const sandbox = mkdtempSync(join(tmpdir(), "parax-npm-publish-"));
    const home = join(sandbox, "home");
    const cache = join(sandbox, "npm-cache");
    mkdirSync(home, {recursive: true});
    const env = lifecycleEnvironment(sandbox, {
        HOME: home,
        npm_config_cache: cache,
    });
    try {
        const metadata = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            name: string;
            version: string;
        };
        const version = readFileSync(join(ROOT, "VERSION"), "utf8").trim();
        expect(metadata.version).toBe(version);
        expect(metadata.version).toMatch(/^\d+\.\d+\.\d+$/);

        const result = spawnSync(
            "npm",
            ["publish", "--dry-run", "--ignore-scripts", "--json"],
            {
                cwd: ROOT,
                encoding: "utf8",
                timeout: 120_000,
                env: {...process.env, ...env},
            },
        );
        expect(result.status, result.stderr).toBe(0);
        const packed = JSON.parse(result.stdout) as {
            name: string;
            version: string;
            files: Array<{path: string}>;
        };
        expect(packed.name).toBe(metadata.name);
        expect(packed.version).toBe(metadata.version);
        const files = packed.files.map((file) => file.path);
        expect(files).toContain("bin/parax.ts");
        expect(files).toContain("setup");
        expect(files).toContain("setup.ps1");
        expect(files).toContain("setup.ts");
        expect(files).toContain("skills/ship/SKILL.md");
    } finally {
        rmSync(sandbox, {recursive: true, force: true});
    }
}, 150_000);
