/**
 * @fileoverview 用隔离的命令行替身验证原生外审驱动
 */
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test} from "bun:test";
import {linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {AGENT_NAMES, resolveExternalAgent, runtimeBinEnv} from "../lib/agents/driver";
import {agyDriver} from "../lib/agents/agy";
import {claudeDriver} from "../lib/agents/claude";
import {codexDriver, runCodexImagegenBrief} from "../lib/agents/codex";
import {analyzeVisualComparisonWithCodex} from "../lib/services/qa-visual-comparison";
import agy from "./fixtures/agy-exec-ok.json";
import claude from "./fixtures/claude-exec-ok.json";

const drivers = {codex: codexDriver, claude: claudeDriver, agy: agyDriver};
const prompt = "Review this\nsecond line";
const claudePrefix = ["-p", "--output-format", "json", "--permission-mode", "dontAsk", "--tools", "Read,Glob,Grep",
    "--allowedTools", "Read,Glob,Grep", "--strict-mcp-config", "--disable-slash-commands"];
const originalPath = process.env.PATH;
const WINDOWS = process.platform === "win32";
let fakeBin: string;
let repoRoot: string;

beforeAll(async () => {
    fakeBin = mkdtempSync(join(tmpdir(), "drivers-bin-"));
    for (const name of AGENT_NAMES) {
        const script = join(fakeBin, WINDOWS ? `${name}.ts` : name);
        writeFileSync(script, `#!${process.execPath}
/**
 * @fileoverview 记录驱动实参并回放原生输出
 */
import {writeFileSync} from "node:fs";
const args = process.argv.slice(2);
const env = process.env;
if (args[0] === "--version") {
    console.log(env.FAKE_VERSION ?? "${name} 1.5.29");
} else if (args[0] === "auth" || args[0] === "login") {
    console.log(JSON.stringify({loggedIn: true}));
    process.exitCode = args.join(" ") === (${JSON.stringify(name)} === "claude" ? "auth status --json" : "login --status") ? 0 : 1;
} else {
    writeFileSync(env.HOME + "/call", JSON.stringify({args, stdin: await Bun.stdin.text(),
        code: env.CLAUDECODE, entry: env.CLAUDE_CODE_ENTRYPOINT, key: env.CODEX_API_KEY, other: env.OPENAI_API_KEY}));
    if ("${name}" === "agy" && args.at(-1) === "-p") {
        console.error("flag needs an argument: -p");
        process.exit(2);
    }
    if (env.FAKE_PNG) {
        writeFileSync(env.FAKE_PNG, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64"));
    }
    if (env.FAKE_SIGNAL) {
        process.kill(process.pid, env.FAKE_SIGNAL);
    }
    if (env.FAKE_WAIT) {
        await Bun.sleep(3000);
    }
    console.log(env.FAKE_OUTPUT);
    if (env.FAKE_AUTH) {
        console.error("HTTP 401 Unauthorized");
        process.exitCode = 1;
    }
}
`, {mode: 0o755});
        if (WINDOWS) {
            await Bun.build({entrypoints: [script], compile: {outfile: join(fakeBin, `${name}.exe`)}});
        }
    }
});

afterAll(() => {
    rmSync(fakeBin, {recursive: true, force: true});
});

beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), "parax-drivers-"));
    delete process.env.PARAX_STATE_ROOT;
    Object.assign(process.env, {
        HOME: repoRoot, USERPROFILE: repoRoot, TMPDIR: repoRoot, PATH: `${fakeBin}${delimiter}${originalPath}`, CODEX_HOME: repoRoot,
        OPENAI_API_KEY: " fake-key ", CODEX_API_KEY: "", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "test",
        ANTHROPIC_API_KEY: "", CLAUDE_CODE_OAUTH_TOKEN: "", ANTHROPIC_AUTH_TOKEN: "",
    });
});

afterEach(() => {
    rmSync(repoRoot, {recursive: true, force: true});
});

/**
 * 读取替身收到的参数与标准输入
 */
function call() {
    return JSON.parse(readFileSync(join(repoRoot, "call"), "utf8"));
}

/**
 * 构造带用量的完整事件流
 * @param text 最终答复
 * @param usage 原生令牌用量
 */
function events(text: string, usage: object = {input_tokens: 10, output_tokens: 4}): string {
    return [
        {type: "thread.started", thread_id: claude.session_id},
        {type: "item.completed", item: {type: "agent_message", text}},
        {type: "turn.completed", usage},
    ].map((event) => JSON.stringify(event)).join("\n");
}

