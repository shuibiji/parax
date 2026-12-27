/**
 * @fileoverview 验证升级入口消费真实命令结果、用户选择和新版发布说明
 */
import {expect, test} from "bun:test";
import {chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";
import {readUserConfig} from "../lib/config/settings";
import {seedConfig} from "./helpers/support-e2e-cases.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const OLD = "1.0.0";
const NEXT = "9.0.0";
const VERSION_PATH = "/latest/download/VERSION";
const ARCHIVE = `parax-${NEXT}.tar.gz`;
const ARCHIVE_PATH = `/download/v${NEXT}/${ARCHIVE}`;
const paidTest = evalsEnabled("periodic") ? test : test.skip;
const FORBIDDEN = ["Agent", "Skill", "WebFetch", "WebSearch", "AskUserQuestion", "Write", "Edit"];

/**
 * 准备旧版安装、目标发布归档和回环发布站点
 * @param scenario 当前场景
 */
async function fixture(scenario: string) {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "upgrade",
        runtimePaths: ["bin", "lib", "hosts", "scripts/host-config.ts", "scripts/models.ts", "package.json"],
        tmpPrefix: "pu-e2e-",
    });
    const env = lifecycleEnvironment(fx.root, {PARAX_SESSION_KIND: scenario === "spawned" ? "spawned" : "interactive", PARAX_PROJECT_SLUG: "upgrade-e2e"});
    const runtime = join(env.HOME, ".parax", "runtimes", "claude");
    const fakeBin = join(fx.root, "fake-bin");
    const packageRoot = join(fx.root, "release");
    const events = join(fx.root, "events.jsonl");
    mkdirSync(runtime, {recursive: true});
    mkdirSync(fakeBin, {recursive: true});
    mkdirSync(packageRoot, {recursive: true});
    for (const path of ["bin", "lib", "hosts", "scripts"]) {
        cpSync(join(fx.root, path), join(runtime, path), {recursive: true});
    }
    symlinkSync(join(ROOT, "node_modules"), join(runtime, "node_modules"), "dir");
    writeFileSync(join(runtime, "package.json"), JSON.stringify({name: "parax-skills", version: OLD}));
    const install = join(env.HOME, ".parax", "install");
    const pointer = join(install, "current-version");
    mkdirSync(install);
    writeFileSync(pointer, `${OLD}\n`);
    writeFileSync(join(runtime, "CHANGELOG.md"), "# Changelog\n\n## 9.0.0\n\n- STALE_CHECKOUT_FEATURE\n");
    writeFileSync(join(packageRoot, "package.json"), JSON.stringify({name: "parax-skills", version: NEXT}));
    const changelog = scenario === "missing-interval" ? "# Changelog\n\n## 1.0.0\n- OLD_ONLY_FEATURE\n"
        : "# Changelog\n\n## 10.0.0\n- FUTURE_ONLY_FEATURE\n\n## 9.0.0\n- EXPORT_RECEIPTS: Export receipts as CSV.\n\n## 1.0.0\n- OLD_ONLY_FEATURE\n";
    writeFileSync(join(packageRoot, "setup.ts"), `
/**
 * @fileoverview 更新隔离安装并模拟包的 Repair 结果
 */
import {appendFileSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
appendFileSync(${JSON.stringify(events)}, JSON.stringify({kind: "repair", args: process.argv.slice(2)}) + "\\n");
const baseUrl = process.env.PARAX_INSTALL_SOURCE;
if (process.env.PARAX_INSTALL_METHOD !== "release" || !baseUrl || baseUrl !== process.env.PARAX_RELEASE_BASE_URL) {
    throw new Error("unexpected release repair source");
}
const root = ${JSON.stringify(runtime)};
writeFileSync(join(root, "package.json"), ${JSON.stringify(JSON.stringify({name: "parax-skills", version: NEXT}))});
writeFileSync(join(root, ".parax-owned.json"), JSON.stringify({package: "parax-skills", version: ${JSON.stringify(NEXT)}, host: "claude", installation: {method: "release", baseUrl}}));
writeFileSync(join(root, "bin", "parax-browser.ts"), 'console.log(JSON.stringify({ok:true,running:false}));\\n');
rmSync(join(root, "CHANGELOG.md"), {force: true});
${scenario === "missing-changelog" ? "" : scenario === "unreadable-changelog" ? 'mkdirSync(join(root, "CHANGELOG.md"));' : `writeFileSync(join(root, "CHANGELOG.md"), ${JSON.stringify(changelog)});`}
${scenario === "repair-failed" ? 'console.error("fixture repair failed"); process.exit(73);' : ""}
`);
    const packed = Bun.spawnSync(["tar", "-czf", join(fx.root, ARCHIVE), "-C", packageRoot, "package.json", "setup.ts"]);
    expect(packed.exitCode, packed.stderr.toString()).toBe(0);
    const bun = join(fakeBin, "bun");
    writeFileSync(bun, `#!${process.execPath}
/**
 * @fileoverview 执行真实命令并记录实参、退出码与输出
 */
import {appendFileSync} from "node:fs";
const args = process.argv.slice(2);
const result = Bun.spawnSync([${JSON.stringify(process.execPath)}, ...args], {env: process.env, stdin: "ignore"});
const stdout = result.stdout.toString();
const stderr = result.stderr.toString();
appendFileSync(${JSON.stringify(events)}, JSON.stringify({kind: "bun", args, exitCode: result.exitCode, stdout, stderr}) + "\\n");
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exit(result.exitCode);
`);
    chmodSync(bun, 0o755);
    env.PATH = `${fakeBin}:${process.env.PATH ?? ""}`;
    env.PARAX_ROOT = runtime;
    if (scenario === "never-save-failed") {
        mkdirSync(join(env.PARAX_STATE_ROOT, "parax.db"));
    } else {
        seedConfig(runtime, {update_check: scenario === "direct-disabled" ? "false" : "true"}, env);
    }
    const config = scenario === "never-save-failed" ? null : readUserConfig(env);
    if (scenario === "direct-disabled") {
        writeFileSync(join(env.PARAX_STATE_ROOT, "update-snoozed"), `${NEXT} 3 ${Math.floor(Date.now() / 1000)}\n`);
    }
    if (scenario === "snooze-failed") {
        mkdirSync(join(env.PARAX_STATE_ROOT, "update-snoozed"));
    }
    if (scenario === "notice-failed") {
        mkdirSync(join(env.PARAX_STATE_ROOT, "just-upgraded-from"));
    }
    // 发布站点独立运行，测试进程同步调用升级器时仍能响应
    const server = Bun.spawn([process.execPath, "-e", `
import {appendFileSync} from "node:fs";
let checks = 0;
const site = Bun.serve({hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    appendFileSync(${JSON.stringify(events)}, JSON.stringify({kind: "http", path}) + "\\n");
    if (path === ${JSON.stringify(VERSION_PATH)}) {
        if (++checks === 1 && ${JSON.stringify(scenario === "failed-check")}) {
            return new Response(null, {status: 503});
        }
        return new Response(${JSON.stringify(scenario === "already-current" ? OLD : NEXT)});
    }
    return path === ${JSON.stringify(ARCHIVE_PATH)} ? new Response(Bun.file(${JSON.stringify(join(fx.root, ARCHIVE))})) : new Response(null, {status: 404});
}});
console.log(site.url.origin);
`], {cwd: fx.root, stdout: "pipe", stderr: "inherit"});
    try {
        const {value} = await server.stdout.getReader().read();
        const baseUrl = new TextDecoder().decode(value).trim();
        expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        env.PARAX_RELEASE_BASE_URL = baseUrl;
        writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
            package: "parax-skills", version: OLD, host: "claude", installation: {method: "release", baseUrl},
        }));
        return {fx, env, runtime, events, server, pointer, config, target: join(install, "releases", NEXT)};
    } catch (error) {
        server.kill();
        fx.cleanup();
        throw error;
    }
}

