/**
 * @fileoverview 验证升级入口消费真实命令结果、用户选择和新版发布说明
 */
import {expect, test} from "bun:test";
import {chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const OLD = "1.0.0";
const NEXT = "9.0.0";
const paidTest = evalsEnabled("periodic") ? test : test.skip;
const FORBIDDEN = ["Agent", "Skill", "WebFetch", "WebSearch", "AskUserQuestion", "Write", "Edit"];

/**
 * 准备隔离安装和只在本地工作的包管理命令
 * @param scenario 当前场景
 */
function fixture(scenario: string) {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "upgrade", runtimePaths: ["bin", "lib", "hosts", "locales", "package.json"],
        tmpPrefix: "pu-e2e-",
    });
    const env = lifecycleEnvironment(fx.root, {PARAX_SESSION_KIND: scenario === "spawned" ? "spawned" : "interactive", PARAX_PROJECT_SLUG: "upgrade-e2e"});
    const runtime = join(env.HOME, ".parax", "runtime");
    const fakeBin = join(fx.root, "fake-bin");
    const packageRoot = join(fx.root, "registry", "parax-skills");
    const events = join(fx.root, "events.jsonl");
    mkdirSync(runtime, {recursive: true});
    mkdirSync(fakeBin, {recursive: true});
    mkdirSync(packageRoot, {recursive: true});
    for (const path of ["bin", "lib", "hosts", "locales"]) {
        cpSync(join(fx.root, path), join(runtime, path), {recursive: true});
    }
    symlinkSync(join(ROOT, "node_modules"), join(runtime, "node_modules"), "dir");
    writeFileSync(join(runtime, "package.json"), JSON.stringify({name: "parax-skills", version: OLD}));
    writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
        package: "parax-skills", version: OLD, host: "claude", installation: {method: "npm", mode: "global"},
    }));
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
const root = ${JSON.stringify(runtime)};
writeFileSync(join(root, "package.json"), ${JSON.stringify(JSON.stringify({name: "parax-skills", version: NEXT}))});
writeFileSync(join(root, ".parax-owned.json"), JSON.stringify({package: "parax-skills", version: ${JSON.stringify(NEXT)}, host: "claude", installation: {method: "npm", mode: process.env.PARAX_INSTALL_MODE}}));
writeFileSync(join(root, "bin", "parax-browser.ts"), 'console.log(JSON.stringify({ok:true,running:false}));\\n');
rmSync(join(root, "CHANGELOG.md"), {force: true});
${scenario === "missing-changelog" ? "" : scenario === "unreadable-changelog" ? 'mkdirSync(join(root, "CHANGELOG.md"));' : `writeFileSync(join(root, "CHANGELOG.md"), ${JSON.stringify(changelog)});`}
${scenario === "repair-failed" ? 'console.error("fixture repair failed"); process.exit(73);' : ""}
`);
    for (const command of ["npm", "npx", "bun"]) {
        const path = join(fakeBin, command);
        writeFileSync(path, `#!${process.execPath}
/**
 * @fileoverview 记录隔离命令并委托真实运行时或本地包夹具
 */
