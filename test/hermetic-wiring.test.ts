/**
 * @fileoverview 隔离接线的静态绊线。免费,不调 API。
 *
 * 移植自参考实现 test/hermetic-wiring.test.ts,断言换成 parax 真正依赖的那几条。
 *
 * ## 为什么要有这道
 *
 * 付费用例的正确性全压在隔离上:子进程的 HOME、CLAUDE_CONFIG_DIR、PARAX_STATE_ROOT
 * 都被换到临时目录。谁把 `hermeticChildEnv(...)` 改回 `{...process.env}`,隔离当场
 * 失效,而**没有任何测试会红**——评测结果会悄悄被操作者的真实配置污染,更糟的是
 * 子代理会直接写进操作者真实的 ~/.parax(这在本项目已经发生过一次,配置不可恢复)。
 *
 * 做法是读源码文本、对内容下断言,故意写得脆:改名字就必须回来看这里。
 *
 * ## 与参考实现的两处差异,都是实测定的
 *
 * 1. 那边断言 `--strict-mcp-config` 必须传且受 isHermeticEnabled() 控制。parax
 *    **不传这个标志**,因为不需要:实测同一个问题,隔离下子进程拿到 0 个 mcp__* 工具,
 *    非隔离下 12 个——换掉 CLAUDE_CONFIG_DIR 就已经把 MCP 挡在外面了。所以这里改成
 *    断言 parax 真正依赖的那三个变量确实被钉住。
 * 2. 那边列了 5 个运行器(pty/codex/gemini/sdk)。parax 只有 session-runner 一个,
 *    其余宿主没移植,不凭空列进来。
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
import {
    buildHermeticEnv,
    getHermeticDirs,
} from "./helpers/hermetic-env.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * parax 现有的运行器。两个:`claude -p` 子进程路径,与 Agent SDK 路径。
 * 参考实现列了 5 个(还有 pty/codex/gemini),那三个 parax 没移植,不凭空列。
 */
const RUNNERS = [
    "test/helpers/session-runner.ts",
    "test/helpers/agent-sdk-runner.ts",
] as const;

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