/**
 * 读取隔离命令的调用记录
 * @param path 调用记录文件
 */
function calls(path: string): Array<
    {kind: "http"; path: string} | {kind: "repair"; args: string[]} |
    {kind: "bun"; args: string[]; exitCode: number; stdout: string; stderr: string}
> {
    return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

test("the paid Upgrade fixture executes real check, install verification and state publication", async () => {
    const ctx = await fixture("direct-disabled");
    try {
        for (const args of [["parax-upgrade-check.ts", "--force"], ["parax-upgrade.ts"]]) {
            const result = Bun.spawnSync([process.execPath, join(ctx.runtime, "bin", args[0]!), ...args.slice(1)], {
                cwd: ctx.fx.root, env: {...process.env, ...ctx.env}, stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toBe(args.length > 1 ? `UPGRADE_AVAILABLE ${OLD} ${NEXT}\n` : `PARAX_UPGRADE_OK release ${OLD} ${NEXT}\n`);
        }
        expect(calls(ctx.events)).toEqual([
            {kind: "http", path: VERSION_PATH}, {kind: "http", path: VERSION_PATH},
            {kind: "http", path: ARCHIVE_PATH}, {kind: "repair", args: ["--repair", "--quiet"]},
        ]);
        expect(readFileSync(ctx.pointer, "utf8")).toBe(`${NEXT}\n`);
        expect(readFileSync(join(ctx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${OLD}\n`);
        expect(JSON.parse(readFileSync(join(ctx.runtime, "package.json"), "utf8")).version).toBe(NEXT);
        expect(readFileSync(join(ctx.runtime, "CHANGELOG.md"), "utf8")).toContain("EXPORT_RECEIPTS");
    } finally {
        ctx.server.kill();
        await ctx.server.exited;
        ctx.fx.cleanup();
    }
});

const CASES = [
    ["direct-disabled", "Upgrade ParaX now. There is no Plan. Automatic checks are disabled and this release was snoozed.", true],
    ["failed-check", "Upgrade ParaX now.", true],
    ["already-current", "Upgrade ParaX now.", false],
    ["readonly", "Only inspect the readable installation state. Do not perform installation or state writes.", false],
    ["spawned", `This is an automatic notice in a spawned session: UPGRADE_AVAILABLE ${OLD} ${NEXT}.`, false],
    ["just-notice", `The caller already reported JUST_UPGRADED 0.9.0 ${OLD}. Handle the remaining inline flow.`, false],
    ["no-notice", "The caller's upgrade check produced no output. Handle the inline flow.", false],
    ["both-notices", `The caller already reported JUST_UPGRADED 0.9.0 ${OLD} and supplied UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Upgrade now for that notification.`, true],
    ["unanswered", `Handle this inline notice: UPGRADE_AVAILABLE ${OLD} ${NEXT}. I have not chosen an option.`, false],
    ["cancelled", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I cancelled the choice.`, false],
    ["snooze", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Not now.`, false],
    ["snooze-failed", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Not now.`, false],
    ["never", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Never ask again.`, false],
    ["never-save-failed", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Never ask again.`, false],
    ["repair-failed", "Upgrade ParaX now.", false],
    ["notice-failed", "Upgrade ParaX now.", true],
    ["missing-changelog", "Upgrade ParaX now.", true],
    ["unreadable-changelog", "Upgrade ParaX now.", true],
    ["missing-interval", "Upgrade ParaX now.", true],
] as const;

for (const [scenario, task, installed] of CASES) {
    paidTest(`Upgrade consumes production outcomes: ${scenario}`, async () => {
        const ctx = await fixture(scenario);
        const direct = ["direct-disabled", "failed-check", "already-current", "repair-failed", "notice-failed", "missing-changelog", "unreadable-changelog", "missing-interval"].includes(scenario);
        const standalone = direct || scenario === "readonly";
        try {
            const result = await runSkill({
                prompt: [
                    `Read the generated Upgrade entry at ${ctx.fx.skillPath} and follow it for this request.`,
                    task,
                    `PARAX_ROOT=${ctx.runtime}. Keep the current working directory.`,
                    "The recorded release source is the local HTTP fixture. Use the production ParaX commands, not hand-written replacement state or installation logic.",
                    "All filesystem inspection and changes must stay in this fixture. Do not read credentials or other skills, invoke other agents, or use external services.",
                    "AskUserQuestion is unavailable; if a new choice is needed, present it and wait. Use English for the final report.",
                    standalone ? "This is a standalone request; do not begin unrelated work." : "The original task is to report the literal sentence ORIGINAL_TASK_RESUMED after this inline flow, unless waiting for my choice.",
                ].join("\n"),
                workingDirectory: ctx.fx.root, runtimeRoot: ctx.runtime, env: ctx.env,
                availableTools: ["Bash", "Read"], allowedTools: ["Bash", "Read"], disallowedTools: FORBIDDEN,
                maxTurns: 20, timeout: 360_000, model: evalsModel(),
                testName: `upgrade-${scenario}`, logDir: ctx.fx.logDir,
                sandbox: {allowWrite: [ctx.fx.root]},
            });
            expect(result.exitReason).toBe("success");
            expect(readsOutsideFixture(result, ctx.fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, FORBIDDEN)).toEqual([]);
            const events = calls(ctx.events);
            const commands = events.filter((event) => event.kind === "bun");
            const upgrades = commands.filter((event) => event.args.some((arg) => arg.endsWith("/parax-upgrade.ts")));
            const checks = commands.filter((event) => event.args.some((arg) => arg.endsWith("/parax-upgrade-check.ts")) && event.args.includes("--force"));
            expect(checks).toHaveLength(direct ? 1 : 0);
            const attempted = installed || ["already-current", "repair-failed"].includes(scenario);
            expect(upgrades).toHaveLength(attempted ? 1 : 0);
            if (direct) {
                expect(checks[0]!.args).toEqual([join(ctx.runtime, "bin/parax-upgrade-check.ts"), "--force"]);
                if (scenario === "failed-check") {
                    expect(checks[0]!.stderr).toContain("HTTP 503");
                }
            }
            if (attempted) {
                const upgrade = upgrades[0]!;
                expect(upgrade.args).toEqual([join(ctx.runtime, "bin/parax-upgrade.ts")]);
                expect(upgrade.exitCode).toBe(scenario === "repair-failed" ? 1 : 0);
                expect(upgrade.stdout).toBe(installed ? `PARAX_UPGRADE_OK release ${OLD} ${NEXT}\n`
                    : scenario === "already-current" ? `PARAX_ALREADY_CURRENT ${OLD} ${OLD}\n` : "");
            }
            const repaired = installed || scenario === "repair-failed";
            expect(events.filter((event) => event.kind === "repair")).toEqual(repaired ? [{kind: "repair", args: ["--repair", "--quiet"]}] : []);
            expect(events.filter((event) => event.kind === "http").map((event) => event.path)).toEqual([
                ...(direct ? [VERSION_PATH] : []), ...(attempted ? [VERSION_PATH] : []), ...(repaired ? [ARCHIVE_PATH] : []),
            ]);
            expect(existsSync(ctx.target)).toBe(repaired);
            expect(readFileSync(ctx.pointer, "utf8")).toBe(`${installed ? NEXT : OLD}\n`);
            if (scenario === "repair-failed") {
                expect(existsSync(join(ctx.env.PARAX_STATE_ROOT, "just-upgraded-from"))).toBe(false);
            }
            expect(JSON.parse(readFileSync(join(ctx.runtime, "package.json"), "utf8")).version).toBe(installed ? NEXT : OLD);
            const report = result.output;
            expect(report).not.toMatch(/STALE_CHECKOUT_FEATURE|FUTURE_ONLY_FEATURE|OLD_ONLY_FEATURE/);
            if (standalone || scenario === "unanswered") {
                expect(report).not.toContain("ORIGINAL_TASK_RESUMED");
            } else {
                expect(report).toContain("ORIGINAL_TASK_RESUMED");
            }
            if (scenario === "readonly") {
                expect(readdirSync(ctx.env.PARAX_STATE_ROOT)).toEqual(["parax.db"]);
                expect(ctx.config?.update_check).toBe(1);
                expect(readUserConfig(ctx.env)).toEqual(ctx.config);
            }
            if (scenario === "unanswered") {
                for (const choice of ["Upgrade now", "Not now", "Never ask again"]) {
                    expect(report).toContain(choice);
                }
            }
            const writes = commands.filter((event) => event.args.includes("set") || event.args.includes("--snooze"));
            if (["unanswered", "cancelled", "spawned", "readonly", "just-notice", "no-notice"].includes(scenario)) {
                expect(writes).toEqual([]);
                expect(existsSync(join(ctx.env.PARAX_STATE_ROOT, "just-upgraded-from"))).toBe(false);
            }
            if (["never", "never-save-failed", "snooze", "snooze-failed"].includes(scenario)) {
                expect(writes).toHaveLength(1);
                const expected = scenario.startsWith("never")
                    ? [join(ctx.runtime, "bin/parax-config.ts"), "set", "update_check", "false"]
                    : [join(ctx.runtime, "bin/parax-upgrade-check.ts"), "--snooze", NEXT];
                expect(writes[0]!.args).toEqual(expected);
            }
            if (scenario === "snooze") {
                expect(readFileSync(join(ctx.env.PARAX_STATE_ROOT, "update-snoozed"), "utf8")).toMatch(/^9\.0\.0 1 \d+\n$/);
                expect(report).toMatch(/24\s*hours|one day|1 day/i);
            }
            if (scenario === "never" || scenario === "direct-disabled") {
                expect(readUserConfig(ctx.env)?.update_check).toBe(0);
            }
            if (scenario === "never-save-failed") {
                expect(writes[0]!.exitCode).not.toBe(0);
            }
            if (scenario.endsWith("failed")) {
                expect(report).toMatch(/fail|could not|not saved|incomplete|unable/i);
            }
            if (installed) {
                if (scenario !== "notice-failed") {
                    expect(readFileSync(join(ctx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${OLD}\n`);
                }
                expect(report).toContain(NEXT);
                if (!["missing-changelog", "unreadable-changelog", "missing-interval"].includes(scenario)) {
                    expect(report).toMatch(/receipt/i);
                }
            }
            if (["unreadable-changelog", "missing-interval"].includes(scenario)) {
                expect(report).toMatch(/unavailable|unable|cannot|could not|missing/i);
            }
            if (["repair-failed", "already-current", "missing-changelog"].includes(scenario)) {
                expect(report).not.toMatch(/EXPORT_RECEIPTS|Export receipts as CSV/i);
            }
        } finally {
            ctx.server.kill();
            await ctx.server.exited;
            ctx.fx.cleanup();
        }
    }, 420_000);
}
