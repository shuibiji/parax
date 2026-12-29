/**
 * @fileoverview 验证付费评测的并发上限、模型继承和失败停止策略
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_JSON = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {scripts: Record<string, string>};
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

    test("the Codex test script omits both Bun concurrency flags", () => {
        const command = script("test:codex");
        expect(command).not.toMatch(/(?:^|\s)--concurrent(?:\s|$)/);
        expect(command).not.toMatch(/(?:^|\s)--max-concurrency(?:\s|=)/);
    });

    test("standard paid scripts leave model selection to the runtime", () => {
        for (const name of PAID_SCRIPTS) {
            expect(script(name), `${name} must not require one maintainer's model access`)
                .not.toContain("PARAX_EVALS_MODEL");
        }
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

    test("the default SDK limit queues work and releases every slot", () => {
        const env = {...process.env};
        delete env.PARAX_SDK_MAX_CONCURRENCY;
        const child = Bun.spawnSync([process.execPath, "-e", `
            import {runAgentSdkTest} from "./test/helpers/agent-sdk-runner.ts";
            let active = 0;
            let peak = 0;
            let finished = 0;
            const tasks = Array.from({length: 4}, () => runAgentSdkTest({
                runtimeRoot: process.cwd(), workingDirectory: process.cwd(), systemPrompt: "", userPrompt: "local",
                async *queryProvider() {
                    peak = Math.max(peak, ++active);
                    await Bun.sleep(10);
                    active--;
                    finished++;
                    yield {type: "result", subtype: "success"};
                },
            }));
            await Promise.all(tasks);
            console.log(JSON.stringify({peak, finished}));
        `], {cwd: ROOT, env});
        expect(child.exitCode, child.stderr.toString()).toBe(0);
        const {peak, finished} = JSON.parse(child.stdout.toString());
        expect(peak).toBeGreaterThan(0);
        expect(peak).toBeLessThanOrEqual(bunConcurrency(script("test:gate")));
        expect(finished).toBe(4);
    });
});
