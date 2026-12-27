/**
 * @fileoverview 验证归档升级会刷新所有 ParaX 自有宿主安装
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {
    appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
    rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, dirname, join} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";
import {readClaudeRecoverySession} from "../lib/recovery/claude-recovery.ts";
import {packFixture, PACK_INSTALL_TIMEOUT_MS, UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_METADATA = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
};
const PACKAGE_NAME = PACKAGE_METADATA.name;
const OLD = "UPGRADE_REPAIR_FIXTURE=old";
const NEW = "UPGRADE_REPAIR_FIXTURE=new";
const REMOTE_VERSION = "9.0.0";
type Result = {exitCode: number; stdout: string; stderr: string};

let sandbox = UNINITIALIZED_DIR;
let home = "";
let bothHome = "";
let legacyHome = "";
let configDir = "";
let packageRoot = "";
let bothSetup: Result = {exitCode: -1, stdout: "", stderr: "both-host setup did not run"};
let chain: Result = {exitCode: -1, stdout: "", stderr: "upgrade chain did not run"};
let noInstallRepair: Result = {exitCode: -1, stdout: "", stderr: "empty repair did not run"};
let legacyRepair: Result = {exitCode: -1, stdout: "", stderr: "legacy repair did not run"};
let claudeOnlyRepair: Result = {exitCode: -1, stdout: "", stderr: "Claude-only repair did not run"};
let claudeOnlyRepairCreatedCodex = false;
let upgradedCodexSkills: string[] = [];
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

/**
 * 运行子进程并收集结果
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param childEnv 环境变量
 * @returns 进程结果
 */
function run(command: string[], cwd: string, childEnv: Record<string, string> = {}): Result {
    process.stderr.write(`[fixture] start ${command.join(" ")}\n`);
    const environment = {...process.env, ...childEnv};
    delete environment.PARAX_INSTALL_METHOD;
    delete environment.PARAX_INSTALL_SOURCE;
    const p = Bun.spawnSync(command, {
        cwd,
        env: environment,
        stdout: "pipe",
        stderr: "pipe",
    });
    process.stderr.write(`[fixture] exit ${p.exitCode} ${command[0]}\n`);
    return {exitCode: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString()};
}

/**
 * 在仓库中运行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT, lifecycleEnvironment(sandbox, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(sandbox, "state"),
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    }));
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

/**
 * 创建隔离的生命周期环境
 * @param fakeBin 模拟命令目录
 * @param targetHome 目标 HOME
 * @param targetState 目标状态目录
 * @returns 生命周期环境
 */
