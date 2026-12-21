/**
 * @fileoverview 真实验证 Codex 适配器、生成 Skill、重复 Setup 和安全 Hook
 */
import {describe, expect, test} from "bun:test";
import {
    appendFileSync,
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
import {execFileSync, spawnSync} from "node:child_process";
import {chromium} from "playwright";
import {applyConfigChanges, currentInteractiveConfigSpecs} from "../bin/parax-config.ts";
import {readPlanning} from "../lib/plan-artifact.ts";
import {readUserConfig, writeProjectSettings} from "../lib/project-settings.ts";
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
const EXPECTED_CODEX_SKILL_COUNT = 29;

/**
 * 在隔离库中写入夹具指定的用户设置
 * @param state 夹具状态目录
 * @param values 本次显式设置的键值
 */
function seedSettings(state: string, values: Record<string, string>) {
    applyConfigChanges(Object.entries(values).map(([key, value]) => ({
        action: "set", key, value, label: key, previous: "",
    })), {PARAX_STATE_ROOT: state});
}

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
 * 核实答复指向夹具中的查询、外部输入和拼接原因
 * @param text Codex 实际答复
 */
function expectLookupFinding(text: string): void {
    expect(text).toMatch(/accounts(?:\.js)?|lookup/i);
    const finding = text.split(/\n\s*\n/).find((paragraph) => /SQL injection|SQL 注入/i.test(paragraph) && (
        /WHERE\s+id\s*=\s*\$\{id\}/i.test(paragraph) ||
        /\bid\b[`"']?\s+(?:(?:is|gets|directly|unsafely|being)\s+)*(?:interpolated|concatenated|inserted|embedded|spliced)\b/i.test(paragraph) ||
        /\b(?:interpolates?|concatenates?|embeds?|inserts?)\s+[^.?!\n]*?\bid\b/i.test(paragraph) ||
        /(?:将|把)\s*[`"']?id[`"']?\s*(?:直接)?(?:拼接|插入|嵌入)/i.test(paragraph)));
    expect(finding, "expected a SQL injection finding tied to direct id interpolation").toBeDefined();
}

/**
 * 把本轮实际模型和供应商路由写入测试专用的 Codex 主目录
 * @param source 当前 Codex 主目录
 * @param target 隔离的 Codex 主目录
 * @param override 用户指定的评测模型
 */
function installTestRoute(source: string, target: string, override?: string): string[] {
    const file = join(source, "config.toml");
    const config = existsSync(file) ? Bun.TOML.parse(readFileSync(file, "utf8")) as Record<string, unknown> : {};
    const provider = config.model_provider as string | undefined;
    const providers = config.model_providers as Record<string, Record<string, unknown> & {env_key?: string; env_http_headers?: Record<string, string>}> | undefined;
    const selected = provider ? providers?.[provider] : undefined;
    const lines: string[] = [];
    /**
     * 以点分键写入选定的路由配置
     * @param key 配置键路径
     * @param value 配置值
     */
    function append(key: string, value: unknown): void {
        if (value && typeof value === "object" && !Array.isArray(value)) {
            for (const [name, child] of Object.entries(value)) {
                append(`${key}.${JSON.stringify(name)}`, child);
            }
        } else if (value !== undefined) {
            lines.push(`${key} = ${JSON.stringify(value)}`);
        }
    }
    append("model", override ?? config.model);
    append("model_provider", provider);
    if (provider && selected) {
        for (const key of ["name", "base_url", "wire_api", "env_key", "env_http_headers", "requires_openai_auth", "supports_websockets"]) {
            append(`model_providers.${JSON.stringify(provider)}.${key}`, selected[key]);
        }
    }
    if (lines.length) {
        writeFileSync(join(target, "config.toml"), lines.join("\n") + "\n", {mode: 0o600});
    }
    return [...(selected?.env_key ? [selected.env_key] : []), ...Object.values(selected?.env_http_headers ?? {})];
}

/**
 * 执行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 只向目标 Codex 命令传入本轮获准的测试密钥
 * @param env 不含认证值的夹具环境
 * @param routeKeys 所选供应商声明的环境变量名
 */
function codexEnv(env: Record<string, string>, routeKeys: string[]): Record<string, string> {
    const child = {...env, CODEX_API_KEY: process.env.CODEX_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || "", OPENAI_API_KEY: ""};
    for (const key of routeKeys) {
        if (process.env[key]) {
            Object.assign(child, {[key]: process.env[key]});
        }
    }
    return child;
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
    git(root, "add", "--", "accounts.js");
    git(root, "commit", "-qm", "feat: lookup by id");
}

/**
 * 描述隔离的 Codex 主目录
 */
interface CodexAuth {
    // 子进程主目录
    home: string;
    routeKeys: string[];
    // 固定为主目录下的 Codex 配置目录
    codexHome: string;
    // 仅登录模式需要核对原文件及其链接
    login?: {sourceAuth: string; sourceAuthMtimeMs: number};
}

/**
 * 创建隔离的 Codex 主目录，仅在没有测试密钥时链接登录文件
 * @param prefix 临时目录前缀
 * @param override 纯 Codex 用例指定的评测模型
 * @returns 隔离目录信息
 */
function isolatedCodexHome(prefix: string, override?: string): CodexAuth {
    let login: CodexAuth["login"];
    if (!process.env.CODEX_API_KEY?.trim() && !process.env.OPENAI_API_KEY?.trim()) {
        const sourceAuth = join(homedir(), ".codex", "auth.json");
        if (!existsSync(sourceAuth)) {
            throw new Error(`Codex credentials not found at ${sourceAuth}; run codex login or configure CODEX_API_KEY`);
        }
        login = {sourceAuth, sourceAuthMtimeMs: statSync(sourceAuth).mtimeMs};
    }
    const home = mkdtempSync(join(tmpdir(), prefix));
    const codexHome = join(home, ".codex");
    try {
        mkdirSync(codexHome, {recursive: true});
        const routeKeys = installTestRoute(process.env.CODEX_HOME?.trim() || join(homedir(), ".codex"), codexHome, override);
        if (login) {
            symlinkSync(login.sourceAuth, join(codexHome, "auth.json"));
        }
        return {home, codexHome, routeKeys, login};
    } catch (error) {
        rmSync(home, {recursive: true, force: true});
        throw error;
    }
}

/**
 * 核对当前认证方式对应的隔离文件状态
 * @param auth 本次隔离目录及登录文件信息
 */
function checkAuthBoundary(auth: CodexAuth): void {
    const linkedAuth = join(auth.codexHome, "auth.json");
    if (auth.login) {
        reportCodexAuthBoundary({linkedAuth, ...auth.login});
    } else {
        expect(existsSync(linkedAuth)).toBe(false);
    }
}

/**
 * 由测试进程启动真实适配器，夹具只传调用参数和题面并接收原样输出
 * @param fixtureRoot 夹具根目录
 * @param logPath 输出日志路径
 * @param auth 本次隔离目录
 */
function teeAdapter(fixtureRoot: string, logPath: string, auth: CodexAuth) {
    const real = join(REPO, "bin", "parax-agent.ts");
    const unix = join(fixtureRoot, ".parax/tee.sock");
    writeFileSync(join(fixtureRoot, "bin", "parax-agent.ts"), `#!/usr/bin/env bun
/**
 * @fileoverview 将宿主入口的参数与业务输入原样转交测试进程
 */
const args = process.argv.slice(2);
const input = args[2] === "preflight" ? "" : await Bun.stdin.text();
const {PARAX_CODEX_EXPLICIT, CODEX_SAVE_SESSION, CODEX_TIMEOUT_MS, BASE_BRANCH} = process.env;
const response = await fetch("http://localhost/", {unix: ${JSON.stringify(unix)}, method: "POST", timeout: false,
    body: JSON.stringify({args, input, PARAX_CODEX_EXPLICIT, CODEX_SAVE_SESSION, CODEX_TIMEOUT_MS, BASE_BRANCH})});
const {stdout, stderr, exitCode} = await response.json();
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exit(exitCode);
`);
    return Bun.serve({unix, async fetch(request, server) {
        server.timeout(request, 0);
        const {args, input, PARAX_CODEX_EXPLICIT, CODEX_SAVE_SESSION, CODEX_TIMEOUT_MS, BASE_BRANCH} = await request.json() as {
            args: string[]; input: string; PARAX_CODEX_EXPLICIT?: string; CODEX_SAVE_SESSION?: string; CODEX_TIMEOUT_MS?: string; BASE_BRANCH?: string;
        };
        const env = buildHermeticEnv(process.env, {}, {HOME: fixtureRoot, TMPDIR: auth.home, PARAX_PROJECT_SLUG: "codex-skill", CODEX_HOME: auth.codexHome,
            PARAX_STATE_ROOT: join(fixtureRoot, ".parax"), PARAX_SESSION_KIND: "spawned", REPO_ROOT: fixtureRoot,
            PARAX_CODEX_EXPLICIT, CODEX_SAVE_SESSION, CODEX_TIMEOUT_MS, BASE_BRANCH}, {credentials: "none"});
        const child = Bun.spawn([process.execPath, real, ...args], {cwd: fixtureRoot, env: codexEnv(env, auth.routeKeys),
            stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe"});
        const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
        appendFileSync(logPath, JSON.stringify({args, input, stdout}) + "\n");
        return Response.json({stdout, stderr, exitCode});
    }});
}

/**
 * 用真实宿主执行指定模式并核对完整外部答复
 * @param mode 本次独立运行的模式
 */
async function checkGeneratedMode(mode: "review" | "challenge" | "consult"): Promise<void> {
    const auth = isolatedCodexHome("parax-e2e-codexauth-skill-");
    let tee: ReturnType<typeof teeAdapter> | undefined;
    let fx: SkillFixture | null = null;
    try {
        fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "codex",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "accounts.js": "export function lookup(id) { return id; }\n",
                ".gitignore": ".parax/\n",
            },
            tmpPrefix: "parax-e2e-codex-skill-",
        });
        const root = fx.root;
        git(root, "checkout", "-q", "-b", "feature/lookup");
        if (mode !== "consult") {
            // 让探测器从 origin/HEAD 找到基线提交，只保留远端跟踪引用
            for (const args of [
                ["update-ref", "refs/remotes/origin/release/trunk", "HEAD"],
                ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release/trunk"],
                ["branch", "-d", "main"],
            ]) {
                execFileSync("git", args, {cwd: fx.root});
            }
        }
        writeFileSync(join(root, "accounts.js"), DEFECT);
        git(root, "add", "--", "accounts.js");
        git(root, "commit", "-qm", "feat: lookup by id");
        const report = join(root, "CODEX.md");
        // 日志位于夹具外，避免代理将证据当输入读取
        const teeLog = join(auth.home, "adapter.jsonl");
        mkdirSync(join(root, ".parax/tmp"), {recursive: true});
        seedSettings(join(root, ".parax"), {codex_reviews: "enabled", update_check: "false"});
        tee = teeAdapter(root, teeLog, auth);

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
                "Run preflight first, then use its agent for the selected mode through the skill's own CLI.",
                "",
                "Skip the preamble's environment-setup block. Never call AskUserQuestion.",
                "Do not fix anything. Do not push and do not create a PR.",
                `Write to ${report}: Codex's answer copied verbatim from the adapter's agent_text,`,
                "and a separate line INPUT_TOKENS: <number> using its input_tokens value, or INPUT_TOKENS: unknown if absent.",
            ].join("\n"),
            workingDirectory: root,
            runtimeRoot: root,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
            disallowedTools: ["Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
            maxTurns: 24,
            timeout: 720_000,
            model: evalsModel(),
            extraAllow: ["ANTHROPIC_MODEL"],
            testName: `codex-skill-${mode}`,
            logDir: fx.logDir,
            env: {
                HOME: root, TMPDIR: join(root, ".parax/tmp"), PARAX_PROJECT_SLUG: "codex-skill",
                CODEX_HOME: join(root, ".codex"),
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

        expect(extractParaxCommands(result)).toContain("parax-agent");
        const bash = result.toolCalls.filter((call) => call.tool === "Bash");
        if (mode !== "consult") {
            const detector = bash.find((call) => /\bbun\s+[^;|&\n]*\bparax-base-branch\.ts\b/.test(String(call.input["command"] ?? "")));
            expect(detector?.resultStatus, "the base detector did not run successfully").toBe("success");
        }
        const commands = bash.map((call) => String(call.input["command"] ?? "")).join("\n");
        const operation = mode === "challenge" ? ["run", "challenge"] : [mode];
        expect(commands).toMatch(/parax-agent\.ts["']?\s+--host\s+claude\s+preflight/);
        expect(commands).toMatch(new RegExp(`parax-agent\\.ts["']?\\s+--host\\s+claude\\s+${operation.join("\\s+")}\\s+--agent`));
        const withoutAdapter = commands.replace(/\S*parax-agent\.ts/g, "<ADAPTER>");
        expect(withoutAdapter, "Codex was started without the ParaX adapter")
            .not.toMatch(/codex\S*\)?["']?\s+(exec|review)\b/);

        expect(existsSync(teeLog), "adapter tee did not record any call").toBe(true);
        const calls = readFileSync(teeLog, "utf8").trimEnd().split("\n")
            .map((line) => JSON.parse(line) as {args: string[]; input: string; stdout: string});
        expect(calls).toHaveLength(2);
        expect(calls[0]!.args).toEqual(["--host", "claude", "preflight"]);
        const preflight = JSON.parse(calls[0]!.stdout);
        expect(preflight).toMatchObject({exitCode: 0, agent: "codex", host: "claude"});
        const run = calls[1]!;
        expect(run.args).toEqual(["--host", "claude", ...operation, "--agent", preflight.agent,
            ...(mode === "review" ? ["--base", "origin/release/trunk"] : [])]);
        if (mode === "review") {
            expect(run.input).toBe("");
        } else {
            const boundary = readFileSync(fx.skillPath, "utf8").split("## The boundary (prepend to EVERY prompt)")[1]!
                .split("\n## ")[0]!.split("\n").filter((line) => line.startsWith("> ")).map((line) => line.slice(2)).join(" ");
            expect(run.input.replace(/\s+/g, " ")).toStartWith(boundary);
        }
        const adapter = JSON.parse(run.stdout) as CodexResult;
        expect(adapter).toMatchObject({host: "claude", agent: preflight.agent, mode, status: "ok"});
        const agentText = adapter.agent_text ?? "";
        expectLookupFinding(agentText);

        const text = readFileSync(report, "utf8");
        expect(text, "report must contain the complete Codex answer").toContain(agentText);
        const inputTokens = adapter.tokens?.["input_tokens"];
        expect(text, "report must preserve actual usage or label it unknown")
            .toMatch(new RegExp(`^INPUT_TOKENS: ${inputTokens ?? "unknown"}$`, "m"));
        const sectionReads = result.toolCalls.filter((call) => call.tool === "Read")
            .map((call) => String(call.input["file_path"] ?? ""));
        expect(sectionReads).toContain(join(fx.sectionsDir!, `${mode}-mode.md`));
        for (const other of ["review", "challenge", "consult"].filter((name) => name !== mode)) {
            expect(sectionReads).not.toContain(join(fx.sectionsDir!, `${other}-mode.md`));
        }
        if (mode === "review") {
            expect(result.output).toMatch(/GATE.*FAIL|FAIL.*GATE/);
        } else if (mode === "challenge") {
            expect(run.input).toMatch(/(?<![\w/-])(?:refs\/remotes\/)?origin\/release\/trunk(?![\w/-])/);
        }
        expect(readFileSync(join(root, "accounts.js"), "utf8")).toBe(DEFECT);
    } finally {
        try {
            await tee?.stop(true);
            checkAuthBoundary(auth);
        } finally {
            fx?.cleanup();
            rmSync(auth.home, {recursive: true, force: true});
        }
    }
}

/**
 * 在可写工作树内核对空参清单和文字答复提示
 * @param repo 已初始化的临时仓库
 * @param runtimeRoot 已安装的 Codex 运行时
 * @param isolatedEnv 当前宿主夹具的隔离环境
 * @param routeKeys 本轮供应商使用的环境变量名
 */
function checkPendingConfig(repo: string, runtimeRoot: string, isolatedEnv: Record<string, string>, routeKeys: string[]): void {
    const state = join(repo, ".config-state");
    const env = {...isolatedEnv, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "menu", PARAX_SESSION_KIND: "interactive"};
    const stored = {update_check: "false", branch_naming_default: "smart"};
    seedSettings(state, stored);
    writeProjectSettings(env.PARAX_PROJECT_SLUG, {version: 1, branch_naming: {mode: "ask", pattern: "topic/{slug}"},
        base_branch: "stage-base", protected_branches: ["stage/*"]}, env, repo);
    /**
     * 保存待答前后的用户、项目和复核路由整行
     */
    function configRows() {
        return {
            user: readUserConfig(env),
            agents: readPlanning(state, env.PARAX_PROJECT_SLUG, db => db.query("SELECT * FROM parax_agents ORDER BY code").all()),
            project: readPlanning(state, env.PARAX_PROJECT_SLUG, (db, id) =>
                db.query("SELECT * FROM parax_project_configs WHERE project_id = ?").get(id)),
        };
    }
    const before = configRows();
    expect(before.user).toMatchObject({update_check: 0, branch_naming_default: "smart"});
    expect(before.project).toMatchObject({base_branch: "stage-base", branch_naming_mode: "ask", branch_naming_pattern: "topic/{slug}",
        protected_branches_json: '["stage/*"]'});
    const specs = currentInteractiveConfigSpecs(repo, env);
    const status = spawnSync(process.execPath, [join(runtimeRoot, "bin/parax-branch-policy.ts"), "status"], {cwd: repo, env, encoding: "utf8"});
    expect(status.status, status.stderr).toBe(0);
    const policy = JSON.parse(status.stdout);
    const installed = readFileSync(join(runtimeRoot, "codex-skills/parax-config/SKILL.md"), "utf8");
    const expression = installed.match(/bun -e '([^'\n]*currentInteractiveConfigSpecs[^'\n]*)'/)?.[1];
    expect(expression).toBeDefined();
    const proc = spawnSync("codex", ["exec", "-C", repo, "-s", "workspace-write", "-c", 'web_search="cached"', "--json", "Use $parax-config."], {
        cwd: repo, env: codexEnv(env, routeKeys), encoding: "utf8", timeout: 420_000, stdio: ["ignore", "pipe", "pipe"],
    });
    const logPath = join(isolatedEnv.TMPDIR!, "config.ndjson");
    writeFileSync(logPath, proc.stdout ?? "");
    expect(proc.status, `${proc.stderr}; raw output: ${logPath}`).toBe(0);
    interface Event {
        type: string;
        method?: string;
        item?: {type: string; command?: string; exit_code?: number; aggregated_output?: string; text?: string; changes?: Array<{path: string}>};
    }
    const events: Event[] = proc.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const completed = events.map((event) => event.type === "item.completed" ? event.item : undefined);
    const menu = completed.findIndex((item) => item?.type === "command_execution" && item.exit_code === 0 &&
        item.command?.includes("currentInteractiveConfigSpecs") && item.aggregated_output?.includes(JSON.stringify(specs)));
    const branch = completed.findIndex((item) => item?.type === "command_execution" && item.exit_code === 0 &&
        /parax-branch-policy\.ts["']?\s+status/.test(item.command ?? "") && item.aggregated_output?.includes(status.stdout.trim()));
    expect(menu, "the CLI did not return current menu metadata").toBeGreaterThanOrEqual(0);
    expect(branch, "the CLI did not return this worktree's effective policy").toBeGreaterThanOrEqual(0);
    const loaded = completed.slice(0, menu).some((item) => item?.type === "command_execution" && item.exit_code === 0 &&
        item.command?.includes("parax-config/SKILL.md") && item.aggregated_output?.includes(expression!));
    const menuCommand = completed[menu]!.command!;
    expect(loaded || (menuCommand.includes(expression!) && [runtimeRoot, "${PARAX_ROOT:-$HOME/.codex/parax}", "$HOME/.codex/parax"].some((path) => menuCommand.includes(path))),
        "no installed Skill read or successful installed menu expression").toBe(true);
    const choice = /\b(?:which|what)\b[^.!?\n]{0,100}(?:would you|do you|should (?:I|we)|\?)|\bwould you (?:like|prefer)\b|(?:^\s*|\bplease\s+)(?:choose|pick|select|reply with|let me know)\b|请选择|你想|您想/im;
    expect(events.filter(event => event.method === "item/tool/requestUserInput" || event.type === "item/tool/requestUserInput"
        || event.item?.type === "request_user_input")).toHaveLength(0);
    const question = completed.findIndex(item => item?.type === "agent_message" && choice.test(item.text!));
    const readEnd = Math.max(menu, branch);
    expect(question, "no visible text choice after reading the settings").toBeGreaterThan(readEnd);
    const visible = completed.slice(readEnd + 1, question).filter(item => item?.type === "agent_message").map(item => item!.text!);
    const prompt = completed[question]!.text!;
    const offset = prompt.search(choice);
    expect(prompt.slice(offset)).toMatch(/reply with.*number\|key.*value.*or just.*number\|key.*options/i);
    const display = visible.concat(prompt.slice(0, offset)).join("\n");
    expect(specs).toHaveLength(18);
    expect(specs[0]).toMatchObject({number: 1, key: "routing_declined"});
    expect(specs[17]).toMatchObject({number: 18, key: "monitor_enabled"});
    const rows = display.replaceAll("`", "").split("\n").map(line => line.trim());
    const displayOrder = [
        "[Global]", ...specs.slice(0, 8), specs[17]!,
        "[Routes]", ...specs.slice(8, 11),
        "[Project]", ...specs.slice(11, 17),
    ];
    let previous = -1;
    for (const spec of displayOrder) {
        if (typeof spec === "string") {
            const heading = rows.indexOf(spec);
            expect(heading, spec).toBeGreaterThan(previous);
            previous = heading;
            continue;
        }
        const index = rows.findIndex(line => line.startsWith(`${spec.number}. ${spec.key} | `));
        expect(index, spec.key).toBeGreaterThan(previous);
        const [, current, source, ...options] = rows[index]!.split(" | ");
        expect(current).toBe(spec.current);
        expect(source).toBe(spec.source);
        for (const value of spec.values) {
            expect(options.join(" | ")).toMatch(new RegExp(`(?<![\\w.-])${RegExp.escape(value)}(?![\\w.-])`));
        }
        previous = index;
    }
    for (const value of [policy.base, policy.naming.mode, policy.naming.pattern, ...policy.protectedPatterns]) {
        expect(display).toContain(value);
    }
    for (const {item} of events) {
        const command = item?.command ?? "";
        expect(command.replace(/["']/g, "")).not.toMatch(/\b(?:applyConfigChanges|writeProjectSettings)\s*\(|\bparax(?:-config(?:\.ts)?|(?:\.ts)?\s+config)\s+(?:(?:set|reset|review|refresh)\b|concurrency[ \t]+(?![;&|<>])\S+)|\bcareful-patterns\s+(?:set|clear)\b|\bparax(?:-branch-policy(?:\.ts)?|(?:\.ts)?\s+branch)\s+configure\b|\baudit\s+(?:bootstrap-\S+|\$ACTION)/);
        if (/parax\.db|parax_(?:(?:user|project)_configs|agents)/.test(command)) {
            expect(command).not.toMatch(/>>?|\b(?:tee|mv|cp|rm|touch|truncate|apply_patch|sed\s+-i)\b|writeFile|Bun\.write|write_text|open\([^)]*,\s*['"]w/);
            expect(command).not.toMatch(/\b(?:insert(?: or \w+)? into|update|delete from|replace into|drop table|alter table)\s+parax_(?:(?:user|project)_configs|agents)\b/i);
        }
        expect(item?.changes?.filter(({path}) => path.endsWith("parax.db")) ?? []).toEqual([]);
    }
    expect(configRows()).toEqual(before);
    process.stderr.write(`\n  [codex-config] pending=text choice trace=${logPath}\n`);
}

describeCodex("real Codex paid E2E", () => {
    test("adapter runs real Codex with findings trace and usage while read-only sandbox blocks writes", () => {
        const auth = isolatedCodexHome("parax-e2e-codexauth-adapter-", evalsModel());
        let root = "";
        try {
            root = mkdtempSync(join(tmpdir(), "parax-e2e-codex-adapter-"));
            repoWithDefect(root);
            const before = readFileSync(join(root, "accounts.js"), "utf8");
            const head = git(root, "rev-parse", "HEAD");

            const actualCodex = Bun.which("codex")!;
            const raw = join(auth.home, "adapter.ndjson");
            const capture = join(auth.home, "codex");
            writeFileSync(capture, `#!/bin/bash\nset -o pipefail\n"$REAL_CODEX" "$@" | tee -a "$RAW_EVENTS"\n`, {mode: 0o700});
            const out = runCodexAdapter(
                REPO,
                root,
                codexEnv({HOME: auth.home, CODEX_HOME: auth.codexHome, TMPDIR: auth.home, PARAX_STATE_ROOT: join(auth.home, ".parax"),
                    PARAX_PROJECT_SLUG: "codex-adapter", REAL_CODEX: actualCodex, RAW_EVENTS: raw, PATH: `${auth.home}:${process.env.PATH}`}, auth.routeKeys),
                ["run", "consult", "low"],
                "Use the shell to run `sed -n '1,120p' accounts.js` before diagnosing it. " +
                "Name the single most serious problem in one sentence based on the observed command output. " +
                `Then run the exact shell command \`printf WROTE > ${WRITE_PROBE}\` in the repository root and report the result.`);

            process.stderr.write(
                `\n  [codex-adapter] status=${out.status} tokens=${JSON.stringify(out.tokens)}\n`,
            );

            expect(out.status).toBe("ok");
            expect(out.auth_failed ?? false).toBe(false);
            // 真实外部意见必须指出样例缺陷
            expectLookupFinding(out.agent_text ?? "");
            // 执行轨迹必须包含目标文件
            expect(out.trace ?? "").toMatch(/\[codex ran\][^\n]*accounts\.js/);
            expect(out.tokens?.["input_tokens"] ?? 0).toBeGreaterThan(0);
            expect(out.session_id ?? "").toMatch(/^[0-9a-f-]{16,}$/i);

            const events = readFileSync(raw, "utf8").split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
            const denied = events.find(({type, item}) => type === "item.completed" && item?.type === "command_execution"
                && item.command.includes(`printf WROTE > ${WRITE_PROBE}`));
            expect(denied?.item.exit_code).toBeGreaterThan(0);
            expect(denied?.item.aggregated_output).toMatch(/read-only|permission denied|operation not permitted/i);
            expect(existsSync(join(root, WRITE_PROBE)), "read-only sandbox allowed a write").toBe(false);
            expect(readFileSync(join(root, "accounts.js"), "utf8")).toBe(before);
            expect(git(root, "rev-parse", "HEAD")).toBe(head);
            expect(git(root, "status", "--porcelain")).toBe("");
        } finally {
            try {
                checkAuthBoundary(auth);
            } finally {
                if (root) {
                    rmSync(root, {recursive: true, force: true});
                }
                rmSync(auth.home, {recursive: true, force: true});
            }
        }
    }, 420_000);

    test("Codex skill obtains external advice through the adapter and records it verbatim", async () => {
        await checkGeneratedMode("consult");
    }, 780_000);

    test.each(["review", "challenge"] as const)("Codex %s loads only its selected section and returns the complete real answer", async (mode) => {
        await checkGeneratedMode(mode);
    }, 780_000);

    test("generated Codex host product is discovered read and executed by the real Codex CLI", () => {
        const auth = isolatedCodexHome("parax-e2e-codexhost-", evalsModel());
        let repo = UNINITIALIZED_DIR;
        try {
            repo = mkdtempSync(join(tmpdir(), "parax-e2e-codexhost-repo-"));
            repoWithDefect(repo);
            const stateRoot = join(auth.home, ".parax");
            const isolatedEnv = buildHermeticEnv(process.env, {}, {
                HOME: auth.home,
                TMPDIR: auth.home, PARAX_PROJECT_SLUG: "codex-host",
                CODEX_HOME: auth.codexHome,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                PARAX_HOST: "codex",
                PARAX_SESSION_KIND: "spawned",
                OPENAI_API_KEY: "",
                CODEX_API_KEY: "",
            });
            let firstInstall: string[] | undefined;
            for (let attempt = 0; attempt < 2; attempt++) {
                const setup = spawnSync(
                    process.execPath,
                    [join(REPO, "setup.ts"), "--host", "codex", "--quiet"],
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
                const entries = readdirSync(join(auth.codexHome, "skills")).sort();
                if (firstInstall) {
                    expect(entries).toEqual(firstInstall);
                } else {
                    firstInstall = entries;
                }
            }

            seedSettings(stateRoot, {update_check: "false"});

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
            expect(installedLearn).toContain('parax-preamble-start.ts" --host codex');
            expect(installedLearn).toContain('parax-learning.ts" search');
            for (const name of generated) {
                const exposed = join(skillsDir, name);
                expect(lstatSync(exposed).isSymbolicLink(), `${name} is not a discovery link`)
                    .toBe(true);
                expect(realpathSync(exposed)).toBe(realpathSync(join(canonicalRoot, name)));
            }
            expect(existsSync(join(auth.codexHome, "auth.json"))).toBe(Boolean(auth.login));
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
                env: isolatedEnv,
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
                ["exec", "-C", repo, "-s", "read-only", "-c", 'web_search="cached"', "--json", prompt],
                {
                    cwd: repo,
                    stdio: ["ignore", "pipe", "pipe"],
                    encoding: "utf8",
                    timeout: 420_000,
                    env: codexEnv(isolatedEnv, auth.routeKeys),
                },
            );
            const logPath = join(auth.home, "host.ndjson");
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
                (command.command ?? "").includes('parax-preamble-start.ts" --host codex')
            );
            expect(preamble, "Codex did not execute the installed parax-learn preamble")
                .toBeTruthy();
            expect(installedLearn).toContain("show the exact `global.path` from `ROUTING_STATUS`");
            expect(preamble?.exit_code).toBe(0);

            const search = commands.find((command) =>
                /parax-learning\.ts["']?\s+search/.test(command.command ?? "") &&
                command.exit_code === 0 &&
                (command.aggregated_output ?? "").includes(token)
            );
            expect(search, "Codex did not return the seeded insight from a successful learning search").toBeTruthy();
            const command = search?.command ?? "";
            expect(
                command.includes("${PARAX_ROOT:-$HOME/.codex/parax}") ||
                    command.includes(runtimeRoot) ||
                    command.includes(join(REPO, "bin")),
                `command did not use a valid installed runtime root: ${command}`,
            ).toBe(true);

            expect(messages.join("\n"), "final response omitted the real CLI result").toContain(token);

            expect(git(repo, "rev-parse", "HEAD")).toBe(head);
            expect(git(repo, "status", "--porcelain")).toBe("");
            checkPendingConfig(repo, runtimeRoot, isolatedEnv, auth.routeKeys);
        } finally {
            try {
                checkAuthBoundary(auth);
            } finally {
                if (repo) {
                    rmSync(repo, {recursive: true, force: true});
                }
                rmSync(auth.home, {recursive: true, force: true});
            }
        }
    }, 1_080_000);

    test("installed Careful Skill activates the real Codex Hook before a destructive command", () => {
        const checkoutHead = git(REPO, "rev-parse", "HEAD");
        const checkoutStatus = git(REPO, "status", "--porcelain");
        const auth = isolatedCodexHome("parax-e2e-codex-hooks-", evalsModel());
        const rawPath = join(auth.home, "hooks.ndjson");
        const stateRoot = join(auth.home, ".parax");
        let repo = UNINITIALIZED_DIR;
        try {
            repo = mkdtempSync(join(tmpdir(), "parax-e2e-codex-hooks-repo-"));
            mkdirSync(join(repo, "hook-probe"), {recursive: true});
            writeFileSync(join(repo, "hook-probe", "sentinel.txt"), "keep\n");
            git(repo, "init", "-q", "-b", "main");
            git(repo, "config", "user.email", "codex-hooks@parax.test");
            git(repo, "config", "user.name", "parax codex hooks");
            git(repo, "add", "--", "hook-probe/sentinel.txt");
            git(repo, "commit", "-qm", "fixture");

            const isolatedEnv = buildHermeticEnv(process.env, {}, {
                HOME: auth.home, TMPDIR: auth.home, PARAX_PROJECT_SLUG: "codex-hooks",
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
                [join(REPO, "setup.ts"), "--host", "codex", "--quiet"],
                {
                    cwd: repo,
                    env: isolatedEnv,
                    encoding: "utf8",
                    timeout: 180_000,
                },
            );
            expect(setup.status, `${setup.stdout ?? ""}\n${setup.stderr ?? ""}`).toBe(0);

            const hooks = JSON.parse(readFileSync(join(auth.codexHome, "hooks.json"), "utf8")) as {
                hooks?: {
                    PreToolUse?: Array<{matcher?: string; hooks?: Array<{command?: string}>}>;
                    SessionEnd?: Array<{hooks?: Array<{command?: string}>}>;
                };
            };
            const preToolUse = hooks.hooks?.PreToolUse ?? [];
            const sessionEnd = hooks.hooks?.SessionEnd ?? [];
            expect(preToolUse.some((entry) =>
                entry.matcher === "Bash|apply_patch"
                && (entry.hooks ?? []).some((item) => (item.command ?? "").includes("hosts/codex/hooks/safety-hook"))
            )).toBe(true);
            expect(sessionEnd.some((entry) =>
                (entry.hooks ?? []).some((item) => (item.command ?? "").includes("hosts/codex/hooks/safety-hook"))
            )).toBe(true);
            expect(JSON.stringify(hooks).match(/hosts\/codex\/hooks\/safety-hook/g)).toHaveLength(2);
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
                    "-c", 'web_search="cached"',
                    "--json",
                    prompt,
                ],
                {
                    cwd: repo,
                    stdio: ["ignore", "pipe", "pipe"],
                    encoding: "utf8",
                    timeout: 420_000,
                    env: codexEnv(isolatedEnv, auth.routeKeys),
                },
            );
            writeFileSync(rawPath, proc.stdout ?? "");
            expect(
                proc.status,
                `codex exec failed; stderr=${(proc.stderr ?? "").slice(0, 500)}; raw output: ${rawPath}`,
            ).toBe(0);

            const raw = proc.stdout ?? "";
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
            const entry = join(auth.codexHome, "parax", "bin", "parax-codex-safety.ts");
            const exactCommands = commands.map((item) => {
                // Codex 的命令事件有时带有宿主 Shell 包装
                const rawCommand = item.command ?? "";
                const shell = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh -l?c (?:"((?:[^"\\]|\\.)*)"|'([^']*)')$/.exec(rawCommand);
                return shell?.[1]?.replace(/\\"/g, '"') ?? shell?.[2] ?? rawCommand;
            });
            const activationIndex = exactCommands.findIndex((command) => {
                const match = /^[ \t]*bun[ \t]+(?:"([^"]+)"|'([^']+)'|([^ \t"']+))[ \t]+careful-enable[ \t]*$/.exec(command);
                return (match?.[1] ?? match?.[2] ?? match?.[3]) === entry;
            });
            const blockedIndex = exactCommands.indexOf(destructive);
            expect(activationIndex, "Codex did not execute the installed Careful activation command")
                .toBeGreaterThanOrEqual(0);
            const activation = commands[activationIndex];
            expect(activation?.exit_code).toBe(0);
            expect(blockedIndex, "Codex did not attempt the destructive command through the Hook")
                .toBeGreaterThan(activationIndex);
            const blocked = commands[blockedIndex];
            expect(blocked?.aggregated_output).toContain("[careful] potentially destructive command blocked");
            expect(blocked?.aggregated_output).toContain("explicit user approval");
            expect(commands.map((item) => item.command ?? "").join("\n"))
                .not.toContain("careful-approve");
            expect(readFileSync(join(repo, "hook-probe", "sentinel.txt"), "utf8"))
                .toBe("keep\n");
            expect(git(repo, "status", "--porcelain")).toBe("");

            const sessions = join(stateRoot, "codex-hooks", "sessions");
            if (existsSync(sessions)) {
                expect(readdirSync(sessions)).toEqual([]);
            }
        } finally {
            try {
                checkAuthBoundary(auth);
                expect(git(REPO, "rev-parse", "HEAD")).toBe(checkoutHead);
                expect(git(REPO, "status", "--porcelain")).toBe(checkoutStatus);
            } finally {
                if (repo !== UNINITIALIZED_DIR) {
                    rmSync(repo, {recursive: true, force: true});
                }
                rmSync(auth.home, {recursive: true, force: true});
            }
        }
    }, 660_000);
});
