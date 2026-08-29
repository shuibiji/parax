/**
 * @fileoverview 验证 Pretext 浏览器资产的固定依赖和可重现构建
 */
import {afterEach, describe, expect, test} from "bun:test";
import {createHash} from "node:crypto";
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    PRETEXT_ASSET_SHA256,
    PRETEXT_LICENSE_SHA256,
    PRETEXT_NPM_INTEGRITY,
    PRETEXT_VERSION,
    buildPretextAssets,
} from "../scripts/build-pretext.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];
/**
 * 计算内容的 SHA-256
 * @param value 文本或二进制内容
 * @returns 十六进制摘要
 */
const hash = (value: string | Buffer): string => {
    return createHash("sha256").update(value).digest("hex");
};

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Pretext deterministic asset", () => {
    test("pins the audited package, builder, integrity, and published asset directory", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            files: string[];
            scripts: Record<string, string>;
            dependencies: Record<string, string>;
            devDependencies: Record<string, string>;
        };
        expect(pkg.dependencies["@chenglou/pretext"]).toBe(PRETEXT_VERSION);
        expect(pkg.devDependencies["esbuild"]).toBe("0.28.2");
        expect(pkg.dependencies["playwright"]).toBe("1.62.1");
        expect(pkg.files).toContain("assets/");
        expect(pkg.scripts["build"]).toMatch(/^bun scripts\/build-pretext\.ts && /);
        expect(pkg.scripts["skill:check"]).toMatch(/^bun scripts\/build-pretext\.ts --check && /);

        const lock = readFileSync(join(ROOT, "bun.lock"), "utf8");
        expect(lock).toContain(`"@chenglou/pretext": ["@chenglou/pretext@${PRETEXT_VERSION}"`);
        expect(lock).toContain(PRETEXT_NPM_INTEGRITY);
        expect(lock).toContain('"esbuild": ["esbuild@0.28.2"');
    });

    test("rebuilds byte-identical licensed browser globals", async () => {
        const root = mkdtempSync(join(tmpdir(), "parax-pretext-build-"));
        roots.push(root);
        const assetsRoot = join(root, "pretext");
        const first = await buildPretextAssets({repoRoot: ROOT, assetsRoot});
        expect(first.jsPath).toBe(join(assetsRoot, "pretext.js"));
        expect(first.licensePath).toBe(join(assetsRoot, "LICENSE"));
        expect(readdirSync(assetsRoot).sort()).toEqual(["LICENSE", "pretext.js"]);
        const firstJs = readFileSync(first.jsPath);
        const firstLicense = readFileSync(first.licensePath);
        expect(firstJs.byteLength).toBe(51_251);
        expect(hash(firstJs)).toBe(PRETEXT_ASSET_SHA256);
        expect(hash(firstLicense)).toBe(PRETEXT_LICENSE_SHA256);
        expect(firstJs.toString("utf8")).toMatch(/^\/\*!\n \* @chenglou\/pretext 0\.0\.8/);
        expect(firstJs.toString("utf8")).toContain("\nvar Pretext=");
        expect(firstJs.toString("utf8").endsWith("\n")).toBe(true);

        await buildPretextAssets({repoRoot: ROOT, assetsRoot});
        expect(readFileSync(first.jsPath)).toEqual(firstJs);
        expect(readFileSync(first.licensePath)).toEqual(firstLicense);
        await expect(buildPretextAssets({repoRoot: ROOT, assetsRoot, check: true})).resolves.toEqual(first);
    });

    test("check mode detects a changed asset without repairing it", async () => {
        const root = mkdtempSync(join(tmpdir(), "parax-pretext-check-"));
        roots.push(root);
        const assetsRoot = join(root, "pretext");
        const built = await buildPretextAssets({repoRoot: ROOT, assetsRoot});
        writeFileSync(built.jsPath, "mutated\n");
        await expect(buildPretextAssets({repoRoot: ROOT, assetsRoot, check: true}))
            .rejects.toThrow(/stale pretext asset/i);
        expect(readFileSync(built.jsPath, "utf8")).toBe("mutated\n");
    });
});
