/**
 * @fileoverview 验证 AGY 插件的安装、体检、升级和卸载及三家宿主的恢复入口
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {buildMonitorSnapshot} from "../lib/orchestrator/monitor-view.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = [process.execPath, join(ROOT, "bin/parax.ts")];
let sandbox: string;
let env: LifecycleEnvironment;
let plugin: string;
let runtime: string;
let instructions: string;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "agy-"));
    const home = join(sandbox, "home");
    const gemini = join(home, ".gemini");
    env = lifecycleEnvironment(sandbox, {
        USERPROFILE: home,
        GEMINI_HOME: gemini,
        PATH: process.env.PATH!,
        PARAX_INSTALL_METHOD: "release",
    });
    plugin = join(gemini, "config/plugins/parax");
    runtime = join(home, ".parax/runtimes/agy");
    mkdirSync(gemini);
    instructions = join(gemini, "GEMINI.md");
    writeFileSync(instructions, "User rules\n");
});

afterEach(() => {
    try {
        expect(readFileSync(instructions, "utf8")).toBe("User rules\n");
    } finally {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

/**
 * 在隔离目录运行命令并核对退出码
 * @param command 命令和参数
 * @param code 预期退出码
 */
function run(command: string[], code = 0): string {
    const result = Bun.spawnSync(command, {cwd: sandbox, env});
    const output = result.stdout.toString();
    expect(result.exitCode, output + result.stderr.toString()).toBe(code);
    return code === 0 ? output : output + result.stderr.toString();
}

test("installs final paths before splitting, passes strict AGY validation and preserves disablement", () => {
    run([...CLI, "setup", "--host", "agy"]);
    const skills = join(plugin, "skills");
    expect(readdirSync(skills)).toHaveLength(29);
    const docs = [...new Bun.Glob("**/*.md").scanSync({cwd: skills})];
    expect(docs.some(file => file.endsWith("references/part-01.md"))).toBe(true);
    let content = "";
    for (const file of docs) {
        const text = readFileSync(join(skills, file), "utf8");
        expect(Buffer.byteLength(text), file).toBeLessThanOrEqual(46_080);
        expect(text.split("\n").length - 1, file).toBeLessThanOrEqual(800);
        if (file.endsWith("SKILL.md")) {
            expect(Buffer.byteLength(text.slice(text.indexOf("\n---\n") + 5)), file).toBeLessThanOrEqual(24_000);
        }
        content += text;
    }
    expect(content).toContain(`${runtime.replaceAll("\\", "/")}/bin/`);
    expect(content).toContain(`${skills.replaceAll("\\", "/")}/parax-plan-review/SKILL.md`);
    expect(content).not.toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/agy}");
    expect(content).not.toContain("${PARAX_SKILLS_ROOT:-$HOME/.gemini/config/plugins/parax/skills}");
    // 短路径下首块能放下的正文，换成长路径后必须重新分块
    const longHome = join(sandbox, "x".repeat(108));
    const longGemini = join(longHome, ".gemini");
    const long = Bun.spawnSync([...CLI, "setup", "--host", "agy"], {
        cwd: sandbox, env: {...env, HOME: longHome, USERPROFILE: longHome, GEMINI_HOME: longGemini},
    });
    expect(long.exitCode, long.stderr.toString()).toBe(0);
    const first = "config/plugins/parax/skills/parax-plan/references/part-01.md";
    const longPath = longHome.replaceAll("\\", "/");
    const expanded = readFileSync(join(env.GEMINI_HOME!, first), "utf8").replaceAll(env.HOME.replaceAll("\\", "/"), longPath);
    const installedPart = readFileSync(join(longGemini, first), "utf8");
    expect(Buffer.byteLength(expanded)).toBeGreaterThan(46_080);
    expect(Buffer.byteLength(installedPart)).toBeLessThanOrEqual(46_080);
    expect(installedPart).toContain(`${longPath}/.parax/runtimes/agy/bin/`);
    expect(expanded.startsWith(installedPart)).toBe(true);
    const references = join(longGemini, "config/plugins/parax/skills/parax-plan/references");
    const parts = readdirSync(references).filter(file => /^part-\d+\.md$/.test(file)).sort().slice(1);
    const remainder = parts.map(file => readFileSync(join(references, file), "utf8")).join("");
    expect(remainder).toStartWith(expanded.slice(installedPart.length));
    const validation = JSON.parse(run(["agy", "plugin", "validate", plugin, "--strict", "--json"]));
    expect(validation.components).toMatchObject({hooks: 4, rules: 1, skills: 29});
    expect(validation.findings.filter((row: {severity: string}) => ["error", "warning"].includes(row.severity))).toEqual([]);
    /**
     * 从已安装插件中取出唯一的 ParaX 记录
     */
    function installedPlugin() {
        const rows = JSON.parse(run(["agy", "plugin", "list", "--json"])).filter((row: {name: string}) => row.name === "parax");
        expect(rows).toHaveLength(1);
        return rows[0];
    }
    const listed = installedPlugin();
    expect(listed).toMatchObject({name: "parax", enabled: true, path: plugin, rules: ["AGENTS.md"]});
    expect(listed.skills).toHaveLength(29);
    expect(listed.hooks).toHaveLength(4);
    const alternate = join(sandbox, "alternate");
    const installed = Bun.spawnSync(["agy", "plugin", "install", plugin], {
        cwd: sandbox, env: {...env, HOME: alternate, USERPROFILE: alternate, GEMINI_HOME: join(alternate, ".gemini")},
    });
    expect(installed.exitCode, installed.stderr.toString()).toBe(0);
    expect(existsSync(join(alternate, ".gemini/config/plugins/parax/plugin.json"))).toBe(true);
    run(["agy", "plugin", "disable", "parax"]);
    run([...CLI, "setup", "--host", "agy"]);
    expect(installedPlugin().enabled).toBe(false);
    run([...CLI, "uninstall", "--host", "agy", "--force"]);
    expect(existsSync(plugin)).toBe(false);
    expect(existsSync(runtime)).toBe(false);
    expect(existsSync(join(env.HOME, ".parax/runtimes"))).toBe(false);
    expect(JSON.parse(run(["agy", "plugin", "list", "--json"]))).toEqual([]);
}, 30_000);

