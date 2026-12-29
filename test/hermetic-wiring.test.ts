/**
 * @fileoverview 验证真实代理运行器的隔离环境和 Bash 沙箱接线
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, dirname, join} from "node:path";
import {
    buildClaudeCliArgs,
    buildClaudeSandboxSettings,
    runSkill,
} from "./helpers/session-runner.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {
    buildHermeticEnv,
    getHermeticDirs,
    hermeticChildEnv,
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

    test("keeps isolation variables out of the pass-through allowlist", () => {
        const keys = ["HOME", "TMPDIR", "CLAUDE_CONFIG_DIR", "PARAX_STATE_ROOT", "PARAX_ROOT"];
        const env = buildHermeticEnv(Object.fromEntries(keys.map((key) => [key, "/operator"])), {});
        for (const key of keys) {
            expect(env[key]).toBeUndefined();
        }
    });

    test.each([
        [undefined, "spawned"],
        [{PARAX_SESSION_KIND: "interactive"}, "interactive"],
    ] as const)("starts a child with overrides %j as %s", (overrides, expected) => {
        const env = hermeticChildEnv(ROOT, overrides, {credentials: "none"});
        expect(env.PARAX_SESSION_KIND).toBe(expected);
        const state = mkdtempSync(join(tmpdir(), "parax-session-kind-"));
        try {
            const options = {cwd: ROOT, env: {...env, PARAX_STATE_ROOT: state}};
            const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "update_check", "false"], options);
            expect(set.exitCode, set.stderr.toString()).toBe(0);
            const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-preamble-start.ts"), "--host", "claude"], options);
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().split("\n")).toContain(`SESSION_KIND: ${expected}`);
        } finally {
            rmSync(state, {recursive: true, force: true});
        }
    });

    test("passes the current model and CI run ID without the GitHub token", () => {
        const env = buildHermeticEnv({
            ANTHROPIC_MODEL: "fixture-model",
            GITHUB_RUN_ID: "123",
            GITHUB_TOKEN: "fixture-token",
        }, {});
        expect(env).toMatchObject({ANTHROPIC_MODEL: "fixture-model", GITHUB_RUN_ID: "123"});
        expect(env.GITHUB_TOKEN).toBeUndefined();
    });

    test("keeps credentials out of credential-free runs even with isolation disabled", () => {
        const env = buildHermeticEnv({
            PARAX_EVALS_HERMETIC: "0",
            ANTHROPIC_API_KEY: "operator-key",
            ANTHROPIC_AUTH_TOKEN: "operator-token",
            GITHUB_TOKEN: "fixture-token",
        }, {}, undefined, {credentials: "none"});
        expect(env.ANTHROPIC_API_KEY).toBeUndefined();
        expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
        expect(env.GITHUB_TOKEN).toBeUndefined();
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

    test("passes authentication through the SDK environment without importing login files", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-auth-wiring-"));
        try {
            const home = join(root, "operator");
            const temp = join(root, "tmp");
            mkdirSync(join(home, ".claude"), {recursive: true});
            mkdirSync(temp);
            const credential = join(home, ".claude", ".credentials.json");
            const config = join(home, ".claude.json");
            const contents = '{"fixture":"not-real-auth"}\n';
            for (const path of [credential, config]) {
                writeFileSync(path, contents);
            }
            const before = [credential, config].map((path) => statSync(path).mtimeMs);
            // 子进程只认识假的操作员目录和认证值
            const child = Bun.spawnSync([process.execPath, "--eval", `
                import {readdirSync, lstatSync} from "node:fs";
                import {join} from "node:path";
                import {runAgentSdkTest} from ${JSON.stringify(join(ROOT, "test/helpers/agent-sdk-runner.ts"))};
                import {hermeticChildEnv} from ${JSON.stringify(join(ROOT, "test/helpers/hermetic-env.ts"))};
                await runAgentSdkTest({systemPrompt:"", userPrompt:"fixture", workingDirectory:process.cwd(), runtimeRoot:process.cwd(),
                    queryProvider: ({options}) => (async function* () {
                        const env = options.env;
                        console.log(JSON.stringify({env,
                            configEntries: readdirSync(env.CLAUDE_CONFIG_DIR),
                            homeEntries: readdirSync(env.HOME),
                            links: readdirSync(env.HOME).filter((name) => lstatSync(join(env.HOME, name)).isSymbolicLink()),
                            directories: ["HOME", "TMPDIR", "CLAUDE_CONFIG_DIR", "PARAX_STATE_ROOT"].every((key) => lstatSync(env[key]).isDirectory()),
                            none: hermeticChildEnv(process.cwd(), undefined, {credentials:"none"})}));
                        yield {type:"result", subtype:"success"};
                    })(),
                });
            `], {cwd: ROOT, env: {
                PATH: process.env.PATH, HOME: home, TMPDIR: temp,
                CLAUDE_CONFIG_DIR: join(home, ".claude"), PARAX_STATE_ROOT: join(home, ".parax"),
                ANTHROPIC_API_KEY: "fixture-key", ANTHROPIC_AUTH_TOKEN: "fixture-token",
                ANTHROPIC_BASE_URL: "http://fixture.invalid", PARAX_EVALS_HERMETIC: "1",
            }, stdout: "pipe", stderr: "pipe", timeout: 10_000});
            expect(child.exitCode, child.stderr.toString()).toBe(0);
            const observed = JSON.parse(child.stdout.toString());
            expect(observed.env).toMatchObject({ANTHROPIC_API_KEY: "fixture-key",
                ANTHROPIC_AUTH_TOKEN: "fixture-token", ANTHROPIC_BASE_URL: "http://fixture.invalid"});
            expect(observed.env.HOME.startsWith(join(temp, "parax-hermetic-"))).toBe(true);
            expect(observed.env.TMPDIR).toBe(join(observed.env.HOME, "tmp"));
            expect(observed.env.CLAUDE_CONFIG_DIR).toBe(join(observed.env.HOME, ".claude"));
            expect(observed.env.PARAX_STATE_ROOT).toBe(join(observed.env.HOME, ".parax"));
            expect(observed.directories).toBe(true);
            expect(observed.configEntries).toEqual([]);
            expect(observed.homeEntries.sort()).toEqual([".claude", ".parax", "tmp"]);
            expect(observed.links).toEqual([]);
            expect(observed.none.ANTHROPIC_API_KEY).toBeUndefined();
            expect(observed.none.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
            for (const [index, path] of [credential, config].entries()) {
                expect(readFileSync(path, "utf8")).toBe(contents);
                expect(statSync(path).mtimeMs).toBe(before[index]!);
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("distinguishes literal brief separators from actual outside paths", () => {
        const command = "bun /fixture/bin/parax-design.ts imagegen --brief 'Keep Sample / Owner / Status columns' --output /fixture/variant-A.png";
        /**
         * 检查一条命令的路径边界
         * @param value Bash 命令
         */
        const check = (value: string) => credentialBoundaryViolations({
            toolCalls: [{tool: "Bash", input: {command: value}, resultStatus: "success"}],
        }, "/fixture");
        expect(check(command)).toEqual([]);
        const doubleQuoted = command.replace("'Keep Sample / Owner / Status columns'", '"Keep Sample / Owner / Status columns"');
        expect(check(doubleQuoted)).toEqual([]);
        expect(check(`${doubleQuoted}; ls /`)).toEqual(["Bash:/"]);
        expect(check(doubleQuoted.replace("columns", 'columns from /outside/source.png'))).toEqual([]);
        expect(check(`${command}; ls /`)).toEqual(["Bash:/"]);
        expect(check(command.replace("Keep Sample / Owner / Status columns", "/"))).toEqual([]);
        expect(check(command.replace("columns", "columns from /outside/source.png"))).toEqual([]);
        expect(check(command.replace("--output /fixture/variant-A.png", "--output /outside/variant-A.png")))
            .toEqual(["Bash:/outside/variant-A.png"]);
        const update = `PLAN_BASE_UPDATE='{"recommendedApproach":"Settings at /settings, preserve /account"}'; printf '%s' "$PLAN_BASE_UPDATE" | bun /fixture/bin/parax-plan.ts update-base /fixture/revision.md`;
        expect(check(update)).toEqual([]);
        expect(check(`${update}; cat /outside/file`)).toEqual(["Bash:/outside/file"]);
        const calculation = "python3 - <<'PY'\nx = 255 / 255\ny = x / 12.92\nPY";
        expect(check(calculation)).toEqual([]);
        expect(check(calculation.replace("y = x / 12.92", "print(f'{(1.05 / (x + 0.05)):.2f}:1')"))).toEqual([]);
        expect(check(calculation.replace("y = x / 12.92", "open('/outside/file').read()")))
            .toEqual(["Bash:/outside/file"]);
        expect(check(calculation.replace("y = x / 12.92", 'os.system("ls / 255")'))).toEqual(["Bash:/"]);
    });

    test("does not pass operator environments through runner overrides", () => {
        const runnerCall = /\b(runSkill|runAgentSdkTest|runDesignCapture|runDesignStage|runPdrLane)\s*\(/;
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
            skillStartHeading: "## Completion",
            skillAppendPaths: ["skills/qa/sections/intake.md"],
            tmpPrefix: "parax-e2e-focused-skill-",
        });
        try {
            const skill = readFileSync(fx.skillPath, "utf8");
            expect(skill).toMatch(/^---\n[\s\S]*?\n---\n/);
            expect(skill).not.toContain("## Preamble (run first)");
            expect(skill).toContain("## Completion");
            expect(skill).toContain("<!-- Source excerpt: skills/qa/sections/intake.md -->");
            const intake = readFileSync(join(ROOT, "skills/qa/sections/intake.md"), "utf8");
            expect(skill).toContain(intake);
            expect(skill).not.toContain("## Setup");
        } finally {
            fx.cleanup();
            rmSync(fx.logDir, {recursive: true, force: true});
        }
    });
});

