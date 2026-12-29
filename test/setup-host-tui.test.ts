/**
 * @fileoverview 验证 Setup 宿主选择和公共配置交互
 */
import {afterAll, beforeAll, describe, expect, spyOn, test} from "bun:test";
import {
    existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";
import {editConfig} from "../bin/parax-config.ts";
import {applyConfigChanges, currentConfigMenuSpecs} from "../lib/config/store.ts";
import {prepareAgentCatalog, readAgentCatalog} from "../lib/agents/catalog";
import {readExternalRoutes} from "../lib/agents/routes";
import {getConfigValue, readMaxConcurrency, readProjectSnapshot, readUserConfig, writeProjectSettings} from "../lib/config/settings";
import {findProject, withParaxDbReadOnly} from "../lib/db";
import {runConfigMenu, type ConfigMenuApi} from "../lib/config/menu.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, lifecyclePath} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const SETUP = join(ROOT, "setup.ts");
const CLI = join(ROOT, "bin", "parax.ts");

type Result = {exitCode: number; stdout: string; stderr: string};
const BASE_CONFIG_MENU_API: ConfigMenuApi = {
    /**
     * 拒绝意外的输入提示
     */
    async multiline() {
        throw new Error("multiline prompt was not expected");
    },
    /**
     * 拒绝意外的单行输入提示
     */
    async text() {
        throw new Error("text prompt was not expected");
    },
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
        env: lifecycleEnvironment(sandbox, {
            HOME: home,
            CLAUDE_CONFIG_DIR: join(home, ".claude"),
            PARAX_STATE_ROOT: join(home, ".parax"),
            PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
            PATH: lifecyclePath(sandbox).split(delimiter)
                .filter(dir => !Bun.which("claude", {PATH: dir}) && !Bun.which("codex", {PATH: dir})).join(delimiter),
            ...overrides,
        }),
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
    test("default auto fails when no native host is available", () => {
        expect(nonInteractiveResult.exitCode).toBe(1);
        expect(existsSync(join(sandbox, "non-interactive-home/.parax/parax.db"))).toBe(false);
        expect(existsSync(join(sandbox, "non-interactive-home/.parax/runtimes"))).toBe(false);
        expect(nonInteractiveResult.stderr).toContain("--host auto found no supported host CLI");
    });

    test("an inherited PARAX_HOST does not count as an explicit setup choice", () => {
        expect(inheritedHostResult.exitCode).toBe(1);
        expect(inheritedHostResult.stderr).toContain("--host auto found no supported host CLI");
        expect(existsSync(join(inheritedHostHome, ".parax/parax.db"))).toBe(false);
        expect(existsSync(join(inheritedHostHome, ".parax/runtimes"))).toBe(false);
    });

    if (process.platform === "linux") {
        test("auto ignores a Windows shim and finds a later Linux Claude CLI", () => {
            const windows = join(sandbox, "windows");
            const linux = join(sandbox, "linux");
            for (const dir of [windows, linux]) {
                mkdirSync(dir);
            }
            writeFileSync(join(windows, "claude"), "#!/bin/sh\nexit 0\n", {mode: 0o755});
            const invoked = join(sandbox, "windows-codex-invoked");
            writeFileSync(join(windows, "codex"), `#!/bin/sh\nprintf invoked > "${invoked}"\nexit 0\n`, {mode: 0o755});
            writeFileSync(join(linux, "wslpath"), `#!/bin/sh\ncase "$2" in */windows|*/windows/*) printf '%s\\n' 'C:\\commands' ;; *) printf '%s\\n' "$2" ;; esac\n`, {mode: 0o755});
            const home = join(sandbox, "linux\\home");
            // 系统工具只对浏览器可见，宿主探测只看夹具目录
            const browser = join(sandbox, "launch-browser");
            writeFileSync(browser, '#!/bin/sh\nPATH="$TEST_BROWSER_PATH" exec "$TEST_BROWSER" "$@"\n', {mode: 0o755});
            const env = {
                PATH: `${windows}:${linux}`,
                PARAX_BROWSER_EXECUTABLE_PATH: browser,
                TEST_BROWSER_PATH: process.env.PATH ?? "",
                TEST_BROWSER: BROWSER_EXECUTABLE,
            };
            const shimHome = join(sandbox, "shim-home");
            const missing = run([process.execPath, SETUP, "--quiet"], shimHome, env);
            expect(missing.exitCode).toBe(1);
            expect(missing.stderr).toContain("--host auto found no supported host CLI");
            expect(existsSync(join(shimHome, ".parax/parax.db"))).toBe(false);
            expect(existsSync(join(shimHome, ".parax/runtimes"))).toBe(false);
            writeFileSync(join(linux, "claude"), "#!/bin/sh\nexit 0\n", {mode: 0o755});
            const result = run([process.execPath, SETUP, "--quiet"], home, env);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(existsSync(join(home, ".parax", "runtimes", "codex"))).toBe(false);
            expect(existsSync(invoked)).toBe(false);
            expect(result.stdout).toContain("Claude Code: ready");
            const hooks = JSON.parse(readFileSync(join(home, ".claude/skills/parax/hooks/hooks.json"), "utf8"));
            expect(hooks.hooks.Stop[0].hooks[0].command).toBe(`"${join(home, ".parax/runtimes/claude")}"/hooks/claude/recovery-hook`);
        });
    }

    test("the discarded per-skill flag is rejected before creating a runtime", () => {
        expect(removedSkillsFlagResult.exitCode).toBe(2);
        expect(existsSync(join(sandbox, "removed-flag-home/.parax/parax.db"))).toBe(false);
        expect(existsSync(join(sandbox, "removed-flag-home/.parax/runtimes"))).toBe(false);
        expect(removedSkillsFlagResult.stderr).toContain("unknown argument '--skills'");
    });
});

