/**
 * @fileoverview 验证升级入口的合同指令、宿主生成和固定命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, SKILL_PREAMBLE_TIERS, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";
import {genUpgradeCheck} from "../scripts/resolvers/preamble/gen-upgrade-check.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills/upgrade/SKILL.md.tmpl");
const SOURCE = readFileSync(TEMPLATE, "utf8");
const PRODUCT = readFileSync(join(ROOT, "skills/upgrade/SKILL.md"), "utf8");
const roots: string[] = [];

/**
 * 提取包含指定命令的完整 Bash 块
 * @param text 入口正文
 * @param needle 命令的末尾文本
 */
function block(text: string, needle: string): string {
    const matches = [...text.matchAll(/```bash\n([\s\S]*?)\n```/g)].filter((match) => match[1]!.endsWith(needle));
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
        expect(skillPreambleContractErrors(SOURCE, "upgrade")).toEqual([]);
        expect(SOURCE.match(/\{\{[A-Z_]+\}\}/g)).toBeNull();
        expect(PRODUCT).not.toContain("## Preamble");
    });

    test.each([SOURCE, PRODUCT])("keeps direct authorization separate from inline choices", (text) => {
        const prose = text.replace(/\s+/g, " ");
        expect(prose).toContain("## Standalone invocation");
        expect(prose).toContain("The user's direct request already authorizes this upgrade.");
        expect(prose).toContain("Do not ask the inline question again.");
        expect(prose).toContain("No output or a failed check means the latest release was not confirmed");
        expect(prose).toContain("The preamble has already handled JUST_UPGRADED.");
        expect(prose).toContain("Both lines may appear together");
        expect(prose).toContain("No reply, cancellation, or inability to interact");
        expect(prose).toContain("the user's explicit **Upgrade now** choice for this notification");
        expect(prose).toContain("SNOOZED <version> <level> <duration-seconds>");
        expect(prose).toContain("Do not write the state file yourself");
        expect(prose).toContain("claim upgrade success or show **Show what's new**");
        expect(prose).toContain("Notification failures warn and continue");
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
        expect(prose).toContain("including the owned legacy Codex directory");
        expect(prose).toContain("Backup-cleanup warnings do not roll back");
        expect(prose).toContain("PARAX_UPGRADE_OK <source> <old> <new>");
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
        expect(prose).toContain("Only after a forward PARAX_UPGRADE_OK, read CHANGELOG.md");
    });

    test.each([SOURCE, PRODUCT])("leaves the completed-change notice with the preamble", (text) => {
        const inline = text.split("## Inline upgrade flow")[1]!.split("### Step 1:")[0]!;
        expect(genUpgradeCheck("${PARAX_ROOT}")).toContain("JUST_UPGRADED");
        expect(inline).toContain("inspection only or installation writes are prohibited");
        expect(inline).toContain("without installing or changing preferences");
        expect(inline).toContain("The preamble has already handled JUST_UPGRADED.");
        expect(inline).not.toContain("first report that completed change");
        expect(inline).not.toContain("explain the actual version change");
        expect(text.indexOf("Handle every output line separately.")).toBeLessThan(text.indexOf("## Inline upgrade flow"));
    });

    test("all hosts retain the exact inline entry used by the shared generator", async () => {
        const generated = buildExternalSkill(getHostConfig("codex"), "upgrade", TEMPLATE, ROOT, "/tmp/parax-upgrade-render-only");
        expect(generated.files[0]!.content).toContain("name: parax-upgrade");
        expect(generated.files[0]!.content).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-upgrade.ts");
        const agy = buildExternalSkill(getHostConfig("agy"), "upgrade", TEMPLATE, ROOT).files[0]!.content;
        expect(agy).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/agy}/bin/parax-upgrade.ts");
        expect(agy).toContain("backs up the owned plugin directory");
        expect(agy).toContain("directories and the AGY plugin, not cached releases");
        for (const text of [PRODUCT, generated.files[0]!.content, agy]) {
            const prose = text.replace(/\s+/g, " ");
            expect(prose).toContain("ask once with the host's native question tool");
            expect(text.split("## Inline upgrade flow")[1]).not.toContain("AskUserQuestion");
            expect(prose).toContain("## Inline upgrade flow");
            expect(prose).toContain("Do not mark any choice as recommended.");
            expect(prose).toContain("No reply, cancellation, or inability to interact means no installation and no saved preference. Do not repeatedly ask.");
            expect(prose).toContain("Offer **Upgrade now**, **Not now**, **Never ask again**.");
        }
        const review = join(ROOT, "skills/review/SKILL.md.tmpl");
        const {renderTemplate} = await import("../scripts/gen-skill-docs.ts");
        const {rewriteClaudeSkill} = await import("../setup.ts");
        const claude = rewriteClaudeSkill(renderTemplate(readFileSync(review, "utf8"), "review"), "/fixture/runtime");
        const codex = buildExternalSkill(getHostConfig("codex"), "review", review, ROOT).files[0]!.content;
        const pointer = '`UPGRADE_AVAILABLE <old> <new>`: read and follow the "Inline upgrade flow" section in ';
        expect(claude).toContain(pointer + "`/fixture/runtime/skills/upgrade/SKILL.md`.");
        expect(codex).toContain(pointer + "`${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-upgrade/SKILL.md`.");
    });

    test("direct force check preserves its real exit and uses one quoted runtime path", () => {
        const result = execute(block(PRODUCT, "--force"), 7);
        expect(result.exitCode).toBe(7);
        expect(result.events).toEqual([{name: "parax-upgrade-check", args: ["--force"]}]);
    });

    test.each([
        ["set update_check false", "parax-config", ["set", "update_check", "false"]],
        ['--snooze "$NEW_VERSION"', "parax-upgrade-check", ["--snooze", "2.0.0"]],
        ['"${PARAX_ROOT}/bin/parax-upgrade.ts"', "parax-upgrade", []],
        ['--version "$REQUESTED_VERSION"', "parax-upgrade", ["--version", "1.0.0"]],
    ] as const)("executes the selected fixed command %s without masking failure", (needle, name, args) => {
        const result = execute(block(PRODUCT, needle), 3);
        expect(result.exitCode).toBe(3);
        expect(result.events).toEqual([{name, args: [...args]}]);
    });
});