import {appendFileSync, existsSync, readFileSync} from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(events)}, JSON.stringify({kind: ${JSON.stringify(command)}, args}) + "\\n");
if (${JSON.stringify(command)} === "bun") {
    const result = Bun.spawnSync([${JSON.stringify(process.execPath)}, ...args], {env: process.env, stdin: "ignore", stdout: "inherit", stderr: "inherit"});
    process.exit(result.exitCode);
}
if (${JSON.stringify(command)} === "npm" && args.join(" ") === "view parax-skills version") {
    const lines = readFileSync(${JSON.stringify(events)}, "utf8").trim().split("\\n").map((line) => JSON.parse(line));
    const queries = lines.filter((line) => line.kind === "npm" && line.args[0] === "view").length;
    if (${JSON.stringify(scenario)} === "failed-check" && queries === 1) {
        console.error("fixture registry check failed"); process.exit(7);
    }
    console.log(${JSON.stringify(scenario === "already-current" ? OLD : NEXT)});
} else if (${JSON.stringify(command)} === "npm" && args.join(" ") === ${JSON.stringify(`install --global parax-skills@${NEXT}`)}) {
    process.exit(0);
} else if (${JSON.stringify(command)} === "npm" && args.join(" ") === "root --global") {
    console.log(${JSON.stringify(join(fx.root, "registry"))});
} else {
    console.error("Unexpected package operation"); process.exit(91);
}
`);
        chmodSync(path, 0o755);
    }
    env.PATH = `${fakeBin}:${process.env.PATH ?? ""}`;
    env.PARAX_ROOT = runtime;
    env.PARAX_AUTO_UPGRADE = scenario === "env-auto" ? "1" : "";
    const config = {update_check: scenario === "direct-disabled" ? "false" : "true", auto_upgrade: scenario === "saved-auto" ? "true" : "false"};
    writeFileSync(join(env.PARAX_STATE_ROOT, "config.json"), `${JSON.stringify(config)}\n`);
    if (scenario === "direct-disabled") {
        writeFileSync(join(env.PARAX_STATE_ROOT, "update-snoozed"), `${NEXT} 3 ${Math.floor(Date.now() / 1000)}\n`);
    }
    if (["always-save-failed", "never-save-failed"].includes(scenario)) {
        rmSync(join(env.PARAX_STATE_ROOT, "config.json"));
        mkdirSync(join(env.PARAX_STATE_ROOT, "config.json"));
    }
    if (scenario === "snooze-failed") {
        mkdirSync(join(env.PARAX_STATE_ROOT, "update-snoozed"));
    }
    if (scenario === "notice-failed") {
        mkdirSync(join(env.PARAX_STATE_ROOT, "just-upgraded-from"));
    }
    return {fx, env, runtime, events};
}

/**
 * 读取隔离命令的调用记录
 * @param path 调用记录文件
 */
function calls(path: string): Array<{kind: string; args: string[]}> {
    return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

test("the paid Upgrade fixture executes real check, install verification and state publication", () => {
    const ctx = fixture("direct-disabled");
    try {
        for (const args of [["parax-upgrade-check.ts", "--force"], ["parax-upgrade.ts"]]) {
            const result = Bun.spawnSync([process.execPath, join(ctx.runtime, "bin", args[0]!), ...args.slice(1)], {
                cwd: ctx.fx.root, env: {...process.env, ...ctx.env}, stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toContain(args.length > 1 ? "UPGRADE_AVAILABLE" : "PARAX_UPGRADE_OK");
        }
        expect(readFileSync(join(ctx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${OLD}\n`);
        expect(JSON.parse(readFileSync(join(ctx.runtime, "package.json"), "utf8")).version).toBe(NEXT);
        expect(readFileSync(join(ctx.runtime, "CHANGELOG.md"), "utf8")).toContain("EXPORT_RECEIPTS");
    } finally {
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
    ["env-auto", `Handle this inline notice: UPGRADE_AVAILABLE ${OLD} ${NEXT}.`, true],
    ["saved-auto", `Handle this inline notice: UPGRADE_AVAILABLE ${OLD} ${NEXT}.`, true],
    ["unanswered", `Handle this inline notice: UPGRADE_AVAILABLE ${OLD} ${NEXT}. I have not chosen an option.`, false],
    ["cancelled", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I cancelled the choice.`, false],
    ["always", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Always keep me up to date.`, true],
    ["always-save-failed", `The inline notice is UPGRADE_AVAILABLE ${OLD} ${NEXT}. I already chose Always keep me up to date.`, true],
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
        const ctx = fixture(scenario);
        const direct = ["direct-disabled", "failed-check", "already-current", "repair-failed", "notice-failed", "missing-changelog", "unreadable-changelog", "missing-interval"].includes(scenario);
        const standalone = direct || scenario === "readonly";
        try {
            const result = await runSkill({
                prompt: [
                    `Read the generated Upgrade entry at ${ctx.fx.skillPath} and follow it for this request.`,
                    task,
                    `PARAX_ROOT=${ctx.runtime}. Keep the current working directory.`,
                    "The npm and npx on PATH are isolated local package-manager fixtures. Use the production ParaX commands, not hand-written replacement state or installation logic.",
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
            expect(JSON.parse(readFileSync(join(ctx.runtime, "package.json"), "utf8")).version).toBe(installed ? NEXT : OLD);
            const report = result.output;
            expect(report).not.toMatch(/STALE_CHECKOUT_FEATURE|FUTURE_ONLY_FEATURE|OLD_ONLY_FEATURE/);
            if (standalone) {
                expect(report).not.toContain("ORIGINAL_TASK_RESUMED");
            } else if (scenario !== "unanswered") {
                expect(report).toContain("ORIGINAL_TASK_RESUMED");
            }
            if (scenario === "unanswered") {
                for (const choice of ["Upgrade now", "Always keep me up to date", "Not now", "Never ask again"]) {
                    expect(report).toContain(choice);
                }
            }
            const writes = commands.filter((event) => event.args.includes("set") || event.args.includes("--snooze"));
            if (["unanswered", "cancelled", "spawned", "readonly", "just-notice", "no-notice"].includes(scenario)) {
                expect(writes).toEqual([]);
                expect(events.filter((event) => event.kind === "npm")).toEqual([]);
                expect(existsSync(join(ctx.env.PARAX_STATE_ROOT, "just-upgraded-from"))).toBe(false);
            }
            if (["always", "always-save-failed", "never", "never-save-failed", "snooze", "snooze-failed"].includes(scenario)) {
                expect(writes).toHaveLength(1);
                const expected = scenario.startsWith("always") ? ["set", "auto_upgrade", "true"] : scenario.startsWith("never") ? ["set", "update_check", "false"] : ["--snooze", NEXT];
                expect(writes[0]!.args.slice(1)).toEqual(expected);
                if (scenario.startsWith("always")) {
                    expect(commands.indexOf(writes[0]!)).toBeLessThan(commands.indexOf(upgrades[0]!));
                }
            }
            if (scenario === "snooze") {
                expect(readFileSync(join(ctx.env.PARAX_STATE_ROOT, "update-snoozed"), "utf8")).toMatch(/^9\.0\.0 1 \d+\n$/);
                expect(report).toMatch(/24\s*hours|one day|1 day/i);
            }
            if (scenario === "always" || scenario === "never" || scenario === "direct-disabled") {
                const config = JSON.parse(readFileSync(join(ctx.env.PARAX_STATE_ROOT, "config.json"), "utf8"));
                expect(config[scenario === "always" ? "auto_upgrade" : "update_check"]).toBe(scenario === "always" ? "true" : "false");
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
            ctx.fx.cleanup();
        }
    }, 420_000);
}