/**
 * 单独编辑全局设置
 * @param specs 公开设置及当前值
 * @param api 题目应答
 */
async function runSettingsMenu(specs: ReturnType<typeof currentConfigMenuSpecs>, api: ConfigMenuApi) {
    let menu = true;
    const result = await runConfigMenu({specs, tools: "", reviews: [], globalPatterns: "", branches: async () => [], catalogs: [],
        seed: async () => [], externalRouteSummary: () => "", refresh: async () => ({candidates: [], preview: []})}, {
        ...api,
        /**
         * 先选全局设置，再交给用例选择具体项目
         * @param options 多选提示
         */
        async multiselect(options) {
            if (menu) {
                menu = false;
                return ["settings"];
            }
            return api.multiselect(options);
        },
    });
    return result?.changes ?? null;
}

/**
 * 从隔离配置快照读取全局枚举菜单
 * @param env 配置目录
 */
function globalSpecs(env = {PARAX_STATE_ROOT: join(sandbox, "defaults")}) {
    return currentConfigMenuSpecs(sandbox, env).filter(spec => spec.scope === "global" && spec.action === "set");
}

describe("public config menu", () => {
    test("keeps the original menu numbers for all seven public enums", () => {
        const specs = globalSpecs();
        expect(specs.map((spec) => spec.key)).toEqual([
            "routing_declined",
            "branch_naming_default",
            "update_check",
            "api_recovery_enabled",
            "external_reviews",
            "skip_eng_review",
            "monitor_enabled",
        ]);
        expect(specs.map(spec => spec.number)).toEqual([1, 2, 3, 4, 5, 6, 18]);
        expect(specs.find((spec) => spec.key === "update_check")?.current).toBe("true");
        const label = specs.find((spec) => spec.key === "skip_eng_review")!.label;
        expect(label).toBe("Skip engineering review prompts & Dashboard gate");
    });

    test("exposes the complete current menu to the config Skill", () => {
        const home = join(sandbox, "menu-home");
        const set = run([process.execPath, CLI, "config", "set", "update_check", "false"], home);
        expect(set.exitCode, set.stderr).toBe(0);
        const result = run([process.execPath, "-e",
            `import {currentConfigMenuSpecs} from ${JSON.stringify(join(ROOT, "lib/config/store.ts"))}; console.log(JSON.stringify(currentConfigMenuSpecs()));`,
        ], home);
        expect(result.exitCode, result.stderr).toBe(0);
        const specs = JSON.parse(result.stdout) as ReturnType<typeof currentConfigMenuSpecs>;
        expect(specs.find(({key}) => key === "update_check")).toMatchObject({current: "false", source: "set"});
        expect(specs).toHaveLength(18);
        expect(specs[17]).toMatchObject({number: 18, key: "monitor_enabled", scope: "global", action: "set", current: "false"});
        expect(specs[0]).toMatchObject({key: "routing_declined", number: 1});
        expect(specs.slice(11, 17).map(item => item.source)).toEqual(Array(6).fill("requires a Git working tree"));
    });

    test("returns a confirmed closed-value change", async () => {
        const api: ConfigMenuApi = {
            ...BASE_CONFIG_MENU_API,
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

        const changes = await runSettingsMenu(globalSpecs(), api);
        expect(changes).toEqual([{
            key: "update_check",
            label: "Automatic update checks",
            action: "set",
            value: "false",
            previous: "true",
        }]);
    });

    test("cancelling configuration leaves the settings unchanged", async () => {
        const specs = globalSpecs();
        const cancelled = Symbol("cancelled");
        let message = "";
        const cancelApi: ConfigMenuApi = {
            ...BASE_CONFIG_MENU_API,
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
        expect(await runSettingsMenu(specs, cancelApi)).toBeNull();
        expect(message.trim()).toBeTruthy();
    });

    test("cancelling the second edit discards the batch without confirmation", async () => {
        const specs = globalSpecs();
        const cancelled = Symbol("cancelled");
        const replies = ["false", cancelled];
        let selections = 0;
        let cancellations = 0;
        const changes = await runSettingsMenu(specs, {
            ...BASE_CONFIG_MENU_API,
            multiselect: async () => ["update_check", "external_reviews", "skip_eng_review"],
            select: async () => replies[selections++],
            isCancel: (value) => value === cancelled,
            /**
             * 记录批量编辑的取消次数
             */
            cancel() {
                cancellations++;
            },
        });
        expect(changes).toBeNull();
        expect(selections).toBe(2);
        expect(cancellations).toBe(1);
    });

    test("selecting the current value makes no change and needs no confirmation", async () => {
        const specs = globalSpecs();
        expect(await runSettingsMenu(specs, {
            ...BASE_CONFIG_MENU_API,
            multiselect: async () => ["update_check"],
            select: async () => "true",
            /**
             * 拒绝把未修改的选择当成取消
             */
            cancel() {
                throw new Error("selecting the current value must not cancel the menu");
            },
        })).toBeNull();
    });

    test("returns the confirmed reset of an explicit setting", async () => {
        const env = {PARAX_STATE_ROOT: join(sandbox, "explicit-reset")};
        applyConfigChanges([{key: "update_check", action: "set", label: "Update", previous: "true", value: "false"}], env);
        const specs = globalSpecs(env);
        const changes = await runSettingsMenu(specs, {
            ...BASE_CONFIG_MENU_API,
            multiselect: async () => ["update_check"],
            /**
             * 核对并选择重置项
             * @param options 可用选项
             */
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

describe("four-block config menu", () => {
    const stop = Symbol("stop");

    /**
     * 用隔离工具和应答驱动真实编辑入口
     * @param replies 依次提供的选项、输入和确认
     */
    function configMenuFixture(...replies: unknown[]) {
        const home = mkdtempSync(join(sandbox, "config-menu-"));
        const root = join(home, "state");
        const env = {HOME: home, PARAX_STATE_ROOT: root, PARAX_PROJECT_SLUG: "selected", CODEX_HOME: home, PATH: home};
        symlinkSync(Bun.which("git")!, join(home, "git"));
        const calls = join(home, "calls");
        writeFileSync(join(home, "agy"), `#!/bin/sh
case "$1" in
--version) echo 1.2.3 ;;
models) echo models >> "${calls}"; echo orchestrator ;;
esac`, {mode: 0o755});
        const cache = join(home, "models_cache.json");
        /**
         * 替换隔离清单中的模型
         * @param slug 模型代码
         */
        const publish = (slug: string) => writeFileSync(cache, JSON.stringify({models: [{slug, visibility: "list",
            supported_reasoning_levels: ["high", "low", "medium"].map(effort => ({effort}))}]}));
        publish("alpha");
        const notes: string[] = [];
        const picks: string[][] = [];
        const groups: string[][] = [];
        const multi: string[][] = [];
        const hints = new Map<string, string | undefined>();
        const api: ConfigMenuApi = {
            ...BASE_CONFIG_MENU_API,
            isCancel: value => value === stop,
            /**
             * 记录菜单展示的说明
             * @param message 说明正文
             * @param title 说明标题
             */
            note(message, title) {
                notes.push(`${title}: ${message}`);
            },
            /**
             * 记录单选值并返回预设答案
             * @param options 单选项
             */
            async select({options}) {
                picks.push(options.map(row => row.value));
                return replies.shift();
            },
            /**
             * 记录分组、候选值和提示
             * @param options 多选项
             */
            async multiselect({options}) {
                groups.push(options.map(row => row.label));
                multi.push(options.map(row => row.value));
                for (const row of options) {
                    hints.set(row.value, row.hint);
                }
                return replies.shift();
            },
            multiline: async () => replies.shift(),
            /**
             * 核对分支名和并发数的输入限制
             * @param message 输入提示
             * @param validate 输入校验函数
             */
            async text({message, validate}) {
                if (message === "Base branch") {
                    expect(validate("bad name")).toBeTruthy();
                    expect(validate("trunk")).toBeUndefined();
                }
                if (message !== "Concurrency") {
                    return replies.shift();
                }
                for (const value of ["", "0", "-2", "3.5", "4px"]) {
                    expect(validate(value)).toBeTruthy();
                }
                expect(validate("7")).toBeUndefined();
                return replies.shift();
            },
            /**
             * 确认前核对变更预览
             */
            async confirm() {
                expect(notes.at(-1)).toStartWith("Changes:");
                return replies.shift();
            },
        };
        return {home, root, env, api, calls, notes, picks, groups, multi, hints, replies, publish, open: (cwd = home) => editConfig(api, env, cwd)};
    }

    test("a confirmed cold batch loads once, excludes self, sorts levels, skips absent levels and saves all three choices", async () => {
        const fx = configMenuFixture(["settings", "review"], ["claude", "agy"], "agy", "orchestrator", "codex", "alpha", "high",
            ["update_check", "max_concurrency"], "false", "Custom", "7", true);
        await fx.open();
        expect(fx.notes[0]).toContain("Local tools: codex: not installed");
        expect(fx.notes[0]).toContain("agy: 1.2.3");
        expect(fx.notes[1]).toContain("Cross-host review: codex → claude: model follow, effort follow");
        expect(fx.notes[2]).toContain("Global settings: Routing declined: Off · default");
        expect(fx.notes[2]).toContain("Branch creation: Ask each time · default");
        expect(fx.notes[2]).toContain("Global rules: 0 rules");
        expect(fx.notes[2]).toContain("Autoplan still runs engineering review.");
        expect(fx.groups[0]).toEqual(["Global", "Routes", "Refresh"]);
        expect(fx.notes[3]).toStartWith("Changes:");
        expect(fx.picks).toEqual([["codex", "agy"], ["", "orchestrator"], ["codex", "claude"], ["", "alpha"],
            ["", "low", "medium", "high"], ["true", "false"], ["1", "2", "4", "8", "Custom"]]);
        expect(readFileSync(fx.calls, "utf8")).toBe("models\n");
        expect(readExternalRoutes(fx.root).slice(1)).toMatchObject([{target: "agy", model: "orchestrator", effort: null},
            {target: "codex", model: "alpha", effort: "high"}]);
        expect(readMaxConcurrency(fx.root)).toBe(7);
        const result = run([process.execPath, CLI, "config", "get", "update_check"], fx.home, {PARAX_STATE_ROOT: fx.root});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toBe("false");
    });

    test("cancellation, rejection and unchanged choices leave the cold database absent", async () => {
        for (const answers of [[stop], [[]], [["review"], stop], [["review"], ["claude"], stop], [["review"], ["claude"], "codex", stop],
            [["review"], ["claude"], "codex", "alpha", stop], [["review"], ["claude"], "codex", ""],
            [["review"], ["claude"], "codex", "alpha", "low", false], [["settings"], ["update_check", "max_concurrency"], "false", stop],
            [["settings"], ["monitor_enabled"], "true", false], [["settings"], ["max_concurrency"], "4"], [["refresh"], stop], [["refresh"], "agy", false]]) {
            const fx = configMenuFixture(...answers);
            await fx.open();
            expect(fx.replies).toHaveLength(0);
            expect(existsSync(fx.root)).toBe(false);
        }
    });

    test("saving settings alone skips catalog loading", async () => {
        const fx = configMenuFixture(["settings"], ["update_check", "max_concurrency", "monitor_enabled"], "false", "Custom", "7", "true", true);
        await fx.open();
        expect(fx.multi[1]).toHaveLength(9);
        expect(fx.multi[1]?.at(-1)).toBe("monitor_enabled");
        expect(getConfigValue("monitor_enabled", fx.env)).toBe("true");
        expect(existsSync(fx.calls)).toBe(false);
        expect(readExternalRoutes(fx.root).map(row => row.model)).toEqual([null, null, null]);
        expect(getConfigValue("update_check", fx.env)).toBe("false");
        expect(readMaxConcurrency(fx.root)).toBe(7);
    });

    test("one confirmation saves routes, rules, a preset and six project fields for the supplied environment", async () => {
        const rule = "# comment\n\n  # literal\nfoo\n";
        const fx = configMenuFixture(["settings", "review", "project"], ["claude"], "agy", "",
            ["routing_declined", "global.careful_patterns", "max_concurrency"], "true", rule, "8",
            ["base_branch", "branch_naming_mode", "branch_naming_pattern", "protected_branches", "no_test_bootstrap", "project.careful_patterns"],
            "topic", "smart", "work/{slug}", ["release/*", "topic", ""], "ship/*", "true", rule, true);
        for (const args of [["init", "-q", "-b", "main"], ["fetch", "-q", ROOT, "HEAD:refs/heads/topic"], ["update-ref", "--no-deref", "HEAD", "topic"]]) {
            const result = Bun.spawnSync(["git", ...args], {cwd: fx.home, env: fx.env});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
        }
        writeProjectSettings("selected", {protected_branches: ["release/*"]}, fx.env);
        const old = process.env.PARAX_PROJECT_SLUG;
        process.env.PARAX_PROJECT_SLUG = "stale";
        try {
            await fx.open();
        } finally {
            if (old === undefined) {
                delete process.env.PARAX_PROJECT_SLUG;
            } else {
                process.env.PARAX_PROJECT_SLUG = old;
            }
        }
        expect(fx.groups[0]).toEqual(["Global", "Routes", "Project", "Refresh"]);
        expect(fx.notes[3]).toStartWith("Current project: Base branch: auto · auto");
        expect(fx.notes[3]).toContain("Naming mode: Ask each time · follow global");
        expect(fx.notes[3]!.split("\n")).toHaveLength(6);
        expect(fx.notes[3]).toContain("main, master, develop, developer, uat, test");
        expect(fx.picks).toContainEqual(["", "topic", "custom branch"]);
        expect(fx.multi.at(-1)).toEqual(["release/*", "topic", ""]);
        expect(fx.notes[4]).toContain("Test bootstrap declined: false → true");
        expect(readExternalRoutes(fx.root)[1]?.target).toBe("agy");
        expect(readUserConfig(fx.env)).toMatchObject({routing_declined: 1, careful_patterns: rule, max_concurrency: 8});
        expect(readProjectSnapshot("selected", fx.env)).toMatchObject({carefulPatterns: rule, noTestBootstrap: true,
            settings: {base_branch: "topic", branch_naming: {mode: "smart", pattern: "work/{slug}"}, protected_branches: ["release/*", "topic", "ship/*"]}});
        expect(readProjectSnapshot("stale", fx.env).settings).toEqual({version: 1});
        fx.replies.push(["project"], ["branch_naming_mode"], "ask", true);
        await fx.open();
        expect(fx.notes.at(-3)).toContain("Global rules: 2 rules");
        expect(fx.notes.at(-2)).toContain("Project rules: 2 rules");
        expect(readProjectSnapshot("selected", fx.env).naming).toEqual({mode: "ask", pattern: "work/{slug}"});
    });

    test("empty worktrees accept a typed base and pattern, clear overrides and discard the entire batch on Esc", async () => {
        const fx = configMenuFixture(["settings", "project"], ["update_check"], "false", ["base_branch", "project.careful_patterns"], "custom branch", "trunk", stop);
        expect(Bun.spawnSync(["git", "init", "-q", fx.home], {env: fx.env}).exitCode).toBe(0);
        await fx.open();
        expect(fx.picks.at(-1)).toEqual(["", "custom branch"]);
        expect(existsSync(fx.root)).toBe(false);
        fx.replies.push(["project"], ["base_branch", "branch_naming_pattern"], "custom branch", "trunk", "feat/{slug}", true);
        await fx.open();
        expect(readProjectSnapshot("selected", fx.env).settings).toEqual({version: 1, base_branch: "trunk",
            branch_naming: {mode: "ask", pattern: "feat/{slug}"}});
        fx.replies.push(["project"], ["base_branch", "branch_naming_mode"], "", "inherit", true);
        await fx.open();
        expect(readProjectSnapshot("selected", fx.env).settings).toEqual({version: 1});
        expect(existsSync(fx.calls)).toBe(false);
    });

    test("the supplied Git environment determines the slug, candidates, remote and main worktree", async () => {
        const fx = configMenuFixture(["project"], ["base_branch"], "topic", true);
        fx.env.PARAX_PROJECT_SLUG = "";
        const stale = join(fx.home, "stale");
        for (const args of [["init", "-q", fx.home], ["init", "-q", stale],
            ["-C", stale, "remote", "add", "origin", "https://example.test/team/stale.git"],
            ["remote", "add", "origin", "https://example.test/team/current.git"], ["fetch", "-q", ROOT, "HEAD:refs/heads/topic"]]) {
            const result = Bun.spawnSync(["git", ...args], {cwd: fx.home, env: fx.env});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
        }
        const old = process.env.GIT_DIR;
        process.env.GIT_DIR = join(stale, ".git");
        try {
            await fx.open();
        } finally {
            if (old === undefined) {
                delete process.env.GIT_DIR;
            } else {
                process.env.GIT_DIR = old;
            }
        }
        expect(fx.picks).toEqual([["", "topic", "custom branch"]]);
        expect(withParaxDbReadOnly(fx.root, db => findProject(db, "team-current")))
            .toMatchObject({git_remote: "example.test/team/current", local_path: fx.home});
        expect(readProjectSnapshot("team-current", fx.env).settings.base_branch).toBe("topic");
    });

    test("an unknown slug hides project editing and still allows global changes", async () => {
        const fx = configMenuFixture(["settings"], ["update_check"], "false", true);
        fx.env.PARAX_PROJECT_SLUG = "";
        const cwd = join(fx.home, "项目");
        expect(Bun.spawnSync(["git", "init", "-q", cwd], {env: fx.env}).exitCode).toBe(0);
        await fx.open(cwd);
        expect(fx.groups[0]).toEqual(["Global", "Routes", "Refresh"]);
        expect(fx.notes[3]).toBe("Project unavailable: config: cannot identify the current project");
        expect(getConfigValue("update_check", fx.env)).toBe("false");
        expect(withParaxDbReadOnly(fx.root, db => findProject(db, "unknown"))).toBeNull();
    });

    test.each(["smart", "__reset__", "override"])("a pattern uses the effective naming mode in the same batch: %s", async action => {
        const fx = configMenuFixture(["settings", "project"], ["branch_naming_default"], action === "override" ? "smart" : action,
            ["branch_naming_pattern"], "work/{slug}", true);
        expect(Bun.spawnSync(["git", "init", "-q", fx.home], {env: fx.env}).exitCode).toBe(0);
        if (action === "__reset__") {
            expect(run([process.execPath, CLI, "config", "set", "branch_naming_default", "smart"], fx.home,
                {PARAX_STATE_ROOT: fx.root}).exitCode).toBe(0);
        }
        if (action === "override") {
            writeProjectSettings("selected", {branch_naming: {mode: "ask"}}, fx.env);
        }
        await fx.open();
        expect(getConfigValue("branch_naming_default", fx.env)).toBe(action === "__reset__" ? "ask" : "smart");
        expect(readProjectSnapshot("selected", fx.env).settings.branch_naming)
            .toEqual({mode: action === "smart" ? "smart" : "ask", pattern: "work/{slug}"});
    });

    test("project names and patterns that look like enum values stay literal in the overview and hints", async () => {
        const fx = configMenuFixture(["project"], []);
        expect(Bun.spawnSync(["git", "init", "-q", fx.home], {env: fx.env}).exitCode).toBe(0);
        writeProjectSettings("selected", {base_branch: "ask", branch_naming: {mode: "smart", pattern: "true"},
            protected_branches: ["enabled"]}, fx.env);
        await fx.open();
        expect(fx.notes[3]).toContain("Base branch: ask · override");
        expect(fx.notes[3]).toContain("Naming mode: Smart suggestions · override");
        expect(fx.notes[3]).toContain("Naming pattern: true · override");
        expect(fx.hints.get("base_branch")).toBe("ask · override");
        expect(fx.hints.get("branch_naming_pattern")).toBe("true · override");
        expect(fx.hints.get("protected_branches")).toStartWith('["enabled"] · built-in');
    });

    test("bare repositories hide the project group", async () => {
        const fx = configMenuFixture([]);
        expect(Bun.spawnSync(["git", "init", "--bare", "-q", fx.home], {env: fx.env}).exitCode).toBe(0);
        await fx.open();
        expect(fx.groups[0]).toEqual(["Global", "Routes", "Refresh"]);
        expect(fx.notes).toHaveLength(3);
        expect(existsSync(fx.root)).toBe(false);
    });

    test("a cold AGY confirmation never applies stale peer catalogs after another writer saves", async () => {
        const fx = configMenuFixture(["refresh"], "agy", true);
        /**
         * 逐行保留未刷新工具的审计信息与手选引用
         */
        const peers = () => withParaxDbReadOnly(fx.root, db => ({
            hosts: db.query("SELECT * FROM parax_agents WHERE code <> 'agy' ORDER BY code").all(),
            models: db.query(`SELECT m.* FROM parax_agent_models m JOIN parax_agents a ON a.id = m.agent_id
                WHERE a.code <> 'agy' ORDER BY m.id`).all(),
            efforts: db.query(`SELECT e.* FROM parax_agent_model_efforts e JOIN parax_agent_models m ON m.id = e.agent_model_id
                JOIN parax_agents a ON a.id = m.agent_id WHERE a.code <> 'agy' ORDER BY e.id`).all(),
        }), "snapshot");
        let peer: ReturnType<typeof peers> = null;
        const confirm = fx.api.confirm;
        /**
         * 在确认前保存另一份模型目录
         * @param options 确认提示
         */
        fx.api.confirm = async options => {
            expect(existsSync(fx.root)).toBe(false);
            fx.publish("new");
            const catalogs = await prepareAgentCatalog("codex", [], fx.env);
            applyConfigChanges([], fx.env, {refresh: "codex", catalogs, reviews: [{host: "claude", target: "codex", model: "new", effort: "high"}]});
            peer = peers();
            return confirm(options);
        };
        await fx.open();
        expect(peers()).toEqual(peer);
        expect(readExternalRoutes(fx.root)[1]).toMatchObject({target: "codex", model: "new", effort: "high"});
        expect(fx.notes.at(-1)).not.toContain("codex:");
        expect(readFileSync(fx.calls, "utf8")).toBe("models\n");
    });

    test("routes offer only hosts and skip effort input for models without known levels", async () => {
        const fx = configMenuFixture(["review"], ["codex"], "claude", "proxy", true);
        Object.assign(fx.env, {ANTHROPIC_API_KEY: "fake"});
        using request = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({data: [{id: "proxy"}]}));
        await fx.open();
        expect(request).toHaveBeenCalledTimes(1);
        expect(fx.multi[1]).toEqual(["codex", "claude", "agy"]);
        expect(fx.picks).toEqual([["claude", "agy"], ["", "proxy"]]);
        expect(readExternalRoutes(fx.root)[0]).toMatchObject({target: "claude", model: "proxy", effort: null});
    });

    test("a refresh and route batch can follow an empty peer without seeding it", async () => {
        const fx = configMenuFixture(["refresh", "review"], "codex", ["claude"], "agy", "", true);
        await fx.open();
        expect(fx.picks.at(-1)).toEqual([""]);
        expect(existsSync(fx.calls)).toBe(false);
        expect(withParaxDbReadOnly(fx.root, readAgentCatalog)!.find(row => row.agent === "agy")?.initialized).toBe(false);
        expect(readExternalRoutes(fx.root)[1]).toMatchObject({target: "agy", model: null, effort: null});
    });

    test("an unchanged refresh with settings preserves a concurrent update to the same catalog", async () => {
        const fx = configMenuFixture(["refresh", "settings"], "codex", ["update_check"], "false", true);
        applyConfigChanges([], fx.env, {refresh: "codex", catalogs: await prepareAgentCatalog("codex", [], fx.env)});
        const confirm = fx.api.confirm;
        /**
         * 在预览与确认之间让另一位写者替换同一份目录
         * @param options 本次设置的确认提示
         */
        fx.api.confirm = async options => {
            expect(fx.notes).toContain("Refresh: No catalog changes");
            expect(fx.notes.at(-1)).toBe("Changes: Automatic update checks: On → Off");
            fx.publish("beta");
            const catalogs = await prepareAgentCatalog("codex", [], fx.env);
            applyConfigChanges([], fx.env, {refresh: "codex", catalogs, reviews: [{host: "claude", target: "codex", model: "beta", effort: "high"}]});
            return confirm(options);
        };
        await fx.open();
        expect(getConfigValue("update_check", fx.env)).toBe("false");
        const codex = withParaxDbReadOnly(fx.root, readAgentCatalog)!.find(row => row.agent === "codex")!;
        expect(codex.models.map(row => row.code)).toEqual(["beta"]);
        expect(readExternalRoutes(fx.root)[1]).toMatchObject({target: "codex", model: "beta", effort: "high"});
        expect(fx.notes.join("\n")).not.toContain("Refresh saved:");
    });

    test("refresh all saves only the displayed catalog and preserves a concurrent model and route", async () => {
        const fx = configMenuFixture(["refresh"], "all", true);
        applyConfigChanges([], fx.env, {refresh: "all", catalogs: await prepareAgentCatalog(undefined, [], fx.env)});
        Object.assign(fx.env, {ANTHROPIC_API_KEY: "fake"});
        using request = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({data: [{id: "gateway"}]}));
        const confirm = fx.api.confirm;
        /**
         * 在确认 Claude 清单前保存新的 Codex 模型和路由
         * @param options 刷新确认提示
         */
        fx.api.confirm = async options => {
            expect(fx.notes.at(-1)).toMatch(/^Changes: claude: models \+1[^\n]*$/);
            fx.publish("beta");
            const catalogs = await prepareAgentCatalog("codex", [], fx.env);
            applyConfigChanges([], fx.env, {refresh: "codex", catalogs, reviews: [{host: "claude", target: "codex", model: "beta", effort: "high"}]});
            return confirm(options);
        };
        await fx.open();
        expect(request).toHaveBeenCalledTimes(1);
        const catalogs = withParaxDbReadOnly(fx.root, readAgentCatalog)!;
        expect(catalogs.find(row => row.agent === "claude")!.models.map(row => row.code)).toEqual(["gateway"]);
        expect(catalogs.find(row => row.agent === "codex")!.models.map(row => row.code)).toEqual(["beta"]);
        expect(readExternalRoutes(fx.root)[1]).toMatchObject({target: "codex", model: "beta", effort: "high"});
        expect(fx.notes.at(-1)).toBe(fx.notes.at(-2)!.replace("Changes:", "Refresh saved:"));
    });

    test("an unchanged refresh with a route change skips initialization of other tools", async () => {
        const fx = configMenuFixture(["refresh", "review"], "codex", ["claude"], "agy", "", true);
        applyConfigChanges([], fx.env, {refresh: "codex", catalogs: await prepareAgentCatalog("codex", [], fx.env)});
        await fx.open();
        expect(fx.notes).toContain("Refresh: No catalog changes");
        expect(fx.notes.join("\n")).not.toContain("Refresh saved:");
        expect(existsSync(fx.calls)).toBe(false);
        expect(withParaxDbReadOnly(fx.root, readAgentCatalog)!.find(row => row.agent === "agy")?.initialized).toBe(false);
        expect(readExternalRoutes(fx.root)[1]).toMatchObject({target: "agy", model: null, effort: null});
    });

    test("one refresh supplies a new choice to the same review and settings batch", async () => {
        const fx = configMenuFixture(["review"], ["claude"], "codex", "alpha", "low", true);
        await fx.open();
        Object.assign(fx.env, {ANTHROPIC_API_KEY: "fake"});
        using request = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({data: [{id: "gateway"}]}))
            .mockResolvedValueOnce(Response.json({data: [{id: "gateway"}]}));
        const before = readExternalRoutes(fx.root);
        fx.publish("beta");
        for (const confirm of [false, true]) {
            fx.replies.push(["refresh", "review", "settings"], "all", ["claude"], "codex", "beta", "high",
                ["update_check", "max_concurrency"], "false", "Custom", "7", confirm);
            await fx.open();
            expect(request).toHaveBeenCalledTimes(confirm ? 2 : 1);
            expect(fx.picks.at(-4)).toEqual(["", "beta"]);
            expect(readFileSync(fx.calls, "utf8")).toBe("models\n".repeat(confirm ? 3 : 2));
            expect(getConfigValue("update_check", fx.env)).toBe(confirm ? "false" : "true");
            expect(readMaxConcurrency(fx.root)).toBe(confirm ? 7 : 4);
            if (!confirm) {
                expect(readExternalRoutes(fx.root)).toEqual(before);
                expect(fx.notes.at(-1)).toStartWith("Changes:");
                continue;
            }
            expect(readExternalRoutes(fx.root)[1]).toMatchObject({model: "beta", effort: "high"});
            expect(fx.notes.at(-2)).toContain("claude → codex: model manual beta, effort manual high");
            expect(fx.notes.at(-1)).not.toContain("agy:");
            expect(fx.notes.at(-1)).toContain("claude → codex: model manual beta, effort manual high (was alpha (manual)/low (manual))");
            expect(fx.notes.at(-1)).not.toContain("claude: alpha (manual)/low (manual) → follow/follow");
        }
    });

    test("preview reports migrations, rejects without changes and applies only after confirmation", async () => {
        const fx = configMenuFixture(["review"], ["claude"], "codex", "alpha", "low", true);
        await fx.open();
        fx.replies.push(["refresh"], "codex");
        await fx.open();
        expect(fx.notes.at(-1)).toBe("Refresh: No catalog changes");
        fx.publish("beta");
        for (const confirm of [false, true]) {
            fx.replies.push(["refresh"], "codex", confirm);
            await fx.open();
            const preview = fx.notes.at(confirm ? -2 : -1)!;
            const migration = "claude: alpha (manual)/low (manual) → follow/follow";
            expect(preview).toStartWith("Changes: codex: models +1/-1, efforts +3/-3");
            expect(preview).toContain(migration);
            if (confirm) {
                expect(fx.notes.at(-1)).toStartWith("Refresh saved: codex: models +1/-1, efforts +3/-3");
                expect(fx.notes.at(-1)).toContain(migration);
            }
            expect(readExternalRoutes(fx.root)[1]).toMatchObject(confirm ? {model: null, effort: null}
                : {model: "alpha", effort: "low"});
        }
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
            {key: "api_recovery_enabled", value: "true"},
            {key: "external_reviews", value: "enabled"},
            {key: "skip_eng_review", value: "false"},
            {key: "monitor_enabled", value: "false"},
        ]);

        expect(run([process.execPath, CLI, "config", "set", "update_check", "false"], home).exitCode).toBe(0);
        const get = run([process.execPath, CLI, "config", "get", "update_check"], home);
        expect(get.exitCode, get.stderr).toBe(0);
        expect(get.stdout).toBe("false");
        const list = run([process.execPath, CLI, "config", "list"], home);
        expect(list.exitCode, list.stderr).toBe(0);
        expect(JSON.parse(list.stdout))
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
        for (const [command, expected] of [["get", "true"], ["is-set", "false"]] as const) {
            const result = run([process.execPath, CLI, "config", command, "update_check"], home);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toBe(expected);
        }
    });

    test("a non-interactive bare config command explains the explicit alternatives", () => {
        const home = join(sandbox, "bare-config-home");
        mkdirSync(home, {recursive: true});
        const result = run([process.execPath, CLI, "config"], home);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("config get|set|reset|list|defaults|is-set|careful-patterns|show|review|refresh|concurrency");
    });
});
