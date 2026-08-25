/**
 * @fileoverview Interactive setup chooses hosts only; public config stays adjustable without
 * exposing internal state or silently installing a default host in non-interactive sessions.
 *
 * Tier: gate. Cost: free. Method: injected prompt answers + no-write production CLI
 * rejection paths in an isolated HOME. Installed artifacts are covered from a packed package in
 * upgrade-install-repair.test.ts, so this fixture never runs a generator against the checkout.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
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
type TextOptions = {message: string; initialValue?: string; placeholder?: string};
type FakePromptApi = {
    select(options: SelectOptions): Promise<unknown>;
    text(options: TextOptions): Promise<unknown>;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
};

let sandbox = UNINITIALIZED_DIR;
let inheritedHostHome = UNINITIALIZED_DIR;
let nonInteractiveResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};
let inheritedHostResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};
let removedSkillsFlagResult: Result = {exitCode: -1, stdout: "", stderr: "not run"};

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

    nonInteractiveResult = run([process.execPath, SETUP, "--quiet"], nonInteractiveHome);
    inheritedHostResult = run(
        [process.execPath, SETUP, "--quiet"],
        inheritedHostHome,
        {PARAX_HOST: "claude"},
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

describe("host-only setup prompt", () => {
    test.each([
        ["both", ["claude", "codex"]],
        ["claude", ["claude"]],
        ["codex", ["codex"]],
    ] as const)("maps %s to exactly the selected host installation", async (answer, expected) => {
        const {promptForHosts} = await import("../lib/interactive-prompts.ts");
        const seen: SelectOptions[] = [];
        const api: FakePromptApi = {
            async select(input) {
                seen.push(input);
                return answer;
            },
            async text() {
                throw new Error("host prompt must not ask for text");
            },
            isCancel: () => false,
            cancel: () => undefined,
        };

        const prompt = promptForHosts as unknown as (
            initialValue: "both" | "claude" | "codex",
            promptApi: FakePromptApi,
            availability: {claude: boolean; codex: boolean},
        ) => Promise<string[] | null>;
        expect(await prompt("both", api, {claude: true, codex: false})).toEqual([...expected]);
        expect(seen[0]?.options.map((option) => option.value)).toEqual(["both", "claude", "codex"]);
        expect(seen[0]?.message).toContain("install parax");
        expect(seen[0]?.options.find((option) => option.value === "claude")?.hint)
            .toContain("detected on PATH");
        expect(seen[0]?.options.find((option) => option.value === "codex")?.hint)
            .toContain("not detected on PATH");
    });

    test("cancellation returns without selecting or installing a host", async () => {
        const {promptForHosts} = await import("../lib/interactive-prompts.ts");
        const cancelled = Symbol("cancelled");
        let message = "";
        const api: FakePromptApi = {
            async select() {
                return cancelled;
            },
            async text() {
                throw new Error("host prompt must not ask for text");
            },
            isCancel: (value) => value === cancelled,
            cancel(value) {
                message = value;
            },
        };

        expect(await promptForHosts("claude", api)).toBeNull();
        expect(message).toBe("Setup cancelled");
    });
});

describe("production setup host behavior", () => {
    test("non-interactive setup without a host fails instead of silently choosing Claude", () => {
        expect(nonInteractiveResult.exitCode).not.toBe(0);
        expect(nonInteractiveResult.stderr).toContain("--host");
    });

    test("an inherited PARAX_HOST does not count as an explicit setup choice", () => {
        expect(inheritedHostResult.exitCode).not.toBe(0);
        expect(inheritedHostResult.stderr).toContain("--host");
        expect(existsSync(join(inheritedHostHome, ".parax", "runtime"))).toBe(false);
    });

    test("the discarded per-skill flag is rejected before creating a runtime", () => {
        expect(removedSkillsFlagResult.exitCode).not.toBe(0);
        expect(removedSkillsFlagResult.stderr).toContain("unknown argument '--skills'");
    });
});

describe("first-run question tuning disclosure", () => {
    test("the prompt names what the feature does and starts on the off option", async () => {
        const {promptForQuestionTuning} = await import("../lib/interactive-prompts.ts");
        const seen: SelectOptions[] = [];
        const api: FakePromptApi = {
            async select(input) {
                seen.push(input);
                return "no";
            },
            async text() {
                throw new Error("this prompt must not ask for text");
            },
            isCancel: () => false,
            cancel: () => undefined,
        };

        await promptForQuestionTuning(api);
        const asked = seen[0]!;
        expect(asked.message.toLowerCase()).toContain("question");
        expect(asked.initialValue, "默认选项必须是关").toBe("no");
        expect(asked.options.map((option) => option.value)).toEqual(["no", "yes"]);
        // 只给一句"要不要开"用户没法判断,提示里得说清开了会发生什么。
        expect(asked.options.map((option) => option.hint ?? "").join(" "))
            .toContain("/plan-tune");
    });

    test("declining leaves it off while cancellation leaves the choice unanswered", async () => {
        const {promptForQuestionTuning} = await import("../lib/interactive-prompts.ts");
        const cancelled = Symbol("cancelled");
        const decline: FakePromptApi = {
            async select() {
                return "no";
            },
            async text() {
                throw new Error("unused");
            },
            isCancel: () => false,
            cancel: () => undefined,
        };
        const escape: FakePromptApi = {
            async select() {
                return cancelled;
            },
            async text() {
                throw new Error("unused");
            },
            isCancel: (value) => value === cancelled,
            cancel: () => undefined,
        };

        expect(await promptForQuestionTuning(decline)).toBe(false);
        expect(await promptForQuestionTuning(escape)).toBeNull();
    });

    test("choosing to enable is the only path that returns true", async () => {
        const {promptForQuestionTuning} = await import("../lib/interactive-prompts.ts");
        const accept: FakePromptApi = {
            async select() {
                return "yes";
            },
            async text() {
                throw new Error("unused");
            },
            isCancel: () => false,
            cancel: () => undefined,
        };
        expect(await promptForQuestionTuning(accept)).toBe(true);
    });

    test("the offer is withheld unless the session is interactive and undecided", async () => {
        const {shouldOfferQuestionTuning} = await import("../setup.ts");
        const offerable = {
            quiet: false, interactive: true, alreadyPrompted: false, explicitlyConfigured: false,
        };
        expect(shouldOfferQuestionTuning(offerable)).toBe(true);
        // 每个条件单独翻转都必须关掉提问:安静安装不打断、非终端问不了、
        // 问过一次不再问、用户自己设过就是已经决定了。
        expect(shouldOfferQuestionTuning({...offerable, quiet: true})).toBe(false);
        expect(shouldOfferQuestionTuning({...offerable, interactive: false})).toBe(false);
        expect(shouldOfferQuestionTuning({...offerable, alreadyPrompted: true})).toBe(false);
        expect(shouldOfferQuestionTuning({...offerable, explicitlyConfigured: true})).toBe(false);
    });

    test("a quiet install leaves the setting off, unset, and still unasked", () => {
        const home = join(sandbox, "quiet-tuning-home");
        mkdirSync(home, {recursive: true});
        const result = run([process.execPath, SETUP, "--host", "claude", "--quiet"], home);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(run([process.execPath, CLI, "config", "get", "question_tuning"], home).stdout)
            .toBe("false");
        expect(run([process.execPath, CLI, "config", "is-set", "question_tuning"], home).stdout)
            .toBe("false");
        // 没问过就不留标记,否则用户第一次交互安装时永远等不到这个提问。
        expect(existsSync(join(home, ".parax", ".question-tuning-prompted"))).toBe(false);
    });

    test("a value the user already chose survives a reinstall", () => {
        const home = join(sandbox, "preserve-tuning-home");
        mkdirSync(home, {recursive: true});
        expect(run([process.execPath, CLI, "config", "set", "question_tuning", "true"], home).exitCode)
            .toBe(0);

        const result = run([process.execPath, SETUP, "--host", "claude", "--quiet"], home);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);

        expect(run([process.execPath, CLI, "config", "get", "question_tuning"], home).stdout)
            .toBe("true");
        expect(run([process.execPath, CLI, "config", "is-set", "question_tuning"], home).stdout)
            .toBe("true");
    });
});

describe("public config prompt", () => {
    test("offers user settings but omits routing_declined internal state", async () => {
        const {resolveInteractiveConfigSpecs} = await import("../bin/parax-config.ts");
        const specs = resolveInteractiveConfigSpecs({});
        expect(specs.map((spec) => spec.key)).toEqual([
            "explain_level",
            "update_check",
            "auto_upgrade",
            "codex_reviews",
            "question_tuning",
            "cross_project_learnings",
            "workspace_root",
        ]);
        expect(specs.find((spec) => spec.key === "update_check")?.current).toBe("true");
        expect(specs.find((spec) => spec.key === "workspace_root")?.values).toBe("freeform");
    });

    test("returns one validated closed-value change", async () => {
        const {promptForConfigChange} = await import("../lib/interactive-prompts.ts");
        const answers = ["update_check", "false"];
        const api: FakePromptApi = {
            async select() {
                return answers.shift();
            },
            async text() {
                throw new Error("closed setting must not ask for text");
            },
            isCancel: () => false,
            cancel: () => undefined,
        };

        const change = await promptForConfigChange([
            {key: "update_check", label: "Update checks", current: "true", defaultValue: "true", values: ["true", "false"]},
        ], api);
        expect(change).toEqual({key: "update_check", value: "false"});
    });

    test("accepts a freeform workspace path and treats cancellation as no change", async () => {
        const {promptForConfigChange} = await import("../lib/interactive-prompts.ts");
        const pathApi: FakePromptApi = {
            async select() {
                return "workspace_root";
            },
            async text() {
                return "/srv/parax-workspaces";
            },
            isCancel: () => false,
            cancel: () => undefined,
        };
        const specs = [
            {key: "workspace_root", label: "Workspace root", current: "/old", defaultValue: "/old", values: "freeform" as const},
        ];
        expect(await promptForConfigChange(specs, pathApi)).toEqual({
            key: "workspace_root",
            value: "/srv/parax-workspaces",
        });

        const cancelled = Symbol("cancelled");
        let message = "";
        const cancelApi: FakePromptApi = {
            async select() {
                return cancelled;
            },
            async text() {
                return cancelled;
            },
            isCancel: (value) => value === cancelled,
            cancel(value) {
                message = value;
            },
        };
        expect(await promptForConfigChange(specs, cancelApi)).toBeNull();
        expect(message).toBe("Configuration cancelled");
    });
});

describe("public parax config command", () => {
    test("exposes defaults and normal get/set/list commands through the package CLI", () => {
        const home = join(sandbox, "config-home");
        mkdirSync(home, {recursive: true});

        const defaults = run([process.execPath, CLI, "config", "defaults"], home);
        expect(defaults.exitCode, defaults.stderr).toBe(0);
        const rows = JSON.parse(defaults.stdout) as Array<Record<string, string>>;
        expect(rows).toContainEqual({key: "update_check", value: "true"});

        expect(run([process.execPath, CLI, "config", "set", "update_check", "false"], home).exitCode).toBe(0);
        expect(run([process.execPath, CLI, "config", "get", "update_check"], home).stdout).toBe("false");
        expect(JSON.parse(run([process.execPath, CLI, "config", "list"], home).stdout))
            .toContainEqual({key: "update_check", value: "false", source: "set"});
    });

    test("a non-interactive bare config command explains the explicit alternatives", () => {
        const home = join(sandbox, "bare-config-home");
        mkdirSync(home, {recursive: true});
        const result = run([process.execPath, CLI, "config"], home);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("config list|get|set|defaults");
    });
});
