/**
 * @fileoverview 验证 npm 升级会刷新所有 ParaX 自有宿主安装
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
    rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {chromium} from "playwright";
import {readClaudeRecoverySession} from "../lib/claude-recovery.ts";
import {PACK_INSTALL_TIMEOUT_MS, UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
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
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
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
 * @param env 环境变量
 * @returns 进程结果
 */
function run(command: string[], cwd: string, env: Record<string, string> = {}): Result {
    process.stderr.write(`[fixture] start ${command.join(" ")}\n`);
    const p = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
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
        CLAUDE_CONFIG_DIR: join(targetHome, ".claude"),
        PARAX_STATE_ROOT: targetState,
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-repair-"));
    home = join(sandbox, "home");
    bothHome = join(sandbox, "both-home");
    legacyHome = join(sandbox, "legacy-home");
    configDir = join(home, ".claude");
    const prefix = join(sandbox, "npm-prefix");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    const fakeBin = join(sandbox, "fake-bin");
    for (const dir of [home, bothHome, legacyHome, configDir, prefix, packDir, cwd, fakeBin]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const pack = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT, env(fakeBin));
    if (pack.exitCode !== 0) {
        chain = pack;
        return;
    }
    const tarball = join(packDir, (JSON.parse(pack.stdout) as Array<{filename: string}>)[0]!.filename);
    packageRoot = join(prefix, "node_modules", PACKAGE_NAME);
    mkdirSync(packageRoot, {recursive: true});
    const unpack = run(["tar", "-xzf", tarball, "--strip-components=1", "-C", packageRoot], cwd, env(fakeBin));
    if (unpack.exitCode !== 0) {
        chain = unpack;
        return;
    }
    symlinkSync(join(ROOT, "node_modules"), join(packageRoot, "node_modules"), "dir");
    const cliDir = join(prefix, "node_modules", ".bin");
    mkdirSync(cliDir);
    chmodSync(join(packageRoot, "bin", "parax.ts"), 0o755);
    symlinkSync(join(packageRoot, "bin", "parax.ts"), join(cliDir, "parax"));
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

    const cli = join(prefix, "node_modules", ".bin", "parax");
    const legacyRuntime = join(legacyHome, ".codex", "skills", "parax");
    mkdirSync(legacyRuntime, {recursive: true});
    writeFileSync(join(legacyRuntime, "package.json"), JSON.stringify(PACKAGE_METADATA));
    writeFileSync(join(legacyRuntime, ".parax-owned.json"), JSON.stringify({
        package: PACKAGE_NAME,
        version: PACKAGE_METADATA.version,
        host: "codex",
        installation: {method: "npm", mode: "global"},
    }));
    legacyRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin, legacyHome));

    bothSetup = run([cli, "setup", "--host", "both", "--custom", "--with", "none", "--quiet"], cwd, env(fakeBin, bothHome));
    if (bothSetup.exitCode !== 0) {
        chain = bothSetup;
        return;
    }
    noInstallRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin));

    const claudeSetup = run([cli, "setup", "--host", "claude", "--custom", "--with", "none", "--quiet"], cwd, env(fakeBin));
    if (claudeSetup.exitCode !== 0) {
        chain = claudeSetup;
        return;
    }
    claudeOnlyRepair = run([cli, "setup", "--repair", "--quiet"], cwd, env(fakeBin));
    claudeOnlyRepairCreatedCodex = existsSync(join(home, ".codex", "parax"));

    const codexSetup = run([cli, "setup", "--host", "codex", "--custom", "--with", "none", "--quiet"], cwd, env(fakeBin));
    if (codexSetup.exitCode !== 0) {
        chain = codexSetup;
        return;
    }
    const npm = join(fakeBin, "npm");
    const npmRoot = dirname(packageRoot);
    const calls = join(sandbox, "npm-calls");
    writeFileSync(npm, `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(calls)}
case "$1 $2" in
  "view ${PACKAGE_NAME}")
    case "$3" in
      version) printf '%s\\n' ${JSON.stringify(REMOTE_VERSION)} ;;
      *) exit 91 ;;
    esac
    ;;
  "install --global")
    cp ${JSON.stringify(newSkill)} ${JSON.stringify(sourceSkill)}
    cp ${JSON.stringify(newTemplate)} ${JSON.stringify(sourceTemplate)}
    cp ${JSON.stringify(newManifest)} ${JSON.stringify(join(packageRoot, "package.json"))}
    printf '\\n## ${REMOTE_VERSION}\\n\\n- ${NEW}\\n' >> ${JSON.stringify(join(packageRoot, "CHANGELOG.md"))}
    ;;
  "root --global") printf '%s\\n' ${JSON.stringify(npmRoot)} ;;
  *) exit 91 ;;
esac
`);
    chmodSync(npm, 0o755);

    chain = run(
        [process.execPath, join(packageRoot, "bin", "parax-upgrade.ts")],
        cwd,
        env(fakeBin),
    );
    if (chain.exitCode === 0) {
        upgradedCodexSkills = installedSkills(join(home, ".codex", "parax", "codex-skills"));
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
        join(home, ".parax", "runtime", "claude-plugin", "skills", "plan", "SKILL.md"),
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
 * 读取指定 Codex Skill
 * @param name Skill 名称
 * @returns Skill 正文
 */
function codexSkill(name: string): string {
    return readFileSync(join(
        home,
        ".codex",
        "parax",
        "codex-skills",
        `parax-${name}`,
        "SKILL.md",
    ), "utf8");
}

describe("npm upgrade repairs every installed host", () => {
    test("an explicit both choice installs each host's complete supported skill set", () => {
        expect(bothSetup.exitCode, `${bothSetup.stdout}\n${bothSetup.stderr}`).toBe(0);
        const claudeSkills = readdirSync(
            join(bothHome, ".claude", "skills", "parax", "skills"),
        ).sort();
        const codexSkills = installedSkills(join(
            bothHome,
            ".codex",
            "parax",
            "codex-skills",
        ));
        expect(claudeSkills).toHaveLength(29);
        expect(codexSkills).toHaveLength(28);
        expect(claudeSkills).toContain("qa");
        expect(codexSkills).toContain("parax-qa-only");
        expect(claudeSkills).toContain("plan-design-review");
        expect(codexSkills).toContain("parax-plan-design-review");
        expect(codexSkills).toContain("parax-careful");
        expect(codexSkills).toContain("parax-freeze");
        expect(codexSkills).toContain("parax-unfreeze");
        expect(codexSkills).not.toContain("parax-codex");
        expect(
            readFileSync(join(bothHome, ".codex", "hooks.json"), "utf8")
                .match(/hosts\/codex\/hooks\/safety-hook/g),
        ).toHaveLength(2);
    });

    test("ownership records the package, not a discarded per-skill selection", () => {
        for (const marker of [
            join(bothHome, ".parax", "runtime", ".parax-owned.json"),
            join(bothHome, ".codex", "parax", ".parax-owned.json"),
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
        expect(existsSync(join(legacyHome, ".codex", "parax", ".parax-owned.json"))).toBe(true);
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
        expect(upgradedCodexSkills).toHaveLength(28);
        expect(upgradedCodexSkills).toContain("parax-plan");
        expect(upgradedCodexSkills).toContain("parax-careful");
        expect(upgradedCodexSkills.every((name) => name.startsWith("parax-"))).toBe(true);
        expect(
            readFileSync(join(home, ".codex", "hooks.json"), "utf8")
                .match(/hosts\/codex\/hooks\/safety-hook/g),
        ).toHaveLength(2);
        expect(existsSync(join(home, ".codex", "skills", "parax"))).toBe(false);
        expect(existsSync(join(home, ".codex", "plugins", "cache", "parax-local"))).toBe(false);
        expect(existsSync(packageRoot)).toBe(true);
        expect(realpathSync(packageRoot).startsWith(realpathSync(sandbox))).toBe(true);
        const calls = readFileSync(join(sandbox, "npm-calls"), "utf8").trim().split("\n");
        expect(calls).toEqual([
            `view ${PACKAGE_NAME} version`,
            `install --global ${PACKAGE_NAME}@${REMOTE_VERSION}`,
            "root --global",
        ]);
    });

    test("a host-repair failure exits without claiming upgrade success", () => {
        const failure = mkdtempSync(join(sandbox, "repair-failure-"));
        const failureHome = join(failure, "home");
        const failureState = join(failure, "parax-state");
        const fakeBin = join(failure, "bin");
        const npmRoot = join(failure, "node_modules");
        const failedPackage = join(npmRoot, PACKAGE_NAME);
        const runtime = join(failureHome, ".parax", "runtime");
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
            installation: {method: "npm", mode: "global"},
        }));
        writeFileSync(join(runtime, "sentinel"), "old\n");
        writeFileSync(join(failedPackage, "package.json"), JSON.stringify({
            ...manifest,
            version: REMOTE_VERSION,
        }));
        writeFileSync(join(failedPackage, "setup.ts"), [
            'import {writeFileSync} from "node:fs";',
            'import {join} from "node:path";',
            'writeFileSync(join(process.env.HOME!, ".parax", "runtime", "sentinel"), "damaged\\n");',
            'console.error("fixture repair failed after runtime write");',
            "process.exit(1);",
            "",
        ].join("\n"));
        writeFileSync(join(fakeBin, "npm"), `#!/bin/sh
case "$1 $2 $3" in
  "view ${PACKAGE_NAME} version") printf '%s\\n' ${JSON.stringify(REMOTE_VERSION)} ;;
  "install --global ${PACKAGE_NAME}@${REMOTE_VERSION}") exit 0 ;;
  "root --global ") printf '%s\\n' ${JSON.stringify(npmRoot)} ;;
  *) exit 91 ;;
esac
`);
        chmodSync(join(fakeBin, "npm"), 0o755);

        const result = run(
            [process.execPath, join(ROOT, "bin", "parax-upgrade.ts")],
            failure,
            env(fakeBin, failureHome, failureState),
        );
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("fixture repair failed after runtime write");
        expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
        expect(readFileSync(join(runtime, "sentinel"), "utf8")).toBe("old\n");
        expect(existsSync(join(failureState, "just-upgraded-from"))).toBe(false);
    });

    test("successful setup leaves ownership markers for future repairs", () => {
        for (const marker of [
            join(home, ".parax", "runtime", ".parax-owned.json"),
            join(home, ".codex", "parax", ".parax-owned.json"),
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

    test("both repaired runtimes receive the package changelog", () => {
        const changelog = readFileSync(join(packageRoot, "CHANGELOG.md"), "utf8");
        expect(changelog).toContain(`## ${REMOTE_VERSION}\n\n- ${NEW}`);
        for (const runtime of [join(home, ".parax", "runtime"), join(home, ".codex", "parax")]) {
            expect(existsSync(join(runtime, "CHANGELOG.md"))).toBe(true);
            expect(readFileSync(join(runtime, "CHANGELOG.md"), "utf8")).toBe(changelog);
        }
    });

    test("Codex runtime contains the shared skill assets named by installed skills", () => {
        const runtime = join(home, ".codex", "parax");
        const installed = [codexSkill("implement"), codexSkill("review"), codexSkill("ship")].join("\n");

        expect(installed).toContain(
            "${PARAX_ROOT:-$HOME/.codex/parax}/skills/checklists/references/<name>.md",
        );
        expect(installed).toContain(
            "${PARAX_ROOT:-$HOME/.codex/parax}/skills/review/checklist.md",
        );
        expect(existsSync(join(runtime, "skills", "checklists", "SKILL.md"))).toBe(true);
        expect(existsSync(join(runtime, "skills", "review", "checklist.md"))).toBe(true);
        expect(
            readdirSync(join(runtime, "skills", "checklists", "references"))
                .filter((name) => name.endsWith(".md")).length,
        ).toBeGreaterThan(0);
    });

    test("repair removes installed question tuning and preserves user history and foreign registrations", () => {
        expect(bothSetup.exitCode, bothSetup.stderr).toBe(0);
        const isolated = env(join(sandbox, "fake-bin"), bothHome, join(sandbox, "both-state"));
        const claude = join(bothHome, ".parax/runtime");
        const codex = join(bothHome, ".codex/parax");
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
            const hook = Bun.spawnSync(["sh", "-c", entries[0]!.hooks[0]!.command], {
                cwd: sandbox, env: {...process.env, ...isolated, PARAX_SESSION_KIND: "interactive"}, stdin: Buffer.from(JSON.stringify(payload)), stdout: "pipe", stderr: "pipe",
            });
            expect(hook.exitCode, hook.stderr.toString()).toBe(0);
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
