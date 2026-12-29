/**
 * @fileoverview 验证升级入口的合同指令、宿主生成和固定命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate, SKILL_PREAMBLE_TIERS} from "../scripts/gen-skill-docs.ts";
import {claudeRuntimePaths} from "../scripts/host-docs.ts";
import {expectOrder} from "./helpers/test-contract-patterns.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills/upgrade/SKILL.md.tmpl");
const SOURCE = readFileSync(TEMPLATE, "utf8");
const PRODUCT = readFileSync(join(ROOT, "skills/upgrade/SKILL.md"), "utf8");
const roots: string[] = [];

const STANDALONE = "## Standalone invocation";
const INLINE = "## Inline upgrade flow";
const CHOICES = "### Step 1: Choose whether to upgrade";
const RUN = "## Run the upgrade";
const UNPINNED = "For an unpinned direct upgrade request";
const PINNED = "For an explicit target, set REQUESTED_VERSION";

/**
 * 按正文标记截取升级步骤
 * @param text 入口正文
 * @param start 起始标记
 * @param end 下一段标记
 */
function section(text: string, start: string, end: string): string {
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    expect(from, start).toBeGreaterThanOrEqual(0);
    expect(to, end).toBeGreaterThan(from);
    return text.slice(from, to);
}

/**
 * 提取指定步骤内唯一的 Bash 命令块
 * @param start 起始标记
 * @param end 下一段标记
 */
function block(start: string, end: string): string {
    const matches = [...section(PRODUCT, start, end).matchAll(/```bash\n([\s\S]*?)\n```/g)];
    expect(matches).toHaveLength(1);
    return matches[0]![1]!;
}

/**
 * 执行正式入口的固定命令并保留调用数据
 * @param script 提取的 Bash 块
 * @param exitCode 模拟命令的退出码
 */
