/**
 * @fileoverview 验证 Setup 宿主选择和公共配置交互
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
import {resolveInteractiveConfigSpecs} from "../bin/parax-config.ts";
import {promptForConfigChanges} from "../lib/interactive-prompts.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const SETUP = join(ROOT, "setup.ts");
const CLI = join(ROOT, "bin", "parax.ts");
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();

type Result = {exitCode: number; stdout: string; stderr: string};
type SelectOptions = {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValue?: string;
};
type MultiselectOptions = {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValues?: string[];
    required?: boolean;
};
type ConfirmOptions = {message: string; initialValue?: boolean};
type FakePromptApi = {
    select(options: SelectOptions): Promise<unknown>;
    multiselect(options: MultiselectOptions): Promise<unknown>;
    confirm(options: ConfirmOptions): Promise<unknown>;
    note(message: string, title?: string): void;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
};

const BASE_PROMPT_API: FakePromptApi = {
    /**
     * 拒绝意外的单选提示
     */
    async select() {
        throw new Error("select prompt was not expected");
    },
    /**
     * 拒绝意外的多选提示
     */
    async multiselect() {
        throw new Error("multiselect prompt was not expected");
    },
    /**
     * 拒绝意外的确认提示
     */
    async confirm() {
        throw new Error("confirm prompt was not expected");
    },
    /**
     * 忽略测试提示说明
     */
    note() {},
    /**
     * 判断结果是否表示取消
     * @returns 始终为 false
     */
    isCancel: () => false,
    /**
     * 忽略取消消息
     */
    cancel: () => undefined,
};

let sandbox = UNINITIALIZED_DIR;
let inheritedHostHome = UNINITIALIZED_DIR;
let nonInteractiveResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};
let inheritedHostResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};
let removedSkillsFlagResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};

/**
 * 在隔离环境中执行命令
 * @param command 命令及其参数
 * @param home 临时主目录
 * @param overrides 额外环境变量
 * @returns 命令结果
 */