test("auto selects AGY when it is the only native host", () => {
    symlinkSync(Bun.which("agy")!, join(sandbox, "agy"));
    const path = env.PATH!.split(delimiter).filter(dir => !Bun.which("claude", {PATH: dir}) && !Bun.which("codex", {PATH: dir}));
    env.PATH = [sandbox, ...path].join(delimiter);
    expect(run([...CLI, "setup", "--host", "auto"])).toContain("Google Antigravity: ready");
    expect(existsSync(join(plugin, "hooks.json"))).toBe(true);
    expect(existsSync(join(env.HOME, ".parax/runtimes/claude"))).toBe(false);
    expect(existsSync(join(env.HOME, ".parax/runtimes/codex"))).toBe(false);
}, 30_000);

test("checks all three hosts, repairs AGY and removes only the selected integration", () => {
    run([...CLI, "setup", "--host", "all"]);
    const doctor = run([...CLI, "doctor"]);
    expect(doctor).toContain("Installed hosts: claude, codex, agy");
    expect(doctor).toContain("Google Antigravity skills 29/29");
    expect(doctor).toContain("AGY plugin hooks 4/4");
    expect(doctor).toContain("AGY CLI available");
    expect(doctor).toContain("AGY plugin routing");
    writeFileSync(join(plugin, "hooks.json"), "{}");
    rmSync(join(plugin, "rules/AGENTS.md"));
    rmSync(join(plugin, "skills/parax-plan/references/part-01.md"));
    rmSync(join(plugin, "skills/parax-review/SKILL.md"));
    const entry = join(plugin, "skills/parax-ship/SKILL.md");
    rmSync(entry);
    mkdirSync(entry);
    const damaged = run([...CLI, "doctor"], 1);
    expect(damaged).toContain("OpenAI Codex CLI skills 29/29");
    expect(damaged).toContain("AGY skill unreadable: parax-ship/SKILL.md");
    expect(damaged).toContain("[fail] AGY plugin hooks");
    expect(damaged).toContain("[fail] AGY plugin routing");
    expect(damaged).toContain("AGY skill part missing: parax-plan/references/part-01.md");
    expect(damaged).toContain("Google Antigravity skills 26/29");
    mkdirSync(join(plugin, "rules/AGENTS.md"));
    const unreadable = run([...CLI, "doctor"], 1);
    expect(unreadable).toContain("AGY plugin routing unreadable");
    expect(unreadable).toContain("AGY skill unreadable: parax-ship/SKILL.md");
    run([...CLI, "setup", "--repair"]);
    expect(run([...CLI, "doctor"])).toContain("[ok] AGY plugin hooks 4/4");
    const hooks = join(env.CODEX_HOME, "hooks.json");
    const before = readFileSync(hooks, "utf8");
    run([...CLI, "uninstall", "--host", "agy", "--force"]);
    expect(run([...CLI, "uninstall", "--host", "agy", "--force"])).toContain("AGY integration is not installed");
    expect(readFileSync(hooks, "utf8")).toBe(before);
    expect(existsSync(join(env.HOME, ".parax/runtimes/claude"))).toBe(true);
    expect(existsSync(join(env.HOME, ".parax/runtimes/codex"))).toBe(true);
    expect(existsSync(runtime)).toBe(false);
    expect(existsSync(plugin)).toBe(false);
}, 60_000);

