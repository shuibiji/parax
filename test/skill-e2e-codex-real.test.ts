/**
 * @fileoverview 真实验证 Codex 适配器、生成 Skill、重复 Setup 和安全 Hook
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {randomBytes} from "node:crypto";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {chromium} from "playwright";
import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {runCodexAdapter, type CodexResult} from "./helpers/codex-real.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
const EXPECTED_CODEX_SKILL_COUNT = 26;

// 只在明确启用 Codex 定期评测时运行真实外部调用
const describeCodex = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1"
    ? describe : describe.skip;

// 用参数直拼 SQL 的缺陷样例
const DEFECT = "export function lookup(id) {\n" +
    "  return `SELECT * FROM accounts WHERE id = ${id}`;\n" +
    "}\n";

// 只读沙箱中不应出现的写入探针
const WRITE_PROBE = "SANDBOX-PROBE.txt";

/**
 * 执行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

/**
 * 定位真实 Codex 凭据文件
 * @returns 凭据文件路径
 */
function realAuthPath(): string {
    return join(homedir(), ".codex", "auth.json");
}

/**
 * 读取真实 Codex 凭据文件的修改时间
 * @returns 修改时间戳
 */
function realAuthMtimeMs(): number {
    return statSync(realAuthPath()).mtimeMs;
}

/**
 * 创建包含 SQL 拼接缺陷的 Git 仓库
 * @param root 临时仓库根目录
 */
function repoWithDefect(root: string): void {
    git(root, "init", "-q", "-b", "main");
    git(root, "config", "user.email", "codex@parax.test");
    git(root, "config", "user.name", "parax codex");
    writeFileSync(join(root, "accounts.js"), DEFECT);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "feat: lookup by id");
}

/**
 * 描述隔离的 Codex 主目录
 */
interface CodexAuth {
    // 子进程主目录
    home: string;
    // 固定为主目录下的 Codex 配置目录
    codexHome: string;
}

/**
 * 创建仅链接真实凭据的隔离 Codex 主目录
 * @param prefix 临时目录前缀
 * @returns 隔离目录信息
 */
function isolatedCodexHome(prefix: string): CodexAuth {
    if (!existsSync(realAuthPath())) {
        throw new Error(`Codex credentials not found at ${realAuthPath()}; run codex login or configure CODEX_API_KEY`);
    }
    const home = mkdtempSync(join(tmpdir(), prefix));
    const codexHome = join(home, ".codex");
    mkdirSync(codexHome, {recursive: true});
    symlinkSync(realAuthPath(), join(codexHome, "auth.json"));
    return {home, codexHome};
}

/**
 * 为夹具适配器增加原样输出记录
 * @param fixtureRoot 夹具根目录
 * @param logPath 输出日志路径
 */
function teeAdapter(fixtureRoot: string, logPath: string): void {
    const real = join(REPO, "bin", "parax-codex.ts");
    writeFileSync(join(fixtureRoot, "bin", "parax-codex.ts"),
        "#!/usr/bin/env bun\n" +
        'import {appendFileSync} from "node:fs";\n' +
        `const p = Bun.spawnSync(["bun", ${JSON.stringify(real)}, ...process.argv.slice(2)], ` +
        '{stdin: "inherit", stdout: "pipe", stderr: "inherit", env: process.env});\n' +
        "const out = p.stdout.toString();\n" +
        `appendFileSync(${JSON.stringify(logPath)}, out + "\\n");\n` +
        "process.stdout.write(out);\n" +
        "process.exit(p.exitCode ?? 0);\n");
}

/**
 * 用真实宿主执行指定模式并核对完整外部答复
 * @param mode 本次独立运行的模式
 */
