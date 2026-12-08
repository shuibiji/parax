/**
 * @fileoverview 验证全局优先的路由探测和首次拒绝流程
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {routingBlockForHost, type RoutingHost} from "../lib/routing-rules.ts";
import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = `${join(ROOT, "bin")}/`;
let sandbox = UNINITIALIZED_DIR;
let home = UNINITIALIZED_DIR;

/**
 * 提取指定宿主前言中的路由探测脚本
 * @param host 目标宿主
 * @returns 可独立执行的 Bash 片段
 */
function routingProbe(host: "claude" | "codex"): string {
    const rendered = genPreambleBash(BIN, host);
    const command = rendered.match(/^bun ".*parax-preamble-start\.ts" --host (?:claude|codex)$/m);
    expect(command).not.toBeNull();
    return command![0];
}

/**
 * 在隔离项目中执行路由探测脚本
 * @param host 目标宿主
 * @returns 路由状态输出
 */
function runProbe(host: "claude" | "codex") {
    const child = Bun.spawnSync([
        "bash",
        "-c",
        routingProbe(host),
    ], {
        cwd: sandbox,
        env: {
            ...process.env,
            PARAX_SESSION_KIND: "interactive",
            PARAX_RELEASE_BASE_URL: "http://127.0.0.1:1",
            HOME: home,
            CLAUDE_CONFIG_DIR: join(home, ".claude"),
            CODEX_HOME: join(home, ".codex"),
            PARAX_STATE_ROOT: join(home, ".parax"),
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(child.exitCode, child.stderr.toString()).toBe(0);
    const stdout = child.stdout.toString();
    return {routing: stdout.match(/^HAS_ROUTING: (.*)$/m)?.[1], declined: stdout.match(/^ROUTING_DECLINED: ?(.*)$/m)?.[1], stdout, stderr: child.stderr.toString()};
}

/**
 * 写入路由标题
 * @param file 目标文件
 * @param host 目标宿主
 */
function writeRouting(file: string, host: RoutingHost): void {
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, `${routingBlockForHost(host)}\n`, "utf8");
}

/**
 * 写入路由拒绝配置
 * @param value 是否拒绝路由提议
 */
function setRoutingDeclined(value: "true" | "false"): void {
    const result = Bun.spawnSync([
        process.execPath,
        join(ROOT, "bin", "parax-config.ts"),
        "set",
        "routing_declined",
        value,
    ], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: join(home, ".parax"),
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-routing-probe-"));
    home = join(sandbox, "home with spaces");
    mkdirSync(join(home, ".parax"), {recursive: true});
    writeFileSync(join(home, ".parax", "config.json"), JSON.stringify({update_check: "false"}));
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("routing probe", () => {
    test.each([
        ["claude", join(".claude", "CLAUDE.md")],
        ["codex", join(".codex", "AGENTS.md")],
    ] as const)("detects %s routing in the global instruction file", (host, relative) => {
        writeRouting(join(home, relative), host);
        expect(runProbe(host)).toMatchObject({routing: "yes", declined: "false"});
    });

    test.each([
        ["claude", "CLAUDE.md"],
        ["codex", "AGENTS.md"],
    ] as const)("detects %s routing in the project instruction file", (host, file) => {
        writeRouting(join(sandbox, file), host);
        expect(runProbe(host)).toMatchObject({routing: "yes", declined: "false"});
    });

    test.each(["claude", "codex"] as const)(
        "reports no %s routing when both instruction files are absent",
        (host) => {
            const result = runProbe(host);
            expect(result).toMatchObject({routing: "no", declined: "false"});
            expect(JSON.parse(result.stdout.match(/^ROUTING_STATUS: (.+)$/m)![1]!).global.path).toBe(join(home, host === "codex" ? ".codex/AGENTS.md" : ".claude/CLAUDE.md"));
        },
    );

    test.each(["claude", "codex"] as const)(
        "preserves and resets the routing_declined config gate for %s",
        (host) => {
            setRoutingDeclined("true");
            expect(runProbe(host)).toMatchObject({routing: "no", declined: "true"});
            setRoutingDeclined("false");
            expect(runProbe(host)).toMatchObject({routing: "no", declined: "false"});
        },
    );

    test.each([
        ["claude", join(".claude", "CLAUDE.md"), "CLAUDE.md"],
        ["codex", join(".codex", "AGENTS.md"), "AGENTS.md"],
    ] as const)("accepts duplicate %s routing markers without another offer", (host, global, project) => {
        writeRouting(join(home, global), host);
        writeRouting(join(sandbox, project), host);
        expect(runProbe(host)).toMatchObject({routing: "yes", declined: "false"});
    });

    test.each([
        ["claude", join(".claude", "CLAUDE.md")],
        ["codex", join(".codex", "AGENTS.md")],
    ] as const)("ignores unrelated headings in the %s instruction file", (host, relative) => {
        const file = join(home, relative);
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, "## Other routing\n\nRules\n", "utf8");
        expect(runProbe(host)).toMatchObject({routing: "no", declined: "false"});
    });

    test.each([
        ["claude", join(".claude", "CLAUDE.md"), "CLAUDE.md"],
        ["codex", join(".codex", "AGENTS.md"), "AGENTS.md"],
    ] as const)("treats an edited %s routing section as present and an unreadable file as error", (host, global, project) => {
        const file = join(home, global);
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, "## Skill routing\n\nMy own rules\n", "utf8");
        expect(runProbe(host)).toMatchObject({routing: "yes", declined: "false"});
        writeFileSync(file, Buffer.from([0xff, 0x0a]));
        const unreadable = runProbe(host);
        expect(unreadable).toMatchObject({routing: "error", declined: "false"});
        expect(unreadable.stdout).not.toContain("ROUTING_STATUS:");
        expect(unreadable.stderr).toContain(`routing instructions are not valid UTF-8 at ${file}`);
        writeRouting(join(sandbox, project), host);
        const mixed = runProbe(host);
        expect(mixed).toMatchObject({routing: "yes", declined: "false"});
        expect(mixed.stderr).toContain(`routing instructions are not valid UTF-8 at ${file}`);
        expect(JSON.parse(mixed.stdout.match(/^ROUTING_STATUS: (.+)$/m)![1]!)).toMatchObject({effective: "project"});
    });

    test("skips the optional offer when the config file is corrupt", () => {
        const config = join(home, ".parax", "config.json");
        mkdirSync(dirname(config), {recursive: true});
        writeFileSync(config, "{broken\n", "utf8");
        const result = runProbe("claude");
        expect(result).toMatchObject({routing: "no", declined: ""});
        expect(result.stderr).toContain(`config: ${config} is not valid JSON:`);
    });
});