test("lays out AGY without a CLI and removes its plugin on full uninstall", () => {
    env.PATH = env.PATH!.split(delimiter).filter(dir => !Bun.which("agy", {PATH: dir})).join(delimiter);
    expect(run([...CLI, "setup", "--host", "agy"])).toContain("install agy manually");
    expect(run([...CLI, "doctor"])).toContain("[warn] AGY CLI not detected");
    expect(existsSync(join(plugin, "plugin.json"))).toBe(true);
    run([...CLI, "uninstall", "--force"]);
    expect(existsSync(plugin)).toBe(false);
    expect(existsSync(runtime)).toBe(false);
}, 30_000);

test("preserves a foreign plugin with the same name on setup and uninstall", () => {
    mkdirSync(plugin, {recursive: true});
    const manifest = join(plugin, "plugin.json");
    const foreign = JSON.stringify({name: "parax", version: "1.0.0", description: "Other plugin"});
    writeFileSync(manifest, foreign);
    expect(run([...CLI, "setup", "--host", "agy"], 1)).toContain("foreign AGY plugin");
    expect(existsSync(runtime)).toBe(false);
    run([...CLI, "uninstall", "--host", "agy", "--force"]);
    expect(readFileSync(manifest, "utf8")).toBe(foreign);
    env.PARAX_STATE_ROOT = "home/.parax";
    mkdirSync(runtime, {recursive: true});
    writeFileSync(join(runtime, "sentinel"), "keep");
    const state = join(env.HOME, ".parax/last-update-check");
    writeFileSync(state, "cached");
    expect(run([...CLI, "uninstall", "--force"], 1)).toContain("ParaX state root must be absolute");
    expect(existsSync(state)).toBe(true);
    expect(readFileSync(join(runtime, "sentinel"), "utf8")).toBe("keep");
    env.PARAX_STATE_ROOT = join(env.HOME, ".parax");
    run([...CLI, "uninstall", "--force"]);
    expect(existsSync(state)).toBe(false);
    expect(readFileSync(manifest, "utf8")).toBe(foreign);
    expect(readFileSync(join(runtime, "sentinel"), "utf8")).toBe("keep");
}, 30_000);