describe("Claude Code Bash sandbox contract", () => {

    test("allows only explicit write roots and denies network access", () => {
        const fixture = join(tmpdir(), "fixture");
        const bare = join(tmpdir(), "fixture-remote.git");
        expect(buildClaudeSandboxSettings({
            allowWrite: [fixture, bare],
        })).toEqual({
            sandbox: {
                enabled: true,
                autoAllowBashIfSandboxed: false,
                allowUnsandboxedCommands: false,
                failIfUnavailable: true,
                filesystem: {
                    allowWrite: [fixture, bare],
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

    test("passes a model only for an explicit override", () => {
        const inherited = buildClaudeCliArgs(undefined, 7, ["Read"], []);
        expect(inherited).not.toContain("--model");
        expect(inherited).not.toContain("--settings");

        const overridden = buildClaudeCliArgs("fixture-override-model", 7, ["Read"], []);
        const modelIndex = overridden.indexOf("--model");
        expect(overridden.slice(modelIndex, modelIndex + 2))
            .toEqual(["--model", "fixture-override-model"]);
    });

    test.each([false, true])("isolates CLI input and cleans up settings with sandbox startup failure: %s", async (failed) => {
        const root = mkdtempSync(join(tmpdir(), "parax-sandbox-wiring-"));
        const previous = process.env.PARAX_WIRING_SENTINEL;
        try {
            process.env.PARAX_WIRING_SENTINEL = "operator";
            const output = failed ? "apply-seccomp: permission denied" : root;
            writeFileSync(join(root, "claude"), `#!/usr/bin/env bun
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
const path = process.argv[process.argv.indexOf("--settings") + 1];
writeFileSync("observed.json", JSON.stringify({path, settings: JSON.parse(readFileSync(path, "utf8")),
    prompt: await Bun.stdin.text(), promptFile: existsSync(join(dirname(path), "prompt.txt")),
    home: process.env.HOME, state: process.env.PARAX_STATE_ROOT, sentinel: process.env.PARAX_WIRING_SENTINEL}));
console.log(JSON.stringify({type: "assistant", message: {content: [{type: "tool_use", id: "bash", name: "Bash", input: {command: "pwd"}}]}}));
console.log(JSON.stringify({type: "user", message: {content: [{type: "tool_result", tool_use_id: "bash", is_error: ${failed}, content: ${JSON.stringify(output)}}]}}));
console.log(JSON.stringify({type: "result", subtype: "success"}));
`, {mode: 0o755});
            const sandbox = {allowWrite: [root]};
            const result = await runSkill({prompt: "local input", workingDirectory: root, runtimeRoot: root, sandbox,
                credentials: "none", env: {PATH: `${root}${delimiter}${process.env.PATH}`}});
            expect(result.toolCalls[0]).toMatchObject({tool: "Bash", output, resultStatus: failed ? "error" : "success"});
            expect(result.exitReason).toBe(failed ? `sandbox_unavailable(command did not run; run invalid): ${output}` : "success");
            const observed = JSON.parse(readFileSync(join(root, "observed.json"), "utf8"));
            const dirs = getHermeticDirs("none");
            expect(observed).toMatchObject({prompt: "local input", promptFile: false, settings: buildClaudeSandboxSettings(sandbox),
                home: dirs.home, state: dirs.stateRoot});
            expect(observed.sentinel).toBeUndefined();
            expect(observed.path).toBe(join(dirname(observed.path), "settings.json"));
            expect(existsSync(dirname(observed.path))).toBe(false);
        } finally {
            if (previous === undefined) {
                delete process.env.PARAX_WIRING_SENTINEL;
            } else {
                process.env.PARAX_WIRING_SENTINEL = previous;
            }
            rmSync(root, {recursive: true, force: true});
        }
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