function env(
    fakeBin: string,
    targetHome = home,
    targetState = join(sandbox, "state"),
): LifecycleEnvironment {
    return lifecycleEnvironment(sandbox, {
        HOME: targetHome,
        USERPROFILE: targetHome,
        GEMINI_HOME: join(targetHome, ".gemini"),
        PARAX_SKILLS_ROOT: "",
        CLAUDE_CONFIG_DIR: join(targetHome, ".claude"),
        PARAX_STATE_ROOT: targetState,
        PARAX_INSTALL_ROOT: join(targetHome, ".parax", "install"),
        PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-repair-"));
    home = join(sandbox, "home");
    bothHome = join(sandbox, "both-home");
    legacyHome = join(sandbox, "legacy-home");
    configDir = join(home, ".claude");
    const prefix = join(sandbox, "release");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    const fakeBin = join(sandbox, "fake-bin");
    for (const dir of [home, bothHome, legacyHome, configDir, prefix, packDir, cwd, fakeBin]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const tarball = packFixture(packDir, env(fakeBin));
    packageRoot = prefix;
    const unpack = run(["tar", "-xzf", tarball, "-C", packageRoot], cwd, env(fakeBin));
    if (unpack.exitCode !== 0) {
        chain = unpack;
        return;
    }
    const sourceSkill = join(packageRoot, "skills", "plan", "SKILL.md");
    const sourceTemplate = join(packageRoot, "skills", "plan", "SKILL.md.tmpl");
    const newSkill = join(sandbox, "new-SKILL.md");
    const newTemplate = join(sandbox, "new-SKILL.md.tmpl");
    const newManifest = join(sandbox, "new-package.json");
    const skillText = readFileSync(sourceSkill, "utf8");
    const templateText = readFileSync(sourceTemplate, "utf8");
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(sourceSkill, `${skillText}\n${OLD}\n`);
    writeFileSync(sourceTemplate, `${templateText}\n${OLD}\n`);
    writeFileSync(newSkill, `${skillText}\n${NEW}\n`);
    writeFileSync(newTemplate, `${templateText}\n${NEW}\n`);
    writeFileSync(newManifest, JSON.stringify({...manifest, version: REMOTE_VERSION}, null, 2));

    const cli = join(packageRoot, "bin", "parax.ts");
    const legacyRuntime = join(legacyHome, ".codex", "skills", "parax");
    mkdirSync(legacyRuntime, {recursive: true});
    writeFileSync(join(legacyRuntime, "package.json"), JSON.stringify(PACKAGE_METADATA));
    writeFileSync(join(legacyRuntime, ".parax-owned.json"), JSON.stringify({
        package: PACKAGE_NAME,
        version: PACKAGE_METADATA.version,
        host: "codex",
        installation: {method: "release", baseUrl: "http://127.0.0.1:1"},
    }));
    legacyRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin, legacyHome));

    bothSetup = run([cli, "setup", "--host", "both", "--quiet"], cwd, env(fakeBin, bothHome));
    if (bothSetup.exitCode !== 0) {
        chain = bothSetup;
        return;
    }
    noInstallRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin));

    const claudeSetup = run([cli, "setup", "--host", "claude", "--quiet"], cwd, env(fakeBin));
    if (claudeSetup.exitCode !== 0) {
        chain = claudeSetup;
        return;
    }
    claudeOnlyRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin));
    claudeOnlyRepairCreatedCodex = existsSync(join(home, ".parax", "runtimes", "codex"));

    const codexSetup = run([cli, "setup", "--host", "codex", "--quiet"], cwd, env(fakeBin));
    if (codexSetup.exitCode !== 0) {
        chain = codexSetup;
        return;
    }
    const agySetup = run([cli, "setup", "--host", "agy", "--quiet"], cwd, env(fakeBin));
    if (agySetup.exitCode !== 0) {
        chain = agySetup;
        return;
    }
    const nextRoot = join(home, ".parax", "install", "releases", REMOTE_VERSION);
    cpSync(packageRoot, nextRoot, {recursive: true});
    copyFileSync(newSkill, join(nextRoot, "skills", "plan", "SKILL.md"));
    copyFileSync(newTemplate, join(nextRoot, "skills", "plan", "SKILL.md.tmpl"));
    copyFileSync(newManifest, join(nextRoot, "package.json"));
    appendFileSync(join(nextRoot, "CHANGELOG.md"), `\n## ${REMOTE_VERSION}\n\n- ${NEW}\n`);
    packageRoot = nextRoot;
    chain = run(
        [process.execPath, join(packageRoot, "bin", "parax-upgrade.ts"), "--version", REMOTE_VERSION],
        cwd,
        env(fakeBin),
    );
    if (chain.exitCode === 0) {
        upgradedCodexSkills = installedSkills(join(home, ".parax", "runtimes", "codex", "codex-skills"));
    }

    afterHead = git("rev-parse", "HEAD");
    afterRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    afterStatus = git("status", "--porcelain=v1");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    if (sandbox && sandbox !== UNINITIALIZED_DIR) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

/**
 * 读取升级后的 Claude Plan Skill
 * @returns Skill 正文
 */
function claudePlan(): string {
    return readFileSync(
        join(home, ".parax", "runtimes", "claude", "claude-plugin", "skills", "plan", "SKILL.md"),
        "utf8",
    );
}

/**
 * 读取升级后的 Codex Plan Skill
 * @returns Skill 正文
 */