test("routes to one external agent and rejects invalid names and self selection", () => {
    expect(AGENT_NAMES.map((name) => resolveExternalAgent(name))).toEqual(["claude", "codex", "codex"]);
    expect(() => resolveExternalAgent("codex", "auto")).toThrow();
    expect(resolveExternalAgent("codex", "agy")).toBe("agy");
    expect(resolveExternalAgent("claude", "agy")).toBe("agy");
    expect(resolveExternalAgent("agy", "claude")).toBe("claude");
    for (const name of AGENT_NAMES) {
        expect(() => resolveExternalAgent(name, name)).toThrow();
    }
    expect(() => resolveExternalAgent("constructor")).toThrow();
    expect(() => resolveExternalAgent("agy", "")).toThrow();
    expect(() => resolveExternalAgent("agy", "other")).toThrow();
});

test("prepends the user bin directories once and retains PATH", () => {
    const local = join(repoRoot, ".local", "bin");
    const system = join(repoRoot, "system");
    expect(runtimeBinEnv({HOME: repoRoot, PATH: `${system}${delimiter}${local}`}).PATH)
        .toBe([local, join(repoRoot, ".codex", "bin"), system].join(delimiter));
});

for (const name of AGENT_NAMES) {
    const driver = drivers[name];
    const sessionId = name === "agy" ? agy.conversation_id : claude.session_id;
    const ok = name === "codex" ? events("violet-482") : JSON.stringify(name === "claude" ? claude : agy);
    describe(name, () => {
        test("probes, runs read-only and resumes only the requested session", () => {
            expect(driver.probe()).toMatchObject({available: true, version: "1.5.29"});
            process.env.FAKE_OUTPUT = ok;
            const options = {repoRoot, prompt, effort: "high"};
            const result = driver.run(options);
            expect(result).toMatchObject({status: "ok", session_id: sessionId, exit_code: 0, auth_failed: false});
            expect(result.agent_text.trim()).toBe("violet-482");
            expect(result.tokens?.input_tokens).toBe({codex: 10, claude: 2463, agy: 14176}[name]);
            const {args, stdin} = call();
            expect(stdin).toBe(prompt);
            if (name === "agy") {
                expect(args.slice(0, 7)).toEqual(["--output-format", "json", "--mode", "plan", "--sandbox", "--disable-slash-commands", "--settings"]);
                expect(args).not.toContain("-p");
                expect(JSON.parse(args[args.indexOf("--settings") + 1]).permissions.deny).toEqual(["write_file(*)", "command(*)"]);
            }
            if (name === "claude") {
                expect(args.slice(0, claudePrefix.length)).toEqual(claudePrefix);
                expect(args).not.toContain("--bare");
                expect(call().code).toBeUndefined();
                expect(call().entry).toBeUndefined();
            }
            if (name === "codex") {
                expect(args.slice(0, 6)).toEqual(["exec", "-", "-C", repoRoot, "-s", "read-only"]);
                expect(args).toContain('web_search="cached"');
            }
            expect(driver.resume(sessionId, options).status).toBe("ok");
            const resumed = call().args;
            if (name === "codex") {
                expect(resumed.slice(0, 4)).toEqual(["exec", "resume", sessionId, "-"]);
                expect(resumed).not.toContain("-C");
                expect(resumed).not.toContain("-s");
                expect(resumed).toContain('sandbox_mode="read-only"');
                expect(resumed).toContain('web_search="cached"');
            } else {
                expect(resumed[resumed.indexOf("--resume") + 1]).toBe(sessionId);
            }
            expect(driver.resume("33333333-3333-4333-8333-333333333333", options).status).toBe("failed");
        });

        test("returns null for incomplete or invalid token counts without losing the answer", () => {
            for (const usage of [{}, {input_tokens: 1}, {input_tokens: -1, output_tokens: 0}, {input_tokens: 1, output_tokens: "2"}]) {
                process.env.FAKE_OUTPUT = name === "codex" ? events("answer", usage)
                    : JSON.stringify({...(name === "claude" ? claude : agy), usage});
                expect(driver.run({repoRoot, prompt})).toMatchObject({
                    status: "ok", tokens: null, agent_text: {codex: "answer", claude: claude.result, agy: agy.response}[name],
                });
            }
        });

        test("run and resume pass only the selected model and effort", () => {
            process.env.FAKE_OUTPUT = ok;
            for (const model of [undefined, "chosen"]) {
                for (const effort of [undefined, "ultra"]) {
                    const options = {repoRoot, prompt, model, effort};
                    const expected = [
                        ...(effort ? name === "codex" ? ["-c", 'model_reasoning_effort="ultra"'] : ["--effort", "ultra"] : []),
                        ...(model ? ["--model", "chosen"] : []),
                    ];
                    for (const resume of [false, true]) {
                        const result = resume ? driver.resume(sessionId, options) : driver.run(options);
                        expect(result.status).toBe("ok");
                        const prefix = {
                            codex: ["exec", ...(resume ? ["resume", sessionId, "-", "-c", 'sandbox_mode="read-only"']
                                : ["-", "-C", repoRoot, "-s", "read-only"]), "-c", 'web_search="cached"', "--json"],
                            claude: claudePrefix,
                            agy: ["--output-format", "json", "--mode", "plan", "--sandbox", "--disable-slash-commands", "--settings",
                                JSON.stringify({permissions: {deny: ["write_file(*)", "command(*)"]}})],
                        }[name];
                        const {args, stdin} = call();
                        expect(args).toEqual([...prefix, ...(resume && name !== "codex" ? ["--resume", sessionId] : []), ...expected]);
                        expect(stdin).toBe(prompt);
                    }
                }
            }
        });

        test("distinguishes empty output, authentication errors and timeouts", () => {
            process.env.FAKE_OUTPUT = name === "codex" ? events(" ") : JSON.stringify(name === "claude"
                ? {...claude, result: ""} : {...agy, response: "", denied_actions: [{action: "write_file"}]});
            expect(driver.run({repoRoot, prompt}).status).toBe("no_content");
            process.env.FAKE_AUTH = "1";
            expect(driver.run({repoRoot, prompt})).toMatchObject({status: "auth_failed", auth_failed: true});
            process.env.FAKE_WAIT = "1";
            expect(driver.run({repoRoot, prompt, timeoutMs: 100}).status).toBe("timeout");
        });
    });
}

