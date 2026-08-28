/**
 * @fileoverview 验证真实代理运行器的隔离环境和 Bash 沙箱接线
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    buildClaudeCliArgs,
    buildClaudeSandboxSettings,
    runSkill,
} from "./helpers/session-runner.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {
    buildHermeticEnv,
    getHermeticDirs,
} from "./helpers/hermetic-env.ts";

const ROOT = join(import.meta.dir, "..");

// 当前支持的 Claude CLI 与 Agent SDK 运行器
const RUNNERS = [
    "test/helpers/session-runner.ts",
    "test/helpers/agent-sdk-runner.ts",
] as const;

/**
 * 读取仓库内文件
 * @param relativePath 仓库内路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

describe("hermetic runner wiring", () => {
    test("builds each runner environment through hermeticChildEnv", () => {
        for (const relativePath of RUNNERS) {
            const source = read(relativePath);
            expect(source.includes("hermeticChildEnv("), `${relativePath} does not call hermeticChildEnv`)
                .toBe(true);
            expect(source.includes("hermetic-env.ts"), `${relativePath} does not import hermetic-env`)
                .toBe(true);
        }
    });

    test("does not spread process.env into runner child environments", () => {
        for (const relativePath of RUNNERS) {
            const offenders = read(relativePath).split("\n")
                .map((line, index) => ({line, number: index + 1}))
                .filter(({line}) => line.includes("...process.env"))
                .map(({number}) => number);
            expect(
                offenders,
                `${relativePath} spreads process.env at lines ${offenders.join(", ")}`,
            ).toEqual([]);
        }
    });

    test("pins every environment variable that carries isolation", () => {
        const source = read("test/helpers/hermetic-env.ts");
        for (const key of ["HOME:", "CLAUDE_CONFIG_DIR:", "PARAX_STATE_ROOT:"]) {
            expect(source.includes(key), `hermeticChildEnv no longer pins ${key}`).toBe(true);
        }
    });

    test("keeps isolation variables out of the pass-through allowlist", () => {
        const source = read("test/helpers/hermetic-env.ts");
        const block = source.slice(source.indexOf("ALLOW_EXACT"), source.indexOf("ALLOW_PREFIXES"));
        for (const key of ["HOME", "CLAUDE_CONFIG_DIR", "PARAX_STATE_ROOT", "PARAX_ROOT"]) {
            expect(new RegExp(`"${key}"`).test(block), `${key} appears in ALLOW_EXACT`)
                .toBe(false);
        }
    });

    test("keeps credential-free mode isolated from operator credentials", () => {
        const dirs = getHermeticDirs("none");
        expect(existsSync(join(dirs.configDir, ".credentials.json"))).toBe(false);
        const env = buildHermeticEnv({
            ANTHROPIC_API_KEY: "operator-key",
            ANTHROPIC_AUTH_TOKEN: "operator-token",
            ANTHROPIC_BASE_URL: "http://operator.invalid",
            PATH: "/usr/bin",
        }, {}, {
            ANTHROPIC_API_KEY: "fake-probe-key",
            ANTHROPIC_BASE_URL: "http://127.0.0.1:12345",
        }, {credentials: "none"});
        expect(env.ANTHROPIC_API_KEY).toBe("fake-probe-key");
        expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
        expect(env.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:12345");
    });

    test("uses separate configuration roots for operator and credential-free modes", () => {
        expect(getHermeticDirs("operator").configDir)
            .not.toBe(getHermeticDirs("none").configDir);
    });

    test("does not pass operator environments through runner overrides", () => {
        const runnerCall = /\b(runSkill|captureFirstAuq)\s*\(/;
        const directSpawn = /\b(spawnSync|spawn|execSync|Bun\.spawn|Bun\.spawnSync)\s*\(/;
        const offenders: string[] = [];
        for (const name of readdirSync(join(ROOT, "test"))) {
            if (!name.endsWith(".test.ts") || name === "hermetic-wiring.test.ts") {
                continue;
            }
            const lines = read(`test/${name}`).split("\n");
            for (let index = 0; index < lines.length; index++) {
                if (!/env:\s*(\{\s*\.\.\.\s*process\.env|process\.env\b(?!\.))/.test(lines[index]!)) {
                    continue;
                }
                // 最近的调用决定该环境属于运行器还是测试自身的子进程
                for (let previous = index; previous >= Math.max(0, index - 25); previous--) {
                    if (directSpawn.test(lines[previous]!)) {
                        break;
                    }
                    if (runnerCall.test(lines[previous]!)) {
                        offenders.push(`test/${name}:${index + 1}`);
                        break;
                    }
                }
            }
        }
        expect(offenders, `Runner calls inherit operator environments: ${offenders.join(", ")}`)
            .toEqual([]);
    });

    test("extracts only the requested generated Skill body for focused E2E fixtures", () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "qa",
            skillStartHeading: "## Shared QA Baseline",
            skillAppendPaths: ["skills/qa/sections/intake.md"],
            tmpPrefix: "parax-e2e-focused-skill-",
        });
        try {
            const skill = readFileSync(fx.skillPath, "utf8");
            expect(skill).toMatch(/^---\n[\s\S]*?\n---\n/);
            expect(skill).not.toContain("## Preamble (run first)");
            expect(skill).toContain("## Shared QA Baseline");
            expect(skill).toContain("<!-- Source excerpt: skills/qa/sections/intake.md -->");
            expect(skill).toContain("## Exact intake and run identity");
            expect(skill.split("\n").length).toBeLessThan(300);
        } finally {
            fx.cleanup();
        }
    });
});

describe("Claude Code Bash sandbox contract", () => {

    test("allows only explicit write roots and denies network access", () => {
        const fixture = join(tmpdir(), "fixture");
        const bare = join(tmpdir(), "fixture-remote.git");
        const fakeGh = join(tmpdir(), "fixture-harness", "bin", "gh");
        expect(buildClaudeSandboxSettings({
            allowWrite: [fixture, bare],
            denyWrite: [fakeGh],
        })).toEqual({
            sandbox: {
                enabled: true,
                autoAllowBashIfSandboxed: false,
                allowUnsandboxedCommands: false,
                failIfUnavailable: true,
                filesystem: {
                    allowWrite: [fixture, bare],
                    denyWrite: [fakeGh],
                },
                network: {
                    allowedDomains: [],
                    deniedDomains: ["*"],
                    strictAllowlist: true,
                    allowUnixSockets: [],
                    allowAllUnixSockets: false,
                    allowLocalBinding: false,
                },
            },
        });
    });

    test("rejects relative sandbox paths", () => {
        expect(() => buildClaudeSandboxSettings({allowWrite: ["../outside"]}))
            .toThrow("sandbox paths must be absolute: ../outside");
        expect(() => buildClaudeSandboxSettings({allowWrite: [tmpdir()], denyWrite: ["bin/gh"]}))
            .toThrow("sandbox paths must be absolute: bin/gh");
    });

    test("narrows tools and keeps disallowed tools last", () => {
        const args = buildClaudeCliArgs(
            "fixture-model",
            7,
            ["Read", "Bash", "Agent"],
            ["WebSearch", "WebFetch"],
            "/tmp/settings.json",
            ["Read", "Bash", "Agent"],
        );
        expect(args.slice(args.indexOf("--settings"), args.indexOf("--allowed-tools")))
            .toEqual([
                "--settings", "/tmp/settings.json",
                "--tools", "Read,Bash,Agent",
            ]);
        expect(args).not.toContain("Write");
        expect(args).not.toContain("Edit");
        expect(args.slice(-3)).toEqual(["--disallowedTools", "WebSearch", "WebFetch"]);
    });

    test("passes each explicit plugin directory to Claude CLI", () => {
        const args = buildClaudeCliArgs(
            undefined,
            7,
            ["Read", "Skill"],
            [],
            undefined,
            ["Read", "Skill"],
            undefined,
            ["/tmp/plugin-a", "/tmp/plugin-b"],
        );
        expect(args.slice(args.indexOf("--plugin-dir"), args.indexOf("--allowed-tools")))
            .toEqual([
                "--plugin-dir", "/tmp/plugin-a",
                "--plugin-dir", "/tmp/plugin-b",
            ]);
    });

    test("places plan mode before variable tool arguments without a sandbox", () => {
        const args = buildClaudeCliArgs(
            "fixture-model",
            7,
            ["Read", "Bash", "Agent"],
            ["WebSearch"],
            undefined,
            ["Read", "Bash", "Agent"],
            "plan",
        );
        expect(args.slice(args.indexOf("--permission-mode"), args.indexOf("--tools")))
            .toEqual(["--permission-mode", "plan"]);
        expect(args).not.toContain("--settings");
        expect(args.slice(-2)).toEqual(["--disallowedTools", "WebSearch"]);
    });

    test("omits settings for existing calls without a sandbox", () => {
        expect(buildClaudeCliArgs("fixture-model", 7, ["Read"], [], undefined))
            .not.toContain("--settings");
    });

    test("passes a model only for an explicit override", () => {
        const inherited = buildClaudeCliArgs(undefined, 7, ["Read"], []);
        expect(inherited).not.toContain("--model");

        const overridden = buildClaudeCliArgs("fixture-override-model", 7, ["Read"], []);
        const modelIndex = overridden.indexOf("--model");
        expect(overridden.slice(modelIndex, modelIndex + 2))
            .toEqual(["--model", "fixture-override-model"]);
    });

    test("keeps prompts in memory and removes each temporary settings directory", () => {
        const source = read("test/helpers/session-runner.ts");
        expect(source).toContain("mkdtempSync(join(tmpdir(), `.parax-run-${process.pid}-`))");
        expect(source).not.toContain('const promptFile = join(runDir, "prompt.txt")');
        expect(source).toContain("stdin: new Blob([prompt])");
        expect(source).toContain('["claude", ...args]');
        expect(source).toContain('join(runDir, "settings.json")');
        expect(source).toContain("rmSync(runDir, {recursive: true, force: true})");
    });

    test("removes the run directory when settings construction fails", async () => {
        const prefix = `.parax-run-${process.pid}-`;
        const before = readdirSync(tmpdir()).filter((name) => name.startsWith(prefix)).sort();
        await expect(runSkill({
            prompt: "must not reach claude",
            workingDirectory: ROOT,
            runtimeRoot: ROOT,
            model: "fixture-model",
            sandbox: {allowWrite: ["relative-path-must-fail"]},
        })).rejects.toThrow("sandbox paths must be absolute: relative-path-must-fail");
        const after = readdirSync(tmpdir()).filter((name) => name.startsWith(prefix)).sort();
        expect(after).toEqual(before);
    });
});
