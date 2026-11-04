/**
 * @fileoverview 验证 Codex 适配器的进程参数和默认运行时路径
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";
import {runCodexAdapter} from "./helpers/codex-real.ts";

const REPO = join(import.meta.dir, "..");

describe("Codex adapter process arguments", () => {
    test("run mode uses the read-only sandbox and repository root", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-codex-argv-"));
        try {
            const codexHome = join(home, ".codex");
            mkdirSync(codexHome, {recursive: true});
            writeFileSync(join(codexHome, "auth.json"), "{}\n");

            const fakeBin = join(home, ".fake-bin");
            mkdirSync(fakeBin, {recursive: true});
            const argvLog = join(home, "argv.log");
            writeFileSync(
                join(fakeBin, "codex"),
                "#!/bin/sh\n" +
                `for a in "$@"; do printf '%s\\n' "$a" >> ${JSON.stringify(argvLog)}; done\n` +
                'if [ "$1" = "--version" ]; then echo "codex-fake 0.0.0"; exit 0; fi\n' +
                "exit 0\n",
            );
            chmodSync(join(fakeBin, "codex"), 0o755);

            const repo = join(home, "repo");
            mkdirSync(repo, {recursive: true});
            const initialized = spawnSync("git", ["init", "-q", "-b", "main"], {cwd: repo, encoding: "utf8"});
            expect(initialized.status, initialized.stderr).toBe(0);
            runCodexAdapter(
                REPO,
                repo,
                {
                    HOME: home,
                    CODEX_HOME: codexHome,
                    PATH: `${fakeBin}${delimiter}${process.env["PATH"] ?? ""}`,
                },
                ["run", "consult", "low"],
                "irrelevant",
            );

            expect(existsSync(argvLog), "fake Codex was not started").toBe(true);
            const argv = readFileSync(argvLog, "utf8")
                .split("\n")
                .filter(Boolean);
            expect(argv).toContain("-s");
            expect(argv[argv.indexOf("-s") + 1]).toBe("read-only");
            expect(argv).toContain("exec");
            expect(argv).toContain("--json");
            expect(argv).not.toContain("model_provider");
            expect(argv[argv.indexOf("-C") + 1]).toBe(repo);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("the generated default runtime path matches the standard installation layout", () => {
        const outputRoot = mkdtempSync(join(tmpdir(), "parax-codex-build-"));
        const home = mkdtempSync(join(tmpdir(), "parax-codex-default-path-"));
        try {
            const build = spawnSync("bun", ["scripts/gen-skill-docs.ts"], {
                cwd: REPO,
                env: {
                    ...process.env,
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

            expect(existsSync(join(outputRoot, ".agents", "skills", "parax-codex"))).toBe(false);

            const runtimeRoot = join(home, ".codex", "parax");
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