function run(
    command: string[],
    home: string,
    overrides: Record<string, string> = {},
): Result {
    const child = Bun.spawnSync(command, {
        cwd: sandbox,
        env: {
            ...process.env,
            ...lifecycleEnvironment(sandbox, {
                HOME: home,
                CLAUDE_CONFIG_DIR: join(home, ".claude"),
                PARAX_STATE_ROOT: join(home, ".parax"),
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                ...overrides,
            }),
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-host-tui-"));
    const nonInteractiveHome = join(sandbox, "non-interactive-home");
    inheritedHostHome = join(sandbox, "inherited-host-home");
    const removedFlagHome = join(sandbox, "removed-flag-home");
    for (const home of [nonInteractiveHome, inheritedHostHome, removedFlagHome]) {
        mkdirSync(home, {recursive: true});
    }

    nonInteractiveResult = run([process.execPath, SETUP, "--quiet"], nonInteractiveHome, {PATH: nonInteractiveHome});
    inheritedHostResult = run(
        [process.execPath, SETUP, "--quiet"],
        inheritedHostHome,
        {PARAX_HOST: "claude", PATH: inheritedHostHome},
    );
    removedSkillsFlagResult = run([
        process.execPath, SETUP, "--host", "claude", "--skills", "plan", "--quiet",
    ], removedFlagHome);
});

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("production setup host behavior", () => {
    test("default auto fails when neither native host is available", () => {
        expect(nonInteractiveResult.exitCode).toBe(1);
        expect(nonInteractiveResult.stderr).toContain("--host auto found no supported host CLI");
    });

    test("an inherited PARAX_HOST does not count as an explicit setup choice", () => {
        expect(inheritedHostResult.exitCode).toBe(1);
        expect(inheritedHostResult.stderr).toContain("--host auto found no supported host CLI");
        expect(existsSync(join(inheritedHostHome, ".parax", "runtime"))).toBe(false);
    });

    if (process.platform === "linux") {
        test("auto ignores a Windows shim and finds a later Linux Claude CLI", () => {
            const windows = join(sandbox, "windows");
            const linux = join(sandbox, "linux");
            for (const dir of [windows, linux]) {
                mkdirSync(dir);
                writeFileSync(join(dir, "claude"), "#!/bin/sh\nexit 0\n", {mode: 0o755});
            }
            const invoked = join(sandbox, "windows-codex-invoked");
            writeFileSync(join(windows, "codex"), `#!/bin/sh\nprintf invoked > "${invoked}"\nexit 0\n`, {mode: 0o755});
            writeFileSync(join(linux, "wslpath"), `#!/bin/sh\ncase "$2" in */windows|*/windows/*) printf '%s\\n' 'C:\\commands' ;; *) printf '%s\\n' "$2" ;; esac\n`, {mode: 0o755});
            const home = join(sandbox, "linux\\home");
            // 系统工具只对浏览器可见，宿主探测只看夹具目录
            const browser = join(sandbox, "launch-browser");
            writeFileSync(browser, '#!/bin/sh\nPATH="$TEST_BROWSER_PATH" exec "$TEST_BROWSER" "$@"\n', {mode: 0o755});
            const result = run([process.execPath, SETUP, "--quiet"], home, {
                PATH: `${windows}:${linux}`,
                PARAX_BROWSER_EXECUTABLE_PATH: browser,
                TEST_BROWSER_PATH: process.env.PATH ?? "",
                TEST_BROWSER: BROWSER_EXECUTABLE,
            });
            expect(result.exitCode, result.stderr).toBe(0);
            expect(existsSync(join(home, ".codex", "parax"))).toBe(false);
            expect(existsSync(invoked)).toBe(false);
            expect(result.stdout).toContain("Claude Code: ready");
            const hooks = JSON.parse(readFileSync(join(home, ".claude/skills/parax/hooks/hooks.json"), "utf8"));
            expect(hooks.hooks.Stop[0].hooks[0].command).toContain(join(home, ".parax/runtime"));
        });
    }

    test("the discarded per-skill flag is rejected before creating a runtime", () => {
        expect(removedSkillsFlagResult.exitCode).not.toBe(0);
        expect(removedSkillsFlagResult.stderr).toContain("unknown argument '--skills'");
    });
});

describe("public config prompt", () => {
    test("offers user settings but omits routing_declined internal state", () => {
        const specs = resolveInteractiveConfigSpecs({});
        expect(specs.map((spec) => spec.key)).toEqual([
            "branch_naming_default",
            "update_check",
            "claude_api_recovery",
            "codex_reviews",
            "skip_eng_review",
        ]);
        expect(specs.find((spec) => spec.key === "update_check")?.current).toBe("true");
        const label = specs.find((spec) => spec.key === "skip_eng_review")!.label;
        expect(label).toMatch(/engineering review/i);
        expect(label).toMatch(/dashboard/i);
    });

    test("exposes the complete current menu to the config Skill", () => {
        const home = join(sandbox, "menu-home");
        const set = run([process.execPath, CLI, "config", "set", "update_check", "false"], home);
        expect(set.exitCode, set.stderr).toBe(0);
        const result = run([process.execPath, "-e",
            `import {currentInteractiveConfigSpecs} from ${JSON.stringify(join(ROOT, "bin/parax-config.ts"))}; console.log(JSON.stringify(currentInteractiveConfigSpecs()));`,
        ], home);
        expect(result.exitCode, result.stderr).toBe(0);
        const specs = JSON.parse(result.stdout) as ReturnType<typeof resolveInteractiveConfigSpecs>;
        expect(specs.find(({key}) => key === "update_check")).toMatchObject({current: "false", source: "set"});
        const keys = specs.map(({key}) => key);
        expect(keys).toEqual([
            "branch_naming_default",
            "update_check",
            "claude_api_recovery",
            "codex_reviews",
            "skip_eng_review",
        ]);
        expect(keys).not.toContain("routing_declined");
    });

    test("returns a confirmed closed-value change", async () => {
        const api: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 选择更新检查配置
             */
            async multiselect() {
                return ["update_check"];
            },
            /**
             * 关闭更新检查
             */
            async select() {
                return "false";
            },
            /**
             * 确认配置变更
             */
            async confirm() {
                return true;
            },
        };

        const changes = await promptForConfigChanges([
            {
                key: "update_check",
                label: "Update checks",
                current: "true",
                defaultValue: "true",
                source: "default",
                values: ["true", "false"],
            },
        ], api);
        expect(changes).toEqual([{
            key: "update_check",
            label: "Update checks",
            action: "set",
            value: "false",
            previous: "true",
        }]);
    });

    test("cancelling configuration leaves the settings unchanged", async () => {
        const specs = resolveInteractiveConfigSpecs({});
        const cancelled = Symbol("cancelled");
        let message = "";
        const cancelApi: FakePromptApi = {
            ...BASE_PROMPT_API,
            /**
             * 返回取消标记
             */
            async multiselect() {
                return cancelled;
            },
            /**
             * 识别取消标记
             * @param value 提示结果
             * @returns 是否为取消标记
             */
            isCancel: (value) => value === cancelled,
            /**
             * 记录取消消息
             * @param value 取消消息
             */
            cancel(value) {
                message = value;
            },
        };
        expect(await promptForConfigChanges(specs, cancelApi)).toBeNull();
        expect(message.trim()).toBeTruthy();
    });

    test("cancelling the second edit discards the batch without confirmation", async () => {
        const specs = resolveInteractiveConfigSpecs({});
        const cancelled = Symbol("cancelled");
        const replies = ["false", cancelled];
        let selections = 0;
        let cancellations = 0;
        const changes = await promptForConfigChanges(specs, {
            ...BASE_PROMPT_API,
            multiselect: async () => ["update_check", "codex_reviews", "skip_eng_review"],
            select: async () => replies[selections++],
            isCancel: (value) => value === cancelled,
            cancel() {
                cancellations++;
            },
        });
        expect(changes).toBeNull();
        expect(selections).toBe(2);
        expect(cancellations).toBe(1);
    });

    test("selecting the current value makes no change and needs no confirmation", async () => {
        const specs = resolveInteractiveConfigSpecs({});
        expect(await promptForConfigChanges(specs, {
            ...BASE_PROMPT_API,
            multiselect: async () => ["update_check"],
            select: async () => "true",
        })).toEqual([]);
    });

    test("returns the confirmed reset of an explicit setting", async () => {
        const specs = resolveInteractiveConfigSpecs({update_check: "false"});
        const changes = await promptForConfigChanges(specs, {
            ...BASE_PROMPT_API,
            multiselect: async () => ["update_check"],
            async select({options}) {
                expect(options.map(({value}) => value)).toContain("__reset__");
                return "__reset__";
            },
            confirm: async () => true,
        });
        expect(changes).toEqual([{key: "update_check", label: specs.find(({key}) => key === "update_check")!.label,
            action: "reset", previous: "false"}]);
    });
});

describe("public parax config command", () => {
    test("exposes defaults and normal get/set/list commands through the package CLI", () => {
        const home = join(sandbox, "config-home");
        mkdirSync(home, {recursive: true});

        const defaults = run([process.execPath, CLI, "config", "defaults"], home);
        expect(defaults.exitCode, defaults.stderr).toBe(0);
        const rows = JSON.parse(defaults.stdout) as Array<Record<string, string>>;
        expect(rows).toEqual([
            {key: "routing_declined", value: "false"},
            {key: "branch_naming_default", value: "ask"},
            {key: "update_check", value: "true"},
            {key: "claude_api_recovery", value: "true"},
            {key: "codex_reviews", value: "enabled"},
            {key: "skip_eng_review", value: "false"},
        ]);

        expect(run([process.execPath, CLI, "config", "set", "update_check", "false"], home).exitCode).toBe(0);
        expect(run([process.execPath, CLI, "config", "get", "update_check"], home).stdout).toBe("false");
        expect(JSON.parse(run([process.execPath, CLI, "config", "list"], home).stdout))
            .toEqual(rows.map(({key, value}) => key === "update_check"
                ? {key, value: "false", source: "set"}
                : {key, value, source: "default"}));
    });

    test("reset removes an explicit value and restores the implicit default", () => {
        const home = join(sandbox, "config-reset-home");
        mkdirSync(home, {recursive: true});

        expect(run([process.execPath, CLI, "config", "set", "update_check", "false"], home).exitCode)
            .toBe(0);
        expect(run([process.execPath, CLI, "config", "reset", "update_check"], home).exitCode)
            .toBe(0);
        expect(run([process.execPath, CLI, "config", "get", "update_check"], home).stdout)
            .toBe("true");
        expect(run([process.execPath, CLI, "config", "is-set", "update_check"], home).stdout)
            .toBe("false");
    });

    test("a non-interactive bare config command explains the explicit alternatives", () => {
        const home = join(sandbox, "bare-config-home");
        mkdirSync(home, {recursive: true});
        const result = run([process.execPath, CLI, "config"], home);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("config list|get|set|reset|defaults");
    });
});