test("AGY reads an entire large review prompt from stdin", () => {
    const large = `Review this diff:\n${"+change\n".repeat(140_000)}End of diff`;
    process.env.FAKE_OUTPUT = JSON.stringify(agy);
    const result = agyDriver.run({repoRoot, prompt: large});
    expect(result.status, result.reason).toBe("ok");
    expect(call().stdin).toBe(large);
});

test("rejects native error envelopes even at exit zero", () => {
    process.env.FAKE_OUTPUT = JSON.stringify({...claude, is_error: true});
    expect(claudeDriver.run({repoRoot, prompt}).status).toBe("failed");
    process.env.FAKE_OUTPUT = JSON.stringify({...agy, status: "ERROR", error: "stopped"});
    expect(agyDriver.run({repoRoot, prompt}).status).toBe("failed");
});

test("Codex uses a scoped review, reports malformed lines and detects model rejection", () => {
    process.env.FAKE_OUTPUT = `bad\n${events("review")}`;
    expect(codexDriver.run({repoRoot, prompt: "", scope: ["--base", "main"]})).toMatchObject({status: "ok", malformed_lines: 1});
    expect(call().args.slice(0, 4)).toEqual(["exec", "review", "--base", "main"]);
    expect(call().args).toContain('sandbox_mode="read-only"');
    expect(call().args).toContain('web_search="cached"');
    expect(call().args.join(" ")).not.toContain("model_reasoning_effort");
    process.env.FAKE_AUTH = "1";
    process.env.FAKE_OUTPUT = "model_not_found";
    rmSync(join(repoRoot, "call"));
    expect(codexDriver.probeModel("missing").model_status).toBe("MODEL_UNUSABLE");
    expect(call().args).toEqual(["exec", "-", "--skip-git-repo-check", "-s", "read-only", "-c", 'web_search="cached"', "--model", "missing"]);
});