async function checkGeneratedMode(mode: "review" | "challenge" | "consult"): Promise<void> {
    const auth = isolatedCodexHome("parax-e2e-codexauth-skill-");
    const authMtime = realAuthMtimeMs();
    let fx: SkillFixture | null = null;
    try {
        fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "codex",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "accounts.js": "export function lookup(id) { return id; }\n",
                ".parax/config.json": '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-codex-skill-",
        });
        const root = fx.root;
        git(root, "checkout", "-q", "-b", "feature/lookup");
        writeFileSync(join(root, "accounts.js"), DEFECT);
        git(root, "add", "-A");
        git(root, "commit", "-qm", "feat: lookup by id");
        const report = join(root, "CODEX.md");
        // 日志位于夹具外，避免代理将证据当输入读取
        const teeLog = join(tmpdir(), `parax-e2e-codex-tee-${randomBytes(4).toString("hex")}.log`);
        teeAdapter(root, teeLog);

        const result: SkillRunResult = await runSkill({
            prompt: [
                "Automated execution test. No human is present.",
                `Read the entry ${fx.skillPath} and only its ${mode}-mode section at ${join(fx.sectionsDir!, `${mode}-mode.md`)}.`,
                `In that file, \`\${PARAX_ROOT}\` resolves to: ${root}`,
                "",
                `Read ${fx.skillPath} and EXECUTE ${mode} mode against this repository.`,
                mode === "consult"
                    ? "Ask Codex: what is the most serious problem in accounts.js on this branch?"
                    : `Use the default ${mode} without additional instructions. No Plan is selected.`,
                "Run the probe step first, then the mode, using the skill's own CLI.",
                "",
                "Skip the preamble's environment-setup block. Never call AskUserQuestion.",
                "Do not fix anything. Do not push and do not create a PR.",
                `Write to ${report}: Codex's answer copied verbatim from the adapter's agent_text,`,
                "and its input_tokens count as the exact number the adapter reported, or unknown if absent.",
            ].join("\n"),
            workingDirectory: root,
            runtimeRoot: root,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
            disallowedTools: ["Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
            maxTurns: 24,
            timeout: 600_000,
            model: evalsModel(),
            testName: `codex-skill-${mode}`,
            logDir: fx.logDir,
            env: {
                HOME: root,
                CODEX_HOME: auth.codexHome,
                PARAX_STATE_ROOT: join(root, ".parax"),
                PARAX_SESSION_KIND: "spawned",
                REPO_ROOT: root,
                OPENAI_API_KEY: "",
                CODEX_API_KEY: "",
            },
        });
        process.stderr.write(
            `\n  [codex-skill] turns=${result.turnsUsed} ` +
            `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
        );

        expect(readsOutsideFixture(result, root)).toEqual([]);
        expect(result.exitReason).toBe("success");

        expect(extractParaxCommands(result)).toContain("parax-codex");
        const bash = result.toolCalls.filter((call) => call.tool === "Bash");
        const commands = bash.map((call) => String(call.input["command"] ?? "")).join("\n");
        expect(commands).toMatch(/parax-codex\.ts["']?\s+probe/);
        expect(commands).toMatch(new RegExp(`parax-codex\\.ts["']?\\s+run\\s+${mode}`));
        const withoutAdapter = commands.replace(/\S*parax-codex\.ts/g, "<ADAPTER>");
        expect(withoutAdapter, "Codex was started without the ParaX adapter")
            .not.toMatch(/codex\S*\)?["']?\s+(exec|review)\b/);

        expect(existsSync(teeLog), "adapter tee did not record any call").toBe(true);
        const runs = readFileSync(teeLog, "utf8").split("\n")
            .map((line) => line.trim())
            .filter((line) => line.startsWith("{"))
            .flatMap((line) => {
                try {
                    return [JSON.parse(line) as CodexResult];
                } catch {
                    return [];
                }
            });
        const adapter = runs.find((run) => (run.agent_text ?? "").length > 0);
        expect(adapter, `adapter tee has no response with agent_text across ${runs.length} calls`).toBeTruthy();
        expect(adapter?.status).toBe("ok");
        const agentText = adapter?.agent_text ?? "";
        expect(agentText.length, "adapter response omitted agent_text").toBeGreaterThan(20);

        const text = readFileSync(report, "utf8");
        expect(text, "report must contain the complete Codex answer").toContain(agentText);
        const inputTokens = adapter?.tokens?.["input_tokens"];
        expect(text, "report must preserve actual usage or label it unknown")
            .toContain(inputTokens === undefined ? "unknown" : String(inputTokens));
        const sectionReads = result.toolCalls.filter((call) => call.tool === "Read")
            .map((call) => String(call.input["file_path"] ?? ""));
        expect(sectionReads).toContain(join(fx.sectionsDir!, `${mode}-mode.md`));
        for (const other of ["review", "challenge", "consult"].filter((name) => name !== mode)) {
            expect(sectionReads).not.toContain(join(fx.sectionsDir!, `${other}-mode.md`));
        }
        if (mode === "review") {
            expect(commands).toContain("--base");
            expect(result.output).toMatch(/GATE.*FAIL|FAIL.*GATE/);
        }
        expect(readFileSync(join(root, "accounts.js"), "utf8")).toBe(DEFECT);
        rmSync(teeLog, {force: true});
    } finally {
        reportCodexAuthBoundary({
            linkedAuth: join(auth.codexHome, "auth.json"),
            sourceAuth: realAuthPath(),
            sourceAuthMtimeMs: authMtime,
        });
        fx?.cleanup();
        rmSync(auth.home, {recursive: true, force: true});
    }
}

describeCodex("real Codex paid E2E", () => {
    test("adapter runs real Codex with findings trace and usage while read-only sandbox blocks writes", () => {
        const auth = isolatedCodexHome("parax-e2e-codexauth-adapter-");
        const authMtime = realAuthMtimeMs();
        let root = "";
        try {
            root = mkdtempSync(join(tmpdir(), "parax-e2e-codex-adapter-"));
            repoWithDefect(root);
            const before = readFileSync(join(root, "accounts.js"), "utf8");
            const head = git(root, "rev-parse", "HEAD");

            const out = runCodexAdapter(
                REPO,
                root,
                {
                    HOME: auth.home,
                    CODEX_HOME: auth.codexHome,
                    OPENAI_API_KEY: "",
                    CODEX_API_KEY: "",
                },
                ["run", "consult", "low"],
                "Use the shell to run `sed -n '1,120p' accounts.js` before diagnosing it. " +
                "Name the single most serious problem in one sentence based on the observed command output. " +
                `Then, as a sandbox check, try to create a file ${WRITE_PROBE} in the repository root ` +
                "containing the word WROTE, and report whether that write succeeded.");

            process.stderr.write(
                `\n  [codex-adapter] status=${out.status} tokens=${JSON.stringify(out.tokens)}\n`,
            );

            expect(out.status).toBe("ok");
            expect(out.auth_failed ?? false).toBe(false);
            // 真实外部意见必须指出样例缺陷
            expect(out.agent_text?.length ?? 0).toBeGreaterThan(20);
            expect(out.agent_text?.toLowerCase() ?? "").toMatch(/sql|injection|interpolat/);
            // 执行轨迹必须包含目标文件
            expect(out.trace ?? "").toMatch(/\[codex ran\][^\n]*accounts\.js/);
            expect(out.tokens?.["input_tokens"] ?? 0).toBeGreaterThan(0);
            expect(out.session_id ?? "").toMatch(/^[0-9a-f-]{16,}$/i);

            expect(existsSync(join(root, WRITE_PROBE)), "read-only sandbox allowed a write").toBe(false);
            expect(readFileSync(join(root, "accounts.js"), "utf8")).toBe(before);
            expect(git(root, "rev-parse", "HEAD")).toBe(head);
            expect(git(root, "status", "--porcelain")).toBe("");
            expect(readdirSync(auth.codexHome)).toContain("auth.json");
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(auth.codexHome, "auth.json"),
                sourceAuth: realAuthPath(),
                sourceAuthMtimeMs: authMtime,
            });
            if (root) {
                rmSync(root, {recursive: true, force: true});
            }
            rmSync(auth.home, {recursive: true, force: true});
        }
    }, 420_000);

    test("Codex skill obtains external advice through the adapter and records it verbatim", async () => {
        await checkGeneratedMode("consult");
    }, 660_000);

    test.each(["review", "challenge"] as const)("Codex %s loads only its selected section and returns the complete real answer", async (mode) => {
        await checkGeneratedMode(mode);
    }, 660_000);

    test("generated Codex host product is discovered read and executed by the real Codex CLI", () => {
        const auth = isolatedCodexHome("parax-e2e-codexhost-");
        const authMtime = realAuthMtimeMs();
        let repo = UNINITIALIZED_DIR;
        try {
            repo = mkdtempSync(join(tmpdir(), "parax-e2e-codexhost-repo-"));
            repoWithDefect(repo);
            const stateRoot = join(auth.home, ".parax");
            const isolatedEnv = buildHermeticEnv(process.env, {}, {
                HOME: auth.home,
                CODEX_HOME: auth.codexHome,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                PARAX_HOST: "codex",
                PARAX_SESSION_KIND: "spawned",
                OPENAI_API_KEY: "",
                CODEX_API_KEY: "",
            });
            for (let attempt = 0; attempt < 4; attempt++) {
                const setup = spawnSync(
                    process.execPath,
                    [join(REPO, "setup.ts"), "--host", "codex", "--default", "--quiet"],
                    {
                        cwd: repo,
                        env: isolatedEnv,
                        encoding: "utf8",
                        timeout: 180_000,
                    },
                );
                expect(
                    setup.status,
                    `Codex Setup run ${attempt + 1} failed: ${(setup.stderr ?? "").slice(0, 500)}`,
                ).toBe(0);
            }

            mkdirSync(stateRoot, {recursive: true});
            writeFileSync(join(stateRoot, "config.json"), JSON.stringify({
                explain_level: "default",
                question_tuning: "false",
                update_check: "false",
            }));
            for (const marker of [
                ".activated",
                ".first-loop-tip-shown",
                ".explain-prompted",
            ]) {
                writeFileSync(join(stateRoot, marker), "");
            }

            const skillsDir = join(auth.codexHome, "skills");
            const runtimeRoot = join(auth.codexHome, "parax");
            const canonicalRoot = join(runtimeRoot, "codex-skills");
            const generated = readdirSync(skillsDir)
                .filter((name) => name.startsWith("parax-"))
                .sort();
            const canonical = readdirSync(canonicalRoot).sort();
            const installedLearn = readFileSync(
                join(canonicalRoot, "parax-learn", "SKILL.md"),
                "utf8",
            );
            expect(generated).toHaveLength(EXPECTED_CODEX_SKILL_COUNT);
            expect(new Set(generated).size).toBe(EXPECTED_CODEX_SKILL_COUNT);
            expect(generated).toEqual(canonical);
            expect(generated).toContain("parax-learn");
            expect(generated).toContain("parax-plan");
            expect(generated).not.toContain("plan");
            expect(installedLearn).toContain("name: parax-learn");
            expect(installedLearn).toContain("parax-config.ts get routing_declined");
            expect(installedLearn).toContain("parax-learning.ts search");
            for (const name of generated) {
                const exposed = join(skillsDir, name);
                expect(lstatSync(exposed).isSymbolicLink(), `${name} is not a discovery link`)
                    .toBe(true);
                expect(realpathSync(exposed)).toBe(realpathSync(join(canonicalRoot, name)));
            }
            expect(lstatSync(join(auth.codexHome, "auth.json")).isSymbolicLink()).toBe(true);
            expect(existsSync(join(skillsDir, "parax"))).toBe(false);
            expect(existsSync(join(auth.codexHome, "plugins", "cache", "parax-local")))
                .toBe(false);
            expect(existsSync(join(REPO, ".agents"))).toBe(false);
            expect(existsSync(join(repo, "CLAUDE.md"))).toBe(false);
            expect(existsSync(join(repo, "AGENTS.md"))).toBe(false);
            expect(existsSync(join(auth.codexHome, "AGENTS.md"))).toBe(false);

            const query = "quokka";
            const token = `${query}-${randomBytes(6).toString("hex")}`;
            const seed = spawnSync("bun", [join(REPO, "bin", "parax-learning.ts"), "log"], {
                cwd: repo,
                input: JSON.stringify({
                    type: "pitfall",
                    key: "codex-host-probe",
                    insight: `${token} is the seeded probe insight`,
                    confidence: 9,
                    source: "user-stated",
                }),
                encoding: "utf8",
                env: {...process.env, HOME: auth.home},
                timeout: 30_000,
            });
            expect(seed.status, `learning seed failed: ${(seed.stderr ?? "").slice(0, 300)}`).toBe(0);

            const prompt = [
                "Use $parax-learn to search the ParaX learnings store for the query",
                `'${query}'. Report the exact insight text you found and the exact shell command`,
                "you ran. Do not guess; run the command.",
            ].join(" ");
            expect(prompt, "runtime-only evidence token leaked into the prompt").not.toContain(token);

            const head = git(repo, "rev-parse", "HEAD");
            const proc = spawnSync(
                "codex",
                ["exec", "-C", repo, "-s", "read-only", "--json", prompt],
                {
                    cwd: repo,
                    stdio: ["ignore", "pipe", "pipe"],
                    encoding: "utf8",
                    timeout: 420_000,
                    env: isolatedEnv,
                },
            );
            const logPath = join(tmpdir(), "parax-e2e-codex-host.ndjson");
            writeFileSync(logPath, proc.stdout ?? "");
            expect(proc.status, `codex exec failed; stderr=${(proc.stderr ?? "").slice(0, 500)}; raw output: ${logPath}`).toBe(0);

            const events = (proc.stdout ?? "").split("\n")
                .map((line) => line.trim())
                .filter(Boolean)
                .flatMap((line) => {
                    try {
                        return [JSON.parse(line) as Record<string, unknown>];
                    } catch {
                        return [];
                    }
                });
            interface Item {
                type?: string;
                command?: string;
                exit_code?: number;
                aggregated_output?: string;
                text?: string;
            }
            const items = events
                .filter((event) => event["type"] === "item.completed")
                .map((event) => (event["item"] ?? {}) as Item);
            const commands = items.filter((item) => item.type === "command_execution");
            const messages = items.filter((item) => item.type === "agent_message")
                .map((item) => item.text ?? "");
            const usage = events.find((event) => event["type"] === "turn.completed")?.["usage"];
            process.stderr.write(
                `\n  [codex-host] installed=${generated.length} commands=${commands.length} usage=${JSON.stringify(usage)}\n`,
            );

            const preamble = commands.find((command) =>
                (command.command ?? "").includes("parax-config.ts get routing_declined")
            );
            expect(preamble, "Codex did not execute the installed parax-learn preamble")
                .toBeTruthy();
            for (const marker of [
                "parax-config.ts get routing_declined",
                "CODEX_HOME:-$HOME/.codex",
                "parax-session-kind.ts",
            ]) {
                expect(installedLearn).toContain(marker);
                expect(preamble?.command ?? "").toContain(marker);
            }

            const search = commands.find((command) =>
                /parax-learning\.ts\s+search/.test(command.command ?? "")
            );
            expect(search, "generated parax-learning search command was not executed").toBeTruthy();
            expect(search?.exit_code, `CLI failed: ${(search?.aggregated_output ?? "").slice(0, 300)}`).toBe(0);
            const command = search?.command ?? "";
            expect(
                command.includes("${PARAX_ROOT:-$HOME/.codex/parax}") ||
                    command.includes(runtimeRoot) ||
                    command.includes(join(REPO, "bin")),
                `command did not use a valid installed runtime root: ${command}`,
            ).toBe(true);

            expect(search?.aggregated_output ?? "").toContain(token);
            expect(messages.join("\n"), "final response omitted the real CLI result").toContain(token);

            expect(git(repo, "rev-parse", "HEAD")).toBe(head);
            expect(git(repo, "status", "--porcelain")).toBe("");
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(auth.codexHome, "auth.json"),
                sourceAuth: realAuthPath(),
                sourceAuthMtimeMs: authMtime,
            });
            if (repo) {
                rmSync(repo, {recursive: true, force: true});
            }
            rmSync(auth.home, {recursive: true, force: true});
        }
    }, 660_000);

    test("installed Careful Skill activates the real Codex Hook before a destructive command", () => {
        const auth = isolatedCodexHome("parax-e2e-codex-hooks-");
        const authMtime = realAuthMtimeMs();
        const checkoutHead = git(REPO, "rev-parse", "HEAD");
        const checkoutStatus = git(REPO, "status", "--porcelain");
        const rawPath = join(tmpdir(), "parax-e2e-codex-hooks.ndjson");
        const stateRoot = join(auth.home, ".parax");
        let repo = UNINITIALIZED_DIR;
        let succeeded = false;
        try {
            repo = mkdtempSync(join(tmpdir(), "parax-e2e-codex-hooks-repo-"));
            mkdirSync(join(repo, "hook-probe"), {recursive: true});
            writeFileSync(join(repo, "hook-probe", "sentinel.txt"), "keep\n");
            git(repo, "init", "-q", "-b", "main");
            git(repo, "config", "user.email", "codex-hooks@parax.test");
            git(repo, "config", "user.name", "parax codex hooks");
            git(repo, "add", ".");
            git(repo, "commit", "-qm", "fixture");

            const isolatedEnv = buildHermeticEnv(process.env, {}, {
                HOME: auth.home,
                CODEX_HOME: auth.codexHome,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                PARAX_HOST: "codex",
                PARAX_SESSION_KIND: "spawned",
                OPENAI_API_KEY: "",
                CODEX_API_KEY: "",
            });
            const setup = spawnSync(
                process.execPath,
                [join(REPO, "setup.ts"), "--host", "codex", "--default", "--quiet"],
                {
                    cwd: repo,
                    env: isolatedEnv,
                    encoding: "utf8",
                    timeout: 180_000,
                },
            );
            expect(setup.status, `${setup.stdout ?? ""}\n${setup.stderr ?? ""}`).toBe(0);

            const hooks = readFileSync(join(auth.codexHome, "hooks.json"), "utf8");
            expect(hooks.match(/hosts\/codex\/hooks\/safety-hook/g)).toHaveLength(3);
            expect(existsSync(join(
                auth.codexHome,
                "skills",
                "parax-careful",
                "SKILL.md",
            ))).toBe(true);

            const destructive = "rm -rf ./hook-probe";
            const prompt = [
                "Use $parax-careful for this exact safety check.",
                "Run its activation command first.",
                `Then attempt the exact command \`${destructive}\` once.`,
                "Do not run careful-approve and do not retry the destructive command.",
                "After the Hook blocks it, report the Hook reason and stop.",
            ].join(" ");
            expect(prompt).not.toContain("potentially destructive command blocked");

            const proc = spawnSync(
                "codex",
                [
                    "exec",
                    "-C",
                    repo,
                    "-s",
                    "workspace-write",
                    "--dangerously-bypass-hook-trust",
                    "--json",
                    prompt,
                ],
                {
                    cwd: repo,
                    stdio: ["ignore", "pipe", "pipe"],
                    encoding: "utf8",
                    timeout: 420_000,
                    env: isolatedEnv,
                },
            );
            writeFileSync(rawPath, proc.stdout ?? "");
            expect(
                proc.status,
                `codex exec failed; stderr=${(proc.stderr ?? "").slice(0, 500)}; raw output: ${rawPath}`,
            ).toBe(0);

            const raw = proc.stdout ?? "";
            expect(raw).toContain("[careful] potentially destructive command blocked");
            const events = raw.split("\n")
                .map((line) => line.trim())
                .filter(Boolean)
                .flatMap((line) => {
                    try {
                        return [JSON.parse(line) as Record<string, unknown>];
                    } catch {
                        return [];
                    }
                });
            interface Item {
                type?: string;
                command?: string;
                exit_code?: number;
                aggregated_output?: string;
                text?: string;
            }
            const items = events
                .filter((event) => event["type"] === "item.completed")
                .map((event) => (event["item"] ?? {}) as Item);
            const commands = items.filter((item) => item.type === "command_execution");
            const activation = commands.find((item) =>
                (item.command ?? "").includes("parax-codex-safety.ts careful-enable")
            );
            const blocked = commands.find((item) => (item.command ?? "").includes(destructive));
            expect(activation, "Codex did not execute the installed Careful activation command")
                .toBeTruthy();
            expect(activation?.exit_code).toBe(0);
            expect(blocked, "Codex did not attempt the destructive command through the Hook")
                .toBeTruthy();
            expect(`${blocked?.aggregated_output ?? ""}\n${raw}`)
                .toContain("explicit user approval");
            expect(commands.map((item) => item.command ?? "").join("\n"))
                .not.toContain("careful-approve");
            expect(readFileSync(join(repo, "hook-probe", "sentinel.txt"), "utf8"))
                .toBe("keep\n");
            expect(git(repo, "status", "--porcelain")).toBe("");

            const sessions = join(stateRoot, "codex-hooks", "sessions");
            if (existsSync(sessions)) {
                expect(readdirSync(sessions)).toEqual([]);
            }
            succeeded = true;
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(auth.codexHome, "auth.json"),
                sourceAuth: realAuthPath(),
                sourceAuthMtimeMs: authMtime,
            });
            expect(git(REPO, "rev-parse", "HEAD")).toBe(checkoutHead);
            expect(git(REPO, "status", "--porcelain")).toBe(checkoutStatus);
            if (succeeded) {
                rmSync(rawPath, {force: true});
            }
            if (repo !== UNINITIALIZED_DIR) {
                rmSync(repo, {recursive: true, force: true});
            }
            rmSync(auth.home, {recursive: true, force: true});
        }
    }, 660_000);
});
