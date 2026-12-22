/**
 * @fileoverview 验证项目代号命令导入时保持静默，相关接口由配置模块提供
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

describe("parax-slug import safety", () => {
    test("importing the CLI produces no output and exposes no exports", () => {
        const process = Bun.spawnSync(
            [
                "bun",
                "-e",
                'const m = await import("./bin/parax-slug.ts"); process.stdout.write("EXPORTS:" + Object.keys(m).join(","));',
            ],
            {cwd: ROOT, stdout: "pipe", stderr: "pipe"},
        );
        expect(process.exitCode).toBe(0);
        expect(process.stdout.toString()).toBe("EXPORTS:");
        expect(process.stderr.toString()).toBe("");
    });

    test("settings exports the default data root and all six slug functions", () => {
        const process = Bun.spawnSync(
            [
                "bun",
                "-e",
                `const m = await import("./lib/config/settings.ts");
                process.stdout.write(JSON.stringify([
                    m.DATA_ROOT, typeof m.assertAbsoluteStateRoot, typeof m.deriveSlug, typeof m.projectDir,
                    typeof m.sanitizeBranch, typeof m.slugCacheKey, typeof m.slugify,
                ]));`,
            ],
            {cwd: ROOT, stdout: "pipe", stderr: "pipe"},
        );
        expect(process.exitCode).toBe(0);
        expect(JSON.parse(process.stdout.toString())).toEqual([
            "~/.parax", "function", "function", "function", "function", "function", "function",
        ]);
    });
});
