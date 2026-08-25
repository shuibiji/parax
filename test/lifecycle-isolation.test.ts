/**
 * @fileoverview 生命周期测试必须拒绝真实 HOME、仓库和全局工具目录
 *
 * Tier: gate. Cost: free. Method: temporary paths plus deliberate escape attempts.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";

import {
    assertLifecycleIsolation,
    assertLifecyclePath,
    lifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";

const roots: string[] = [];

/**
 * 创建并登记临时根目录
 */
function sandbox(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-lifecycle-isolation-"));
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("lifecycle environment isolation", () => {
    test("creates every writable environment path below one temporary root", () => {
        const root = sandbox();
        const env = lifecycleEnvironment(root);

        expect(() => assertLifecycleIsolation(root, env)).not.toThrow();
        for (const key of [
            "HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "PARAX_STATE_ROOT",
            "npm_config_prefix", "npm_config_cache", "npm_config_userconfig",
            "PLAYWRIGHT_BROWSERS_PATH", "GIT_CONFIG_GLOBAL", "TMPDIR",
        ]) {
            expect(env[key]).toStartWith(`${root}/`);
        }
    });

    test("rejects the real home and checkout as writable paths", () => {
        const root = sandbox();

        expect(() => assertLifecyclePath(root, homedir(), "real home"))
            .toThrow(/must stay inside the lifecycle sandbox/);
        expect(() => assertLifecyclePath(root, process.cwd(), "checkout"))
            .toThrow(/must stay inside the lifecycle sandbox/);
    });

    test("rejects a missing or escaped environment path before a subprocess starts", () => {
        const root = sandbox();
        const env = lifecycleEnvironment(root);

        expect(() => assertLifecycleIsolation(root, {...env, npm_config_prefix: homedir()}))
            .toThrow(/npm_config_prefix/);
        const {CODEX_HOME: _removed, ...missingCodexHome} = env;
        expect(() => assertLifecycleIsolation(root, missingCodexHome))
            .toThrow(/missing CODEX_HOME/);
    });

    test("rejects a sandbox that is not a unique child of the system temp directory", () => {
        const root = sandbox();
        const env = lifecycleEnvironment(root);

        expect(() => assertLifecycleIsolation(tmpdir(), env))
            .toThrow(/unique directory below the system temp root/);
    });
});