function codexPlan(): string {
    return readFileSync(join(
        home,
        ".codex",
        "skills",
        "parax-plan",
        "SKILL.md",
    ), "utf8");
}

/**
 * 列出目录中的已安装 Skill
 * @param path Skill 目录
 * @returns Skill 名称
 */
function installedSkills(path: string): string[] {
    if (!existsSync(path)) {
        return [];
    }
    return readdirSync(path).sort();
}

/**
 * 统计当前安装目录下注册的 Codex 安全命令
 * @param targetHome 隔离的用户目录
 */
function codexSafetyCount(targetHome: string): number {
    const dir = join(targetHome, ".codex");
    const hooks: Record<string, {hooks: {command: string}[]}[]> = JSON.parse(readFileSync(join(dir, "hooks.json"), "utf8")).hooks;
    const path = join(targetHome, ".parax/runtimes/codex/hooks/codex/safety-hook");
    const safety = JSON.stringify(process.platform === "win32" ? `${path.replaceAll("\\", "/")}.cmd` : path);
    return Object.values(hooks).flat().flatMap(group => group.hooks).filter(hook => hook.command === safety).length;
}

/**
 * 读取指定 Codex Skill
 * @param name Skill 名称
 * @returns Skill 正文
 */
function codexSkill(name: string): string {
    return readFileSync(join(
        home,
        ".parax",
        "runtimes",
        "codex",
        "codex-skills",
        `parax-${name}`,
        "SKILL.md",
    ), "utf8");
}