describe("隔离接线绊线（免费，静态）", () => {
    test("每个运行器都经 hermeticChildEnv() 造子进程环境", () => {
        for (const rel of RUNNERS) {
            const src = read(rel);
            expect(src.includes("hermeticChildEnv("), `${rel} 没调用 hermeticChildEnv`).toBe(true);
            expect(src.includes("hermetic-env.ts"), `${rel} 没引入 hermetic-env`).toBe(true);
        }
    });

    test("运行器不许把 process.env 整个摊进子进程环境", () => {
        // `...process.env` 出现在 env 对象里,就是隔离之前那个泄漏的原样。
        // hermetic-env.ts 自己读 process.env 是合法的(调用时快照),运行器不许摊。
        for (const rel of RUNNERS) {
            const offenders = read(rel).split("\n")
                .map((line, i) => ({line, n: i + 1}))
                .filter(({line}) => line.includes("...process.env"))
                .map((o) => o.n);
            expect(offenders, `${rel} 第 ${offenders.join(", ")} 行把 process.env 摊进了子进程环境`).toEqual([]);
        }
    });

    test("三个承载隔离的变量都被 hermeticChildEnv 钉住", () => {
        // 这三个是 parax 隔离的全部依据:HOME 挡住写死 ~/.parax 的那批 bin,
        // CLAUDE_CONFIG_DIR 挡住操作者的 CLAUDE.md 与 MCP,PARAX_STATE_ROOT 挡住
        // 认这个变量的那三个命令。少任何一个都是真实泄漏。
        const src = read("test/helpers/hermetic-env.ts");
        for (const key of ["HOME:", "CLAUDE_CONFIG_DIR:", "PARAX_STATE_ROOT:"]) {
            expect(src.includes(key), `hermeticChildEnv 不再钉 ${key}`).toBe(true);
        }
    });

    test("承载隔离的变量不许进白名单（进了就会被原样继承）", () => {
        // ALLOW_EXACT 里的名字是"原样透传"。把 HOME 或 CLAUDE_CONFIG_DIR 加进去,
        // 过滤这一步就把操作者的真值放行了——虽然后面 hermeticVars 会覆盖,
        // 但这个顺序一旦被调换就静默失守,不如在这里就禁掉。
        const src = read("test/helpers/hermetic-env.ts");
        const block = src.slice(src.indexOf("ALLOW_EXACT"), src.indexOf("ALLOW_PREFIXES"));
        for (const key of ["HOME", "CLAUDE_CONFIG_DIR", "PARAX_STATE_ROOT", "PARAX_ROOT"]) {
            expect(new RegExp(`"${key}"`).test(block), `${key} 出现在 ALLOW_EXACT 白名单里`).toBe(false);
        }
    });

    test("credential-free 模式不建 operator 软链，也不继承环境凭据", () => {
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

    test("operator 与 credential-free 模式不复用同一个配置根", () => {
        expect(getHermeticDirs("operator").configDir).not.toBe(getHermeticDirs("none").configDir);
    });

    test("没有用例把操作者环境当作运行器的 override 塞进去", () => {
        // overrides 是最后合并的,那是有意留的口子(单个用例钉 PARAX_SESSION_KIND 之类)。
        // 把 process.env 本身从这个口子塞进去,整套过滤就白做了。
        // 只管**运行器调用**:用例自己 spawnSync 跑 parax 的 bin 时带 ...process.env
        // 是测试进程自己的事,不是评测子进程,不算。
        const RUNNER_CALL = /\b(runSkill|captureFirstAuq)\s*\(/;
        const DIRECT_SPAWN = /\b(spawnSync|spawn|execSync|Bun\.spawn|Bun\.spawnSync)\s*\(/;
        const offenders: string[] = [];
        for (const name of readdirSync(join(ROOT, "test"))) {
            if (!name.endsWith(".test.ts") || name === "hermetic-wiring.test.ts") { continue; }
            const lines = read(`test/${name}`).split("\n");
            for (let i = 0; i < lines.length; i++) {
                if (!/env:\s*(\{\s*\.\.\.\s*process\.env|process\.env\b(?!\.))/.test(lines[i]!)) { continue; }
                // 往回找最近的一个调用:是运行器还是用例自己的 spawn
                for (let j = i; j >= Math.max(0, i - 25); j--) {
                    if (DIRECT_SPAWN.test(lines[j]!)) { break; }
                    if (RUNNER_CALL.test(lines[j]!)) { offenders.push(`test/${name}:${i + 1}`); break; }
                }
            }
        }
        expect(offenders, `这些调用把操作者环境送进了评测子进程:${offenders.join(", ")}`).toEqual([]);
    });
});

describe("Claude Code Bash sandbox 合同（免费，纯函数）", () => {
    test("只开放明确写目录，网络全拒绝，sandbox 缺依赖就拒绝启动", () => {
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

    test("相对路径当场拒绝，不能随 cwd 漂成另一个写边界", () => {
        expect(() => buildClaudeSandboxSettings({allowWrite: ["../outside"]}))
            .toThrow("sandbox paths must be absolute: ../outside");
        expect(() => buildClaudeSandboxSettings({allowWrite: [tmpdir()], denyWrite: ["bin/gh"]}))
            .toThrow("sandbox paths must be absolute: bin/gh");
    });

    test("--tools 真正收窄可用工具；--disallowedTools 保持绝对末尾", () => {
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

    test("显式插件目录逐个传给 Claude CLI", () => {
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

    test("plan mode 在变长工具参数之前接入，不启用 Bash sandbox", () => {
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

    test("不启用 sandbox 的既有调用不产生 --settings", () => {
        expect(buildClaudeCliArgs("fixture-model", 7, ["Read"], [], undefined))
            .not.toContain("--settings");
    });

    test("未指定模型不传 --model，显式覆盖才传", () => {
        const inherited = buildClaudeCliArgs(undefined, 7, ["Read"], []);
        expect(inherited).not.toContain("--model");

        const overridden = buildClaudeCliArgs("fixture-override-model", 7, ["Read"], []);
        const modelIndex = overridden.indexOf("--model");
        expect(overridden.slice(modelIndex, modelIndex + 2))
            .toEqual(["--model", "fixture-override-model"]);
    });

    test("prompt 不落盘，settings 按一次运行建随机目录并整棵清理", () => {
        const src = read("test/helpers/session-runner.ts");
        expect(src).toContain("mkdtempSync(join(tmpdir(), `.parax-run-${process.pid}-`))");
        expect(src).not.toContain('const promptFile = join(runDir, "prompt.txt")');
        expect(src).toContain("stdin: new Blob([prompt])");
        expect(src).toContain('["claude", ...args]');
        expect(src).toContain('join(runDir, "settings.json")');
        expect(src).toContain("rmSync(runDir, {recursive: true, force: true})");
    });

    test("settings 构造同步失败也清掉本次随机 runDir，不启动 claude", async () => {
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