function execute(script: string, exitCode: number) {
    const root = mkdtempSync(join(tmpdir(), "parax upgrade ' commands "));
    roots.push(root);
    const runtime = join(root, "installed runtime");
    const bin = join(runtime, "bin");
    const calls = join(root, "calls.jsonl");
    mkdirSync(bin, {recursive: true});
    for (const name of ["parax-upgrade-check", "parax-upgrade", "parax-config"]) {
        writeFileSync(join(bin, `${name}.ts`), `
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({name: ${JSON.stringify(name)}, args: process.argv.slice(2)}) + "\\n");
process.exit(${exitCode});
`);
    }
    const env = lifecycleEnvironment(root);
    const result = Bun.spawnSync(["bash", "-c", script], {
        cwd: root, env: {...process.env, ...env, PARAX_ROOT: runtime, NEW_VERSION: "2.0.0", REQUESTED_VERSION: "1.0.0"},
        stdout: "pipe", stderr: "pipe",
    });
    const events = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    return {exitCode: result.exitCode, events};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Upgrade entry contract", () => {
    test("uses no placeholders or preamble", () => {
        expect(SKILL_PREAMBLE_TIERS.upgrade).toBeNull();
        expect(SOURCE).not.toContain("preamble-tier:");
        expect(SOURCE.match(/\{\{[A-Z_]+\}\}/g)).toBeNull();
        expect(PRODUCT).not.toContain("## Preamble");
        const env: NodeJS.ProcessEnv = {...process.env, PARAX_HOST: "claude"};
        delete env.PARAX_GENERATED_ROOT;
        const check = Bun.spawnSync([process.execPath, join(ROOT, "scripts/gen-skill-docs.ts"), "--dry-run"], {
            cwd: ROOT,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(check.exitCode, check.stderr.toString()).toBe(0);
        expect(check.stderr.toString()).not.toContain("preamble-contract");
    });

    test.each([SOURCE, PRODUCT])("keeps direct authorization separate from inline choices", (text) => {
        expectOrder(text, STANDALONE, "Handle every output line separately.", INLINE, CHOICES,
            "**Upgrade now:**", "**Not now:**", "**Never ask again:**", RUN, UNPINNED, PINNED, "## Show what's new");
        const direct = section(text, STANDALONE, INLINE).replace(/\s+/g, " ");
        expect(direct).toContain("The user's direct request already authorizes this upgrade.");
        expect(direct).toContain("Do not ask the inline question again.");
        expect(direct).toContain("No output or a failed check means the latest release was not confirmed");
        expect(direct).toContain("Both lines may appear together");
        const choices = section(text, CHOICES, RUN).replace(/\s+/g, " ");
        expect(choices).toContain("No reply, cancellation, or inability to interact means no installation and no saved preference.");
        expect(choices).toContain("SNOOZED <version> <level> <duration-seconds>");
        expect(choices).toContain("Do not write the state file yourself");
        const run = section(text, RUN, "## Show what's new").replace(/\s+/g, " ");
        expect(run).toContain("the user's explicit **Upgrade now** choice for this notification");
        expect(run).toContain("claim upgrade success or show **Show what's new**");
        expect(run).toContain("Notification failures warn and continue");
    });

    test.each([SOURCE, PRODUCT])("distinguishes pinned release switches from forward-only notifications and Git updates", (text) => {
        const prose = text.replace(/\s+/g, " ");
        expect(prose).toContain("Upgrades ParaX while preserving its recorded release or Git installation mode.");
        expect(prose).toContain("If the user requests a specific version, skip the latest-release check and go straight to **Run the upgrade**.");
        expect(prose).toContain("UPGRADE_AVAILABLE reports the latest version from the configured ParaX release source (GitHub Releases by default). For a Git installation, verify the recorded checkout's upstream separately.");
        expect(prose).toContain("**Upgrade now:** run `parax upgrade` without arguments");
        expect(prose).toContain("Never pass the notification version to `--version`.");
        expect(prose).toContain("`release`: `parax upgrade` moves forward only");
        expect(prose).toContain("`parax upgrade --version <X.Y.Z>`. It can upgrade or downgrade, reusing a cached copy of the requested version offline.");
        expect(prose).toContain("`git`: `--version` is for release installs only. Git requires a clean source, its actual upstream, a fetch, and a verified fast-forward target.");
        expect(prose).toContain("idle, non-stopping process whose version differs from the target gets an ordinary stop");
        expect(prose).toContain("On downgrade, it clears old notices without writing just-upgraded-from.");
        expect(prose).toContain("Source is `release` or `git`.");
    });

    test.each([SOURCE, PRODUCT])("limits browser and rollback promises and reads the installed changelog", (text) => {
        const prose = text.replace(/\s+/g, " ");
        expect(prose).toContain("staleRecovered");
        expect(prose).toContain("without force/restart");
        expect(prose).toContain("only those Runtime directories");
        expect(prose).toContain("Only the three current Runtime locations are checked");
        expect(prose).toContain('append `--base-url "$REQUESTED_BASE_URL"` to the applicable upgrade command below');
        expect(prose).toContain("Backup-cleanup warnings do not roll back");
        expectOrder(prose, "When stdin and stdout are both terminals", "ParaX <local> is already current (verified target: <remote>)",
            "ParaX repaired at <version> using <source>", "ParaX upgraded from <old> to <new> using <source>",
            "ParaX downgraded from <old> to <new> using <source>",
            "Use that final message instead of expecting a machine receipt. Otherwise use the receipts below:",
            "PARAX_ALREADY_CURRENT <local> <remote>", "PARAX_UPGRADE_OK <source> <old> <new>");
        expect(prose).toContain("CHANGELOG.md from the verified new installed Runtime, not an old package or Git checkout");
        for (const host of ["claude", "codex", "agy"]) {
            expect(prose).toContain(`$HOME/.parax/runtimes/${host}`);
        }
        expect(prose).toContain("`(old, new]`");
        expect(prose).toContain("If the file is absent, report only the");
        expect(prose).toContain("If reading fails or the version interval is missing");
        expect(prose).toContain("For a standalone invocation, finish after");
        expect(prose).toContain("For same-version Repair, report the version and skip the change interval.");
        expect(prose).toContain("On downgrade, report the switch from old to new");
        expect(prose).toContain("Only after a verified forward upgrade (terminal message or PARAX_UPGRADE_OK), read CHANGELOG.md");
    });

    test.each([SOURCE, PRODUCT])("leaves the completed-change notice with the preamble", (text) => {
        const inline = section(text, INLINE, CHOICES);
        expect(inline).toContain("inspection only or installation writes are prohibited");
        expect(inline).toContain("without installing or changing preferences");
        expect(inline).toContain("The preamble has already handled JUST_UPGRADED.");
        expect(inline).not.toContain("first report that completed change");
        expect(inline).not.toContain("explain the actual version change");
    });

    test("all hosts retain the exact inline entry used by the shared generator", () => {
        const generated = buildExternalSkill(getHostConfig("codex"), "upgrade", TEMPLATE, ROOT, "/tmp/parax-upgrade-render-only");
        expect(generated.files[0]!.content).toContain("name: parax-upgrade");
        expect(generated.files[0]!.content).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-upgrade.ts");
        const agy = buildExternalSkill(getHostConfig("agy"), "upgrade", TEMPLATE, ROOT).files[0]!.content;
        expect(agy).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/agy}/bin/parax-upgrade.ts");
        expect(agy).toContain("backs up the owned plugin directory");
        expect(agy).toContain("directories and the AGY plugin, not cached releases");
        for (const text of [PRODUCT, generated.files[0]!.content, agy]) {
            const inline = text.slice(text.indexOf(INLINE));
            const prose = section(inline, CHOICES, RUN).replace(/\s+/g, " ");
            expect(prose).toContain("ask once with the host's native question tool");
            expect(inline).not.toContain("AskUserQuestion");
            expect(prose).toContain("Do not mark any choice as recommended.");
            expect(prose).toContain("No reply, cancellation, or inability to interact means no installation and no saved preference. Do not repeatedly ask.");
            expect(prose).toContain("Offer **Upgrade now**, **Not now**, **Never ask again**.");
        }
        const review = join(ROOT, "skills/review/SKILL.md.tmpl");
        const claude = claudeRuntimePaths(renderTemplate(readFileSync(review, "utf8"), "review"), "/fixture/runtime");
        const codex = buildExternalSkill(getHostConfig("codex"), "review", review, ROOT).files[0]!.content;
        const agyReview = buildExternalSkill(getHostConfig("agy"), "review", review, ROOT).files
            .map(file => file.content).join("\n");
        const pointer = '`UPGRADE_AVAILABLE <old> <new>`: read and follow the "Inline upgrade flow" section in ';
        expect(claude).toContain(pointer + "`/fixture/runtime/skills/upgrade/SKILL.md`.");
        expect(codex).toContain(pointer + "`${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-upgrade/SKILL.md`.");
        expect(agyReview).toContain(pointer + "`${PARAX_SKILLS_ROOT:-$HOME/.gemini/config/plugins/parax/skills}/parax-upgrade/SKILL.md`.");
    });

    test("direct force check preserves its real exit and uses one quoted runtime path", () => {
        const result = execute(block(STANDALONE, INLINE), 7);
        expect(result.exitCode).toBe(7);
        expect(result.events).toEqual([{name: "parax-upgrade-check", args: ["--force"]}]);
    });

    test.each([
        ["**Not now:**", "**Never ask again:**", "parax-upgrade-check", ["--snooze", "2.0.0"]],
        ["**Never ask again:**", RUN, "parax-config", ["set", "update_check", "false"]],
        [UNPINNED, PINNED, "parax-upgrade", []],
        [PINNED, "## Show what's new", "parax-upgrade", ["--version", "1.0.0"]],
    ] as const)("executes the fixed command for %s without masking failure", (start, end, name, args) => {
        const result = execute(block(start, end), 3);
        expect(result.exitCode).toBe(3);
        expect(result.events).toEqual([{name, args: [...args]}]);
    });
});