test("rejects relative Gemini roots and protects a Gemini home inside the state directory", () => {
    env.GEMINI_HOME = "relative";
    expect(run([...CLI, "setup", "--host", "agy"], 1)).toContain("absolute path");
    expect(existsSync(runtime)).toBe(false);
    const doctor = run([...CLI, "doctor"], 1);
    expect(doctor).toContain("Claude Code not installed");
    expect(doctor).toContain("OpenAI Codex CLI not installed");
    expect(doctor).toContain("absolute path");
    expect(doctor).toContain("UNHEALTHY");
    env.GEMINI_HOME = join(sandbox, "parax-state/gemini");
    env.PARAX_STATE_ROOT = join(sandbox, "parax-state");
    mkdirSync(env.GEMINI_HOME, {recursive: true});
    const rules = join(env.GEMINI_HOME, "GEMINI.md");
    writeFileSync(rules, "keep");
    expect(run([...CLI, "uninstall", "--force"], 1)).toContain("unsafe PARAX_STATE_ROOT");
    expect(readFileSync(rules, "utf8")).toBe("keep");
}, 30_000);

test("protects the Gemini home inside a release even with keep-state", () => {
    const release = join(env.HOME, ".parax/install/releases/1.0.0");
    env.GEMINI_HOME = join(release, "gemini");
    mkdirSync(env.GEMINI_HOME, {recursive: true});
    writeFileSync(join(release, "package.json"), '{"name":"parax-skills","version":"1.0.0"}');
    expect(run([...CLI, "uninstall", "--force", "--keep-state"], 1)).toContain("unsafe PARAX_INSTALL_ROOT");
    expect(existsSync(env.GEMINI_HOME)).toBe(true);
});

test("diagnoses the Codex sign-in file type and default path", () => {
    run([...CLI, "setup", "--host", "agy"]);
    const file = join(env.CODEX_HOME, "auth.json");
    mkdirSync(file);
    expect(run([...CLI, "doctor"])).toContain("Codex second voice requires sign-in");
    rmSync(file, {recursive: true});
    writeFileSync(file, "{}");
    env.CODEX_HOME = "";
    expect(run([...CLI, "doctor"])).toContain("Codex second voice CLI and credentials detected");
    expect(existsSync(join(env.HOME, ".codex/tmp"))).toBe(false);
}, 30_000);

test("does not offer repair for a foreign plugin that replaced the AGY integration", () => {
    run([...CLI, "setup", "--host", "agy"]);
    rmSync(plugin, {recursive: true});
    mkdirSync(plugin);
    writeFileSync(join(plugin, "plugin.json"), '{"name":"parax"}');
    const doctor = run([...CLI, "doctor"], 1);
    expect(doctor).toContain("foreign AGY plugin");
    expect(doctor).not.toContain("Repair:");
    rmSync(join(runtime, "bin"), {recursive: true});
    const damaged = run([...CLI, "doctor"], 1);
    expect(damaged).toContain("runtime asset missing: bin");
    expect(damaged).toContain("foreign AGY plugin");
    expect(damaged).not.toContain("Repair:");
    run([...CLI, "uninstall", "--host", "agy", "--force"]);
    expect(existsSync(runtime)).toBe(false);
    expect(existsSync(join(plugin, "plugin.json"))).toBe(true);
}, 30_000);

test("leaves a mismatched host marker at the legacy Codex path alone", () => {
    const legacy = join(env.HOME, ".codex/skills/parax");
    mkdirSync(legacy, {recursive: true});
    const marker = join(legacy, ".parax-owned.json");
    writeFileSync(marker, JSON.stringify({
        package: "parax-skills", version: "1.0.0", host: "agy",
        installation: {method: "release", baseUrl: "https://example.test/releases"},
    }));
    expect(run([...CLI, "setup", "--repair"], 1)).toContain("no parax-owned host installation found");
    expect(run([...CLI, "upgrade"], 1)).toContain("no parax-owned host installation found");
    run([...CLI, "setup", "--host", "codex"]);
    expect(run([...CLI, "doctor"])).toContain("OpenAI Codex CLI skills 29/29");
    run([...CLI, "uninstall", "--force"]);
    expect(existsSync(marker)).toBe(true);
}, 30_000);