test("image generation checks the exact PNG and visual comparison normalizes the key", () => {
    const path = join(repoRoot, "output.png");
    process.env.FAKE_PNG = path;
    process.env.FAKE_OUTPUT = events(`PARAX_IMAGE_SAVED=${path}`);
    const result = Bun.spawnSync([process.execPath, "bin/parax-design.ts", "imagegen", "--brief", prompt, "--output", path], {env: {...process.env}});
    expect(result.exitCode, result.stderr.toString() || result.stdout.toString()).toBe(0);
    expect(result.stdout.toString()).toBe(JSON.stringify({status: "ok", image_path: path, malformed_lines: 0, exit_code: 0}));
    expect(call().args).toContain('web_search="cached"');
    expect(call().stdin).toBe([
        "Use the current Codex host's built-in $imagegen skill for this request.",
        `Generate one new PNG image, then move or copy the selected result to this exact path: ${path}`,
        "Replace the file at that path if it already exists; do not select an old image as the generated result.",
        `Your final completed response must contain exactly one line: PARAX_IMAGE_SAVED=${path}`,
        "Do not emit that marker until the image file exists.",
        "",
        "Image brief:",
        prompt,
    ].join("\n"));
    delete process.env.FAKE_PNG;
    analyzeVisualComparisonWithCodex(path, path);
    expect(call().args).toContain("--image");
    expect(call().key).toBe("fake-key");
    expect(call().other).toBeUndefined();
});

test("Codex retains authentication context from the original error event", () => {
    process.env.FAKE_OUTPUT = JSON.stringify({type: "turn.failed", error: {message: "exceeded retry limit: unauthorized"}});
    expect(codexDriver.run({repoRoot, prompt}).status).toBe("auth_failed");
});

test("a failed resume retains the error when no thread event arrives", () => {
    process.env.FAKE_OUTPUT = JSON.stringify({type: "turn.failed", error: {message: "model_not_found"}});
    expect(codexDriver.resume(claude.session_id, {repoRoot, prompt}).reason).toBe("model_not_found; resume session ID not verified");
    process.env.FAKE_OUTPUT = "";
    expect(codexDriver.resume(claude.session_id, {repoRoot, prompt}).status).toBe("no_content");
});

test("image generation diagnoses a missing marker after a completed empty response", () => {
    process.env.FAKE_OUTPUT = `bad\n${events("")}`;
    expect(runCodexImagegenBrief(prompt, join(repoRoot, "output.png"), repoRoot)).toMatchObject({
        status: "failed", image_path: null, exit_code: 0, malformed_lines: 1,
        reason: "Codex imagegen did not return the PARAX_IMAGE_SAVED marker",
    });
});

test("visual comparison finds the CLI in the user installation directory", () => {
    const bin = join(repoRoot, ".local", "bin");
    mkdirSync(bin, {recursive: true});
    const codex = WINDOWS ? "codex.exe" : "codex";
    linkSync(join(fakeBin, codex), join(bin, codex));
    const result = Bun.spawnSync([process.execPath, "-e", `
        import {analyzeVisualComparisonWithCodex} from "./lib/services/qa-visual-comparison.ts";
        console.log(analyzeVisualComparisonWithCodex("first.png", "second.png").reason);
    `], {env: {...process.env, PATH: repoRoot}});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString().trim()).toBe("codex_cli_failed_0");
    expect(call().args).toContain("--image");
});

test("image generation treats an empty stream as an incomplete turn", () => {
    process.env.FAKE_OUTPUT = "";
    expect(runCodexImagegenBrief(prompt, join(repoRoot, "output.png"), repoRoot)).toMatchObject({
        status: "failed", image_path: null, exit_code: 0, malformed_lines: 0, reason: "Codex imagegen did not complete",
    });
});

test.each(["SIGTERM", "SIGKILL"])("reports early termination by %s without calling it a timeout", (signal) => {
    process.env.FAKE_SIGNAL = signal;
    const result = codexDriver.run({repoRoot, prompt});
    expect(result.status).toBe("failed");
    expect(result.reason).toContain(signal);
});

test.each([
    ["unknown", "could not determine version"],
    ["codex 0.120.2", "known-bad version 0.120.2"],
])("imagegen writes the probe warning for %s to stderr and continues", (version, warning) => {
    const path = join(repoRoot, "output.png");
    const result = Bun.spawnSync([process.execPath, "-e", `
        import {runCodexImagegenBrief} from "./lib/agents/codex.ts";
        console.log(runCodexImagegenBrief("$imagegen", process.env.FAKE_PNG, process.env.HOME).status);
    `], {env: {...process.env, FAKE_VERSION: version, FAKE_PNG: path, FAKE_OUTPUT: events(`PARAX_IMAGE_SAVED=${path}`)}});
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString().trim()).toBe("ok");
    expect(result.stderr.toString()).toContain(warning);
});