describe("release upgrade repairs every installed host", () => {
    test("an explicit both choice installs each host's complete supported skill set", () => {
        expect(bothSetup.exitCode, `${bothSetup.stdout}\n${bothSetup.stderr}`).toBe(0);
        const claudeSkills = readdirSync(
            join(bothHome, ".claude", "skills", "parax", "skills"),
        ).sort();
        const codexSkills = installedSkills(join(
            bothHome,
            ".parax",
            "runtimes",
            "codex",
            "codex-skills",
        ));
        expect(claudeSkills).toHaveLength(29);
        expect(codexSkills).toHaveLength(29);
        expect(claudeSkills).toContain("qa");
        expect(codexSkills).toContain("parax-qa-only");
        expect(claudeSkills).toContain("plan-design-review");
        expect(codexSkills).toContain("parax-plan-design-review");
        expect(codexSkills).toContain("parax-careful");
        expect(codexSkills).toContain("parax-freeze");
        expect(codexSkills).toContain("parax-unfreeze");
        expect(codexSkills).toContain("parax-codex");
        expect(existsSync(join(bothHome, ".parax/runtimes/agy"))).toBe(false);
        expect(codexSafetyCount(bothHome)).toBe(2);
    });

    test("ownership records the package, not a discarded per-skill selection", () => {
        for (const marker of [
            join(bothHome, ".parax", "runtimes", "claude", ".parax-owned.json"),
            join(bothHome, ".parax", "runtimes", "codex", ".parax-owned.json"),
        ]) {
            const parsed = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(parsed.package).toBe(PACKAGE_NAME);
            expect(parsed).not.toHaveProperty("requestedSkills");
            expect(parsed).not.toHaveProperty("skills");
        }
    });

    test("repair fails closed when parax owns no host installation", () => {
        expect(noInstallRepair.exitCode).not.toBe(0);
        expect(noInstallRepair.stderr).toContain("no parax-owned host installation found");
    });

    test("repair migrates an owned legacy Codex runtime to the single discovery root", () => {
        expect(legacyRepair.exitCode, `${legacyRepair.stdout}\n${legacyRepair.stderr}`).toBe(0);
        expect(existsSync(join(legacyHome, ".codex", "skills", "parax"))).toBe(false);
        expect(existsSync(join(legacyHome, ".parax", "runtimes", "codex", ".parax-owned.json"))).toBe(true);
        expect(existsSync(join(
            legacyHome,
            ".codex",
            "skills",
            "parax-plan",
            "SKILL.md",
        ))).toBe(true);
    });

    test("repair preserves host selection instead of installing whichever CLI is on PATH", () => {
        expect(claudeOnlyRepair.exitCode, `${claudeOnlyRepair.stdout}\n${claudeOnlyRepair.stderr}`).toBe(0);
        expect(claudeOnlyRepairCreatedCodex).toBe(false);
    });

    test("the extracted production chain installs, locates the new package, and repairs successfully", () => {
        expect(chain.exitCode, `${chain.stdout}\n${chain.stderr}`).toBe(0);
        expect(chain.stdout).toContain("PARAX_UPGRADE_OK");
        expect(upgradedCodexSkills).toHaveLength(29);
        expect(upgradedCodexSkills).toContain("parax-plan");
        expect(upgradedCodexSkills).toContain("parax-careful");
        expect(upgradedCodexSkills.every((name) => name.startsWith("parax-"))).toBe(true);
        expect(codexSafetyCount(home)).toBe(2);
        expect(existsSync(join(home, ".codex", "skills", "parax"))).toBe(false);
        expect(existsSync(join(home, ".codex", "plugins", "cache", "parax-local"))).toBe(false);
        expect(existsSync(packageRoot)).toBe(true);
        expect(realpathSync(packageRoot).startsWith(realpathSync(sandbox))).toBe(true);
        expect(readFileSync(join(home, ".parax", "install", "current-version"), "ascii")).toBe(`${REMOTE_VERSION}\n`);
    });

    test("a host-repair failure exits without claiming upgrade success", () => {
        const failure = mkdtempSync(join(sandbox, "repair-failure-"));
        const failureHome = join(failure, "home");
        const failureState = join(failure, "parax-state");
        const fakeBin = join(failure, "bin");
        const failedPackage = join(failureHome, ".parax", "install", "releases", REMOTE_VERSION);
        const runtime = join(failureHome, ".parax", "runtimes", "claude");
        const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            name: string;
            version: string;
        };
        mkdirSync(failedPackage, {recursive: true});
        mkdirSync(fakeBin, {recursive: true});
        mkdirSync(runtime, {recursive: true});
        writeFileSync(join(runtime, "package.json"), JSON.stringify(manifest));
        writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
            package: manifest.name,
            version: manifest.version,
            host: "claude",
            installation: {method: "release", baseUrl: "http://127.0.0.1:1"},
        }));
        writeFileSync(join(runtime, "sentinel"), "old\n");
        writeFileSync(join(failedPackage, "package.json"), JSON.stringify({
            ...manifest,
            version: REMOTE_VERSION,
        }));
        writeFileSync(join(failedPackage, "setup.ts"), [
            'import {writeFileSync} from "node:fs";',
            'import {join} from "node:path";',
            'writeFileSync(join(process.env.HOME!, ".parax", "runtimes", "claude", "sentinel"), "damaged\\n");',
            'console.error("fixture repair failed after runtime write");',
            "process.exit(1);",
            "",
        ].join("\n"));
        const result = run(
            [process.execPath, join(ROOT, "bin", "parax-upgrade.ts"), "--version", REMOTE_VERSION],
            failure,
            env(fakeBin, failureHome, failureState),
        );
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("fixture repair failed after runtime write");
        expect(result.stderr).toContain("package/source changes and other host registrations were not rolled back");
        expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
        expect(readFileSync(join(runtime, "sentinel"), "utf8")).toBe("old\n");
        expect(existsSync(join(failureState, "just-upgraded-from"))).toBe(false);
    });

    test("successful setup leaves ownership markers for future repairs", () => {
        for (const marker of [
            join(home, ".parax", "runtimes", "claude", ".parax-owned.json"),
            join(home, ".parax", "runtimes", "codex", ".parax-owned.json"),
        ]) {
            const parsed = JSON.parse(readFileSync(marker, "utf8")) as {package?: unknown};
            expect(parsed.package).toBe(PACKAGE_NAME);
        }
    });

    test("the copied Claude canonical skill is refreshed from old to new", () => {
        expect(claudePlan()).toContain(NEW);
        expect(claudePlan()).not.toContain(OLD);
    });

    test("the generated Codex skill is rebuilt and its existing link resolves to the new content", () => {
        expect(codexPlan()).toContain(NEW);
        expect(codexPlan()).not.toContain(OLD);
    });

    test("upgrades the AGY plugin and its generated Plan sections", () => {
        const plugin = join(home, ".gemini/config/plugins/parax");
        expect(JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8")).version).toBe(REMOTE_VERSION);
        const plan = join(plugin, "skills/parax-plan");
        const text = [...new Bun.Glob("**/*.md").scanSync({cwd: plan})]
            .map(file => readFileSync(join(plan, file), "utf8")).join("\n");
        expect(text).toContain(NEW);
        expect(text).not.toContain(OLD);
    });

    test("all three repaired runtimes receive the package changelog", () => {
        const changelog = readFileSync(join(packageRoot, "CHANGELOG.md"), "utf8");
        expect(changelog).toContain(`## ${REMOTE_VERSION}\n\n- ${NEW}`);
        for (const runtime of [join(home, ".parax", "runtimes", "claude"), join(home, ".parax", "runtimes", "codex"), join(home, ".parax/runtimes/agy")]) {
            expect(existsSync(join(runtime, "CHANGELOG.md"))).toBe(true);
            expect(readFileSync(join(runtime, "CHANGELOG.md"), "utf8")).toBe(changelog);
        }
    });

    test("Codex runtime contains the shared skill assets named by installed skills", () => {
        const runtime = join(home, ".parax", "runtimes", "codex");
        const installed = [codexSkill("implement"), codexSkill("review"), codexSkill("ship")].join("\n");

        expect(installed).toContain(
            "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/skills/checklists/references/<name>.md",
        );
        expect(installed).toContain(
            "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/skills/review/checklist.md",
        );
        expect(existsSync(join(runtime, "skills", "checklists", "SKILL.md"))).toBe(true);
        expect(existsSync(join(runtime, "skills", "review", "checklist.md"))).toBe(true);
        expect(
            readdirSync(join(runtime, "skills", "checklists", "references"))
                .filter((name) => name.endsWith(".md")).length,
        ).toBeGreaterThan(0);
    });

    test("repair cleans Codex build output only when the generated header names the matching template", () => {
        const skills = join(packageRoot, ".agents/skills");
        const header = "<!-- AUTO-GENERATED from plan/SKILL.md.tmpl -->\n";
        for (const [name, content] of [
            ["plan", `---\nname: plan\n---\n${header}`],
            ["parax-plan", `# My notes\n${header}`],
            ["parax-review", `<!-- AUTO-GENERATED from other -->\n${header.replace("plan/", "review/")}`],
        ] as const) {
            mkdirSync(join(skills, name), {recursive: true});
            writeFileSync(join(skills, name, "SKILL.md"), content);
        }
        const result = run([process.execPath, join(packageRoot, "setup.ts"), "--repair", "--quiet"], sandbox,
            env(join(sandbox, "fake-bin")));
        expect(result.exitCode, result.stderr).toBe(0);
        expect(readdirSync(skills).sort()).toEqual(["parax-plan", "parax-review"]);
    }, PACK_INSTALL_TIMEOUT_MS);

    test("repair removes installed question tuning and preserves user history and foreign registrations", () => {
        expect(bothSetup.exitCode, bothSetup.stderr).toBe(0);
        const isolated = env(join(sandbox, "fake-bin"), bothHome, join(sandbox, "both-state"));
        const claude = join(bothHome, ".parax/runtimes/claude");
        const codex = join(bothHome, ".parax/runtimes/codex");
        const plugin = join(isolated.CLAUDE_CONFIG_DIR, "skills/parax");
        const codexSkills = join(isolated.CODEX_HOME, "skills");
        const canonical = join(codex, "codex-skills/parax-plan-tune");
        const exposed = join(codexSkills, "parax-plan-tune");
        const session = "22222222-2222-4222-8222-222222222222";
        const project = join(isolated.PARAX_STATE_ROOT, "projects/fixture");
        const ts = "2026-01-02T03:04:05.000Z";
        const question = "plan-publication-approve";
        const skill = "---\nname: plan-tune\ndescription: Manage question preferences.\n---\n";
        const retired = [
            "bin/parax-codex-session-import.ts", "bin/parax-question-log.ts", "bin/parax-question-preference.ts",
            "lib/option-key.ts", "lib/registry-load.ts", "scripts/one-way-doors.ts", "scripts/question-registry.ts",
            "hosts/claude/hooks/question-preference-hook", "hosts/claude/hooks/question-preference-hook.ts",
            "hosts/claude/hooks/question-log-hook", "hosts/claude/hooks/question-log-hook.ts",
            "skills/plan-tune/SKILL.md", "skills/plan-tune/SKILL.md.tmpl",
        ];
        const oldFiles = [claude, codex].flatMap((root) => retired.map((file) => join(root, file)));
        oldFiles.push(join(claude, "claude-plugin/skills/plan-tune/SKILL.md"), join(canonical, "SKILL.md"), join(canonical, "agents/openai.yaml"));
        for (const file of oldFiles) {
            mkdirSync(dirname(file), {recursive: true});
            if (file.endsWith("-hook")) {
                writeFileSync(file, '#!/bin/sh\nexec bun "$0.ts"\n', {mode: 0o755});
            } else if (file.endsWith(".ts")) {
                writeFileSync(file, "export {};\n");
            } else if (file.endsWith(".yaml")) {
                writeFileSync(file, 'interface:\n  display_name: "Plan Tune"\n');
            } else {
                writeFileSync(file, file.startsWith(canonical) ? skill.replace("name: plan-tune", "name: parax-plan-tune") : skill);
            }
            expect(existsSync(file), file).toBe(true);
        }
        symlinkSync(canonical, exposed);
        expect(realpathSync(exposed)).toBe(realpathSync(canonical));
        expect(readFileSync(join(plugin, "skills/plan-tune/SKILL.md"), "utf8")).toBe(skill);

        const hooksPath = join(plugin, "hooks/hooks.json");
        type Groups = Record<string, {matcher?: string; hooks: {type: string; command: string; timeout?: number}[]}[]>;
        const manifest = JSON.parse(readFileSync(hooksPath, "utf8")) as {hooks: Groups};
        const post = manifest.hooks.PostToolUse![0]!;
        const preference = {type: "command", command: `"${claude}"/hosts/claude/hooks/question-preference-hook`, timeout: 5};
        const logger = {...preference, command: `"${claude}"/hosts/claude/hooks/question-log-hook`};
        manifest.hooks.PreToolUse = [{matcher: post.matcher, hooks: [preference]}];
        post.hooks.unshift(logger);
        writeFileSync(hooksPath, JSON.stringify(manifest));
        const old = JSON.parse(readFileSync(hooksPath, "utf8")) as {hooks: Groups};
        expect(old.hooks.PreToolUse![0]!.hooks).toEqual([preference]);
        expect(old.hooks.PostToolUse![0]!.hooks[0]).toEqual(logger);

        const settings = join(isolated.CLAUDE_CONFIG_DIR, "settings.json");
        const foreign = {matcher: "Bash", hooks: [{type: "command", command: "/opt/company/check"}]};
        const history = new Map([
            [join(project, "question-log.jsonl"), JSON.stringify({skill: "plan", question_id: question, question_summary: "Publish the plan?", source: "hook", tool_use_id: "tool-1", user_choice: "Revise", ts}) + "\n"],
            [join(project, "question-preferences.json"), JSON.stringify({[question]: "always-ask"}, null, 2) + "\n"],
            [join(project, "question-events.jsonl"), JSON.stringify({ts, event_type: "preference-set", question_id: question, preference: "always-ask", source: "plan-tune"}) + "\n"],
            [join(isolated.PARAX_STATE_ROOT, ".question-tuning-prompted"), ""],
            [join(bothHome, ".parax/.plan-tune-nudge-shown"), ""],
            [join(isolated.CODEX_HOME, `sessions/2026/01/02/rollout-2026-01-02T03-04-05-${session}.jsonl`), JSON.stringify({timestamp: ts, type: "session_meta", payload: {id: session, cwd: sandbox}}) + "\n"],
            [join(isolated.CLAUDE_CONFIG_DIR, "skills/company/SKILL.md"), "# Company skill\n"],
            [join(codexSkills, "parax-private/SKILL.md"), "# Private skill\n"],
        ]);
        for (const [file, content] of history) {
            mkdirSync(dirname(file), {recursive: true});
            writeFileSync(file, content);
            expect(readFileSync(file, "utf8")).toBe(content);
        }
        writeFileSync(settings, JSON.stringify({hooks: {PreToolUse: [foreign]}}));
        const result = run([process.execPath, join(packageRoot, "bin/parax.ts"), "setup", "--repair", "--quiet"], sandbox, isolated);
        expect(result.exitCode, result.stderr).toBe(0);
        for (const file of oldFiles) {
            expect(existsSync(file), file).toBe(false);
        }
        expect(readdirSync(join(plugin, "skills"))).not.toContain("plan-tune");
        expect(readdirSync(codexSkills)).not.toContain("parax-plan-tune");
        const repaired = JSON.parse(readFileSync(hooksPath, "utf8")).hooks as Groups;
        expect(repaired.PreToolUse).toBeUndefined();
        expect(repaired.PostToolUse![0]!.hooks.map(({command}) => command)).not.toContain(logger.command);
        expect(JSON.parse(readFileSync(settings, "utf8")).hooks.PreToolUse).toEqual([foreign]);
        for (const [file, content] of history) {
            expect(readFileSync(file, "utf8"), file).toBe(content);
        }

        const safety = JSON.parse(readFileSync(join(isolated.CODEX_HOME, "hooks.json"), "utf8")).hooks as Groups;
        const inputs = [
            [repaired.UserPromptExpansion!, {hook_event_name: "UserPromptExpansion", session_id: session, cwd: sandbox, transcript_path: join(sandbox, "transcript.jsonl"), permission_mode: "default", expansion_type: "slash_command", command_name: "parax:plan", command_source: "plugin"}],
            [repaired.PostToolUseFailure!, {hook_event_name: "PostToolUseFailure", tool_name: "AskUserQuestion", error: "tool unavailable"}],
            [safety.PreToolUse!, {hook_event_name: "PreToolUse", session_id: session, tool_name: "Bash", tool_input: {command: "pwd"}}],
        ] as const;
        const outputs = inputs.map(([entries, payload]) => {
            const command = entries[0]!.hooks[0]!.command;
            const windows = process.platform === "win32";
            const args = windows ? ["/d", "/s", "/c", `"${command}"`] : ["-c", command];
            const hook = spawnSync(windows ? process.env.ComSpec! : "sh", args, {
                cwd: sandbox, env: {...process.env, ...isolated, PARAX_SESSION_KIND: "interactive"},
                input: JSON.stringify(payload), windowsVerbatimArguments: windows,
            });
            expect(hook.status, hook.stderr.toString()).toBe(0);
            return hook.stdout.toString();
        });
        expect(readClaudeRecoverySession(session, isolated)?.status).toBe("active");
        const directive = JSON.parse(outputs[1]!).hookSpecificOutput.additionalContext;
        expect(directive).toContain("If the question may have reached the user, wait for the original answer.");
        expect(directive).toContain("SESSION_KIND=interactive");
        expect(JSON.parse(outputs[2]!)).toEqual({});
    }, PACK_INSTALL_TIMEOUT_MS);

    test("the isolated package upgrade never mutates checkout HEAD, refs, or status", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