test("refreshes the AGY release and rolls back both trees on failed repair", () => {
    run([...CLI, "setup", "--host", "agy"]);
    const install = join(env.HOME, ".parax/install");
    const releases = join(install, "releases");
    const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const broken = join(releases, "2.0.0");
    mkdirSync(broken, {recursive: true});
    symlinkSync(ROOT, join(releases, manifest.version), "dir");
    const rules = join(plugin, "rules/AGENTS.md");
    const original = readFileSync(rules, "utf8");
    rmSync(rules);
    run([...CLI, "upgrade", "--version", manifest.version]);
    expect(readFileSync(rules, "utf8")).toBe(original);
    writeFileSync(join(broken, "package.json"), JSON.stringify({name: manifest.name, version: "2.0.0"}));
    writeFileSync(join(broken, "setup.ts"), `
        import {rmSync} from "node:fs";
        rmSync(${JSON.stringify(rules)});
        rmSync(${JSON.stringify(join(runtime, "package.json"))});
        process.exit(1);
    `);
    const failure = run([...CLI, "upgrade", "--version", "2.0.0"], 1);
    expect(failure).toContain("host repair failed");
    expect(failure).toContain("Runtime copies and the AGY plugin were restored");
    expect(readFileSync(rules, "utf8")).toBe(original);
    expect(JSON.parse(readFileSync(join(runtime, "package.json"), "utf8")).version).toBe(manifest.version);
    expect(readFileSync(join(install, "current-version"), "utf8").trim()).toBe(manifest.version);
}, 30_000);

test("routes recovery status and cancellation by host and defaults to Claude", async () => {
    const sessions = join(env.PARAX_STATE_ROOT, "codex-recovery/sessions");
    mkdirSync(sessions, {recursive: true});
    const record = {sessionId: "sample", status: "failed"};
    writeFileSync(join(sessions, "sample.json"), JSON.stringify(record));
    writeFileSync(join(sessions, "broken.json"), '{"sessionId":');
    writeFileSync(join(sessions, "array.json"), "[]");
    writeFileSync(join(sessions, "null.json"), "null");
    writeFileSync(join(sessions, "number.json"), "1");
    mkdirSync(join(sessions, "unreadable.json"));
    const claude = {sessions: 0, waiting: 0, resuming: 0, stale: 0, malformed: 0, records: []};
    expect(JSON.parse(run([...CLI, "recovery", "status"]))).toEqual(claude);
    expect(JSON.parse(run([...CLI, "recovery", "status", "--host", "claude"]))).toEqual(claude);
    expect(JSON.parse(run([...CLI, "recovery", "--host", "codex", "status"]))).toEqual({sessions: 1, records: [record]});
    expect((await buildMonitorSnapshot("sample", {}, env)).recovery).toMatchObject([{host: "codex", ...record}]);
    expect(JSON.parse(run([...CLI, "recovery", "cancel", "sample", "--host", "codex"])).cancelled).toBe(true);
    expect(JSON.parse(run([...CLI, "recovery", "status", "--host", "codex"]))).toEqual({sessions: 0, records: []});
    expect(run([...CLI, "recovery", "--host", "unknown", "status"], 2)).toContain("Usage:");
});

test("reports inline AGY recovery without creating or cancelling queued sessions", () => {
    const status = [...CLI, "recovery", "--host", "agy", "status"];
    expect(JSON.parse(run(status))).toEqual({enabled: true, mode: "inline_hook", sessions: 0, records: []});
    expect(JSON.parse(run([...CLI, "recovery", "cancel", "sample", "--host", "agy"], 1))).toEqual({
        cancelled: false, reason: "agy uses inline hook recovery with no queued sessions",
    });
    expect(readdirSync(env.PARAX_STATE_ROOT)).toEqual([]);
    run([...CLI, "config", "set", "api_recovery_enabled", "false"]);
    expect(JSON.parse(run(status))).toEqual({enabled: false, mode: "inline_hook", sessions: 0, records: []});
});
