/**
 * @fileoverview 验证命令行入口导入时保持静默，并核对配置和 Git 模块的公开接口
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

    test("importing the evidence, monitor and main CLIs produces no output and exposes no exports", () => {
        for (const entry of ["./bin/parax-evidence.ts", "./bin/parax-monitor.ts", "./bin/parax.ts"]) {
            const process = Bun.spawnSync(
                [
                    "bun",
                    "-e",
                    `const m = await import("${entry}"); process.stdout.write("EXPORTS:" + Object.keys(m).join(","));`,
                ],
                {cwd: ROOT, stdout: "pipe", stderr: "pipe"},
            );
            expect(process.exitCode, entry).toBe(0);
            expect(process.stdout.toString(), entry).toBe("EXPORTS:");
            expect(process.stderr.toString(), entry).toBe("");
        }
    });

    test("settings and git-repo export the state root and public slug functions", () => {
        const process = Bun.spawnSync(
            [
                "bun",
                "-e",
                `const m = await import("./lib/config/settings.ts");
                const {sanitizeBranch} = await import("./lib/git-repo.ts");
                process.stdout.write(JSON.stringify([
                    typeof m.paraxStateRoot, typeof m.assertAbsoluteStateRoot, typeof m.deriveSlug,
                    typeof sanitizeBranch, typeof m.slugCacheKey, typeof m.slugify,
                ]));`,
            ],
            {cwd: ROOT, stdout: "pipe", stderr: "pipe"},
        );
        expect(process.exitCode).toBe(0);
        expect(JSON.parse(process.stdout.toString())).toEqual([
            "function", "function", "function", "function", "function", "function",
        ]);
    });
});
