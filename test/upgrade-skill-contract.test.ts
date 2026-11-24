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
 * @param needle 命令中的唯一文本
 */
function block(text: string, needle: string): string {
    const matches = [...text.matchAll(/```bash\n([\s\S]*?)\n```/g)].filter((match) => match[1]!.includes(needle));
    expect(matches).toHaveLength(1);
    return matches[0]![1]!;
}

/**
 * 执行正式入口的固定命令并保留调用数据
 * @param script 提取的 Bash 块
 * @param values 模拟命令输出和当前进程偏好
 */
function execute(script: string, values: Record<string, string> = {}) {
    const root = mkdtempSync(join(tmpdir(), "parax upgrade ' commands "));
    roots.push(root);
    const runtime = join(root, "installed runtime");
    const bin = join(runtime, "bin");
    const calls = join(root, "calls.jsonl");
    mkdirSync(bin, {recursive: true});
    for (const name of ["parax-upgrade-check", "parax-upgrade", "parax-config"]) {
        writeFileSync(join(bin, `${name}.ts`), `
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({name: ${JSON.stringify(name)}, args: process.argv.slice(2), cwd: process.cwd()}) + "\\n");
console.log(process.env.FAKE_OUTPUT ?? "false");
process.exit(Number(process.env.FAKE_EXIT ?? 0));
`);
    }
    const env = lifecycleEnvironment(root);
    const result = Bun.spawnSync(["bash", "-c", script], {
        cwd: root, env: {...process.env, ...env, PARAX_ROOT: runtime, PARAX_AUTO_UPGRADE: "", NEW_VERSION: "2.0.0", ...values},
        stdout: "pipe", stderr: "pipe",
    });
    let events: Array<{name: string; args: string[]; cwd: string}> = [];
    try {
        events = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
        }
    }
    return {exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString(), events};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Upgrade entry contract", () => {
    test("uses the existing natural-expression resolver without a preamble", () => {
        expect(SKILL_PREAMBLE_TIERS.upgrade).toBeNull();
        expect(skillPreambleContractErrors(SOURCE, "upgrade")).toEqual([]);
        expect(SOURCE.match(/\{\{[A-Z_]+\}\}/g)).toEqual(["{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}"]);
        expect(PRODUCT).toContain("## Make AI Speak Like a Human");
        expect(PRODUCT).not.toContain("## Preamble");
    });

    test.each([SOURCE, PRODUCT])("keeps direct authorization separate from inline choices", (text) => {
        expect(text).toContain("## Standalone invocation");
        expect(text).toContain("The user's direct request already authorizes this upgrade.");
        expect(text).toContain("Do not ask\nthe inline four-option question again.");
        expect(text).toContain("No output or a failed\ncheck means the latest release was not confirmed");
        expect(text).toContain("The preamble has already handled JUST_UPGRADED.");
        expect(text).toContain("Both lines may appear together");
        expect(text).toContain("No reply, cancellation, or inability to interact");
        expect(text).toContain("still authorizes the current upgrade");
        expect(text).toContain("SNOOZED <version> <level> <duration-seconds>");
        expect(text).toContain("Do not write the state file yourself");
        expect(text).toContain("claim upgrade success or show **Show what's new**");
        expect(text).toContain("Notification failures warn and continue");
    });

    test.each([SOURCE, PRODUCT])("limits browser and rollback promises and reads the installed changelog", (text) => {
        expect(text).toContain("staleRecovered");
        expect(text).toContain("without force/restart");
        expect(text).toContain("only those Runtime directories");
        expect(text).toContain("including the owned legacy Codex directory");
        expect(text).toContain("Backup-cleanup warnings do not roll back");
        expect(text).toContain("PARAX_UPGRADE_OK <source> <old> <new>");
        expect(text).toContain("CHANGELOG.md from the verified new installed\nRuntime, not an old package or Git checkout");
        expect(text).toContain("`(old, new]`");
        expect(text).toContain("If the file is absent, report only the");
        expect(text).toContain("If reading fails or the version interval is missing");
        expect(text).toContain("For a standalone invocation, finish after");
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

    test("both hosts retain the exact inline entry used by the shared generator", () => {
        const generated = buildExternalSkill(getHostConfig("codex"), "upgrade", TEMPLATE, ROOT, "/tmp/parax-upgrade-render-only");
        expect(generated.files[0]!.content).toContain("name: parax-upgrade");
        expect(generated.files[0]!.content).toContain("## Inline upgrade flow");
        expect(generated.files[0]!.content).toContain("${PARAX_ROOT:-$HOME/.codex/parax}/bin/parax-upgrade.ts");
        expect(PRODUCT).toContain("## Inline upgrade flow");
        const pointer = genUpgradeCheck("${PARAX_ROOT}").split("\n").find((line) => line.includes("UPGRADE_AVAILABLE"));
        expect(pointer).toContain("${PARAX_ROOT}/skills/upgrade/SKILL.md");
        expect(pointer).toContain('"Inline upgrade flow"');
    });

    test("direct force check preserves its real exit and uses one quoted runtime path", () => {
        const result = execute(block(PRODUCT, "--force"), {FAKE_EXIT: "7", FAKE_OUTPUT: ""});
        expect(result.exitCode).toBe(7);
        expect(result.events.map(({name, args}) => ({name, args}))).toEqual([{name: "parax-upgrade-check", args: ["--force"]}]);
    });

    test("the process override avoids the saved-preference query", () => {
        const result = execute(block(PRODUCT, "AUTO_UPGRADE="), {PARAX_AUTO_UPGRADE: "1"});
        expect(result.stdout).toBe("AUTO_UPGRADE=true\n");
        expect(result.events).toEqual([]);
    });

    test("a saved automatic preference is read through the production command", () => {
        const result = execute(block(PRODUCT, "AUTO_UPGRADE="), {FAKE_OUTPUT: "true"});
        expect(result.stdout).toBe("AUTO_UPGRADE=true\n");
        expect(result.events[0]!.args).toEqual(["get", "auto_upgrade"]);
    });

    test("a failed preference read requires a choice rather than enabling installation", () => {
        const result = execute(block(PRODUCT, "AUTO_UPGRADE="), {FAKE_OUTPUT: "true", FAKE_EXIT: "1"});
        expect(result.stdout).toBe("AUTO_UPGRADE=false\n");
        expect(result.stderr).toContain("explicit choice is required");
    });

    test.each([
        ["set auto_upgrade true", "parax-config", ["set", "auto_upgrade", "true"]],
        ["set update_check false", "parax-config", ["set", "update_check", "false"]],
        ['--snooze "$NEW_VERSION"', "parax-upgrade-check", ["--snooze", "2.0.0"]],
        ['"${PARAX_ROOT}/bin/parax-upgrade.ts"', "parax-upgrade", []],
    ] as const)("executes the selected fixed command %s without masking failure", (needle, name, args) => {
        const result = execute(block(PRODUCT, needle), {FAKE_EXIT: "3"});
        expect(result.exitCode).toBe(3);
        expect(result.events.map((event) => ({name: event.name, args: event.args}))).toEqual([{name, args: [...args]}]);
    });
});
