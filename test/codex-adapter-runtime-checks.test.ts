/**
 * @fileoverview 验证 Codex 宿主生成后的默认运行时路径
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const REPO = join(import.meta.dir, "..");

describe("Codex host runtime layout", () => {
    test("the generated default runtime path matches the standard installation layout", () => {
        const outputRoot = mkdtempSync(join(tmpdir(), "parax-codex-build-"));
        const home = mkdtempSync(join(tmpdir(), "parax-codex-default-path-"));
        try {
            const build = spawnSync("bun", ["scripts/gen-skill-docs.ts"], {
                cwd: REPO,
                env: {
                    PATH: process.env.PATH, HOME: home, TMPDIR: home,
                    PARAX_GENERATED_ROOT: outputRoot,
                    PARAX_HOST: "codex",
                },
                encoding: "utf8",
                timeout: 120_000,
            });
            expect(
                build.status,
                `Codex host build failed: ${(build.stderr ?? "").slice(0, 400)}`,
            ).toBe(0);

            const review = join(outputRoot, ".agents", "skills", "parax-codex", "SKILL.md");
            expect(existsSync(review)).toBe(true);
            expect(readFileSync(review, "utf8")).toContain('parax-agent.ts" --host codex preflight');

            const runtimeRoot = join(home, ".parax", "runtimes", "codex");
            mkdirSync(runtimeRoot, {recursive: true});
            symlinkSync(join(REPO, "bin"), join(runtimeRoot, "bin"));

            const artifact = readFileSync(
                join(outputRoot, ".agents", "skills", "parax-learn", "SKILL.md"),
                "utf8",
            );
            const defaultExpr = artifact.match(
                /\$\{PARAX_ROOT:-[^}]+\}/,
            )?.[0];
            expect(defaultExpr).toBeTruthy();
            const probe = spawnSync(
                "sh",
                ["-c", `test -d "${defaultExpr}/bin"`],
                {
                    env: {
                        HOME: home,
                        PATH: process.env["PATH"] ?? "/usr/bin:/bin",
                    },
                    timeout: 20_000,
                },
            );
            expect(
                probe.status,
                `generated default path does not resolve bin/: ${defaultExpr}`,
            ).toBe(0);
        } finally {
            rmSync(outputRoot, {recursive: true, force: true});
            rmSync(home, {recursive: true, force: true});
        }
    }, 180_000);
});
