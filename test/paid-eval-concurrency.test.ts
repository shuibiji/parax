/**
 * @fileoverview 验证付费评测的并发上限、模型继承和失败停止策略
 */
// 层级：gate · 成本：免费 · 方法：检查包脚本和运行器配置
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_JSON = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {scripts: Record<string, string>};
const RUNNER = join(ROOT, "test/helpers/agent-sdk-runner.ts");
const E2E_FIXTURE = join(ROOT, "test/helpers/e2e-fixture.ts");
const CLAUDE_SCRIPTS = ["test:e2e", "test:gate", "test:periodic"] as const;
const PAID_SCRIPTS = [...CLAUDE_SCRIPTS, "test:codex"] as const;

/**
 * 读取指定付费测试脚本
 * @param name 脚本名称
 * @returns 脚本命令
 */
function script(name: typeof PAID_SCRIPTS[number]): string {
    const command = PACKAGE_JSON.scripts[name];
    expect(command, `package.json is missing ${name}`).toBeDefined();
    return command!;
}

/**
 * 解析 Bun 测试命令的并发上限
 * @param command 测试命令
 * @returns 并发上限
 */
function bunConcurrency(command: string): number {
    const match = /--max-concurrency\s+\$\{PARAX_EVALS_CONCURRENCY:-(\d+)\}/
        .exec(command);
    expect(match, "paid Claude tests need an explicit, overridable concurrency limit")
        .not.toBeNull();
    return Number(match![1]);
}

/**
 * 在子进程中探测评测模型配置
 * @param model 显式模型值
 * @returns 子进程结果
 */
function modelProbe(model?: string): {exitCode: number; stdout: string; stderr: string} {
    const env = {...process.env};
    if (model === undefined) {
        delete env["PARAX_EVALS_MODEL"];
    } else {
        env["PARAX_EVALS_MODEL"] = model;
    }
    const child = Bun.spawnSync([
        process.execPath,
        "-e",
        `import {evalsModel} from ${JSON.stringify(E2E_FIXTURE)}; ` +
        'const value = evalsModel(); process.stdout.write(value === undefined ? "<unset>" : value);',
    ], {cwd: ROOT, env, stdout: "pipe", stderr: "pipe"});
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

describe("paid eval execution limits", () => {
    test("Claude suites use one bounded concurrency setting", () => {
        const limits = CLAUDE_SCRIPTS.map((name) => {
            const command = script(name);
            expect(command).toMatch(/(?:^|\s)--concurrent(?:\s|$)/);
            return bunConcurrency(command);
        });

        expect(new Set(limits).size).toBe(1);
        expect(limits[0]).toBeGreaterThan(0);
        expect(limits[0]).toBeLessThanOrEqual(3);
    });

    test("Codex runs sequentially", () => {
        const command = script("test:codex");
        expect(command).not.toMatch(/(?:^|\s)--concurrent(?:\s|$)/);
        expect(command).not.toMatch(/(?:^|\s)--max-concurrency(?:\s|=)/);
    });

    test("standard paid scripts leave model selection to the runtime", () => {
        for (const name of PAID_SCRIPTS) {
            expect(script(name), `${name} must not require one maintainer's model access`)
                .not.toContain("PARAX_EVALS_MODEL");
        }

        const inherited = modelProbe();
        expect(inherited.exitCode, inherited.stderr).toBe(0);
        expect(inherited.stdout).toBe("<unset>");

        const explicit = modelProbe("fixture-model-not-installed");
        expect(explicit.exitCode, explicit.stderr).toBe(0);
        expect(explicit.stdout).toBe("fixture-model-not-installed");
    });

    test("paid scripts do not retry every failure", () => {
        for (const name of PAID_SCRIPTS) {
            expect(script(name), `${name} must not retry deterministic failures`)
                .not.toMatch(/(?:^|\s)--retry(?:\s|=)/);
        }
    });

    test("paid scripts stop after the first failure", () => {
        for (const name of PAID_SCRIPTS) {
            expect(script(name), `${name} must stop after the first failed test`)
                .toMatch(/(?:^|\s)--bail(?:\s|$)/);
        }
    });

    test("the Agent SDK limit does not exceed the Bun limit", () => {
        const source = readFileSync(RUNNER, "utf8");
        const match = /const DEFAULT_SDK_CONCURRENCY\s*=\s*Number\(\s*process\.env\["PARAX_SDK_MAX_CONCURRENCY"\]\s*\?\?\s*(\d+)\s*\)/
            .exec(source);
        expect(match, "Agent SDK concurrency limit is missing").not.toBeNull();

        const sdkLimit = Number(match![1]);
        expect(source).toMatch(
            /apiSemaphore\s*\?\?=\s*new Semaphore\(DEFAULT_SDK_CONCURRENCY\)/,
        );
        expect(sdkLimit).toBeGreaterThan(0);
        expect(sdkLimit).toBeLessThanOrEqual(
            bunConcurrency(script("test:gate")),
        );
    });
});
