/**
 * @fileoverview 验证 parax-slug 作为模块导入时不会执行 CLI 入口
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

describe("parax-slug import safety", () => {
    test("import emits only export names without CLI slug output", () => {
        const process = Bun.spawnSync(
            [
                "bun",
                "-e",
                'const m = await import("./bin/parax-slug.ts"); process.stdout.write("EXPORTS:" + Object.keys(m).sort().join(","));',
            ],
            {cwd: ROOT, stdout: "pipe", stderr: "pipe"},
        );
        expect(process.exitCode).toBe(0);
        expect(process.stdout.toString())
            .toBe("EXPORTS:DATA_ROOT,assertAbsoluteStateRoot,deriveSlug,projectDir,sanitizeBranch,slugCacheKey,slugify");
    });

    test("exports deriveSlug as a function", () => {
        const process = Bun.spawnSync(
            [
                "bun",
                "-e",
                'const {deriveSlug} = await import("./bin/parax-slug.ts"); process.stdout.write(typeof deriveSlug);',
            ],
            {cwd: ROOT, stdout: "pipe", stderr: "ignore"},
        );
        expect(process.stdout.toString()).toBe("function");
    });
});
