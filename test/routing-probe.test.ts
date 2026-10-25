/**
 * @fileoverview 验证全局优先的路由探测和首次拒绝流程
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {routingBlockForHost, type RoutingHost} from "../lib/routing-rules.ts";
import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";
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
    const rendered = genPreambleBash("${PARAX_ROOT}", BIN, host);
    const start = rendered.indexOf("ROUTING_STATE=");
    const endMarker = 'echo "ROUTING_DECLINED: $ROUTING_DECLINED"';
    const end = rendered.indexOf(endMarker, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return rendered.slice(start, end + endMarker.length);
}

/**
 * 在隔离项目中执行路由探测脚本
 * @param host 目标宿主
 * @returns 路由状态输出
 */
function runProbe(host: "claude" | "codex"): string {
    const child = Bun.spawnSync([
        "bash",
        "-c",
        `REPO_ROOT="$PWD"\n${routingProbe(host)}\nprintf 'RESULT: %s %s\\n' "$HAS_ROUTING" "$ROUTING_DECLINED"`,
    ], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: home,
            CLAUDE_CONFIG_DIR: join(home, ".claude"),
            CODEX_HOME: join(home, ".codex"),
            PARAX_STATE_ROOT: join(home, ".parax"),
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(child.exitCode, child.stderr.toString()).toBe(0);
    return child.stdout.toString();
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
    home = join(sandbox, "home");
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
        expect(runProbe(host)).toContain("RESULT: yes false");
    });

    test.each([
        ["claude", "CLAUDE.md"],
        ["codex", "AGENTS.md"],
    ] as const)("detects %s routing in the project instruction file", (host, file) => {
        writeRouting(join(sandbox, file), host);
        expect(runProbe(host)).toContain("RESULT: yes false");
    });

    test.each(["claude", "codex"] as const)(
        "reports no %s routing when both instruction files are absent",
        (host) => {
            expect(runProbe(host)).toContain("RESULT: no false");
        },
    );

    test.each(["claude", "codex"] as const)(
        "preserves and resets the routing_declined config gate for %s",
        (host) => {
            setRoutingDeclined("true");
            expect(runProbe(host)).toContain("RESULT: no true");
            setRoutingDeclined("false");
            expect(runProbe(host)).toContain("RESULT: no false");
        },
    );

    test.each([
        ["claude", join(".claude", "CLAUDE.md"), "CLAUDE.md"],
        ["codex", join(".codex", "AGENTS.md"), "AGENTS.md"],
    ] as const)("accepts duplicate %s routing markers without another offer", (host, global, project) => {
        writeRouting(join(home, global), host);
        writeRouting(join(sandbox, project), host);
        expect(runProbe(host)).toContain("RESULT: yes false");
    });

    test.each([
        ["claude", join(".claude", "CLAUDE.md")],
        ["codex", join(".codex", "AGENTS.md")],
    ] as const)("ignores unrelated headings in the %s instruction file", (host, relative) => {
        const file = join(home, relative);
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, "## Other routing\n\nRules\n", "utf8");
        expect(runProbe(host)).toContain("RESULT: no false");
    });

    test.each([
        ["claude", join(".claude", "CLAUDE.md"), "CLAUDE.md"],
        ["codex", join(".codex", "AGENTS.md"), "AGENTS.md"],
    ] as const)("treats an edited %s routing section as present and an unreadable file as error", (host, global, project) => {
        const file = join(home, global);
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, "## Skill routing\n\nMy own rules\n", "utf8");
        expect(runProbe(host)).toContain("RESULT: yes false");
        writeFileSync(file, Buffer.from([0xff, 0x0a]));
        const unreadable = runProbe(host);
        expect(unreadable).toContain("RESULT: error false");
        expect(unreadable).toContain(`ROUTING_STATUS: routing command failed: routing instructions are not valid UTF-8 at ${file}`);
        writeRouting(join(sandbox, project), host);
        expect(runProbe(host)).toContain("RESULT: error false");
    });

    test("falls back to an enabled offer when the config file is corrupt", () => {
        const config = join(home, ".parax", "config.json");
        mkdirSync(dirname(config), {recursive: true});
        writeFileSync(config, "{broken\n", "utf8");
        expect(runProbe("claude")).toContain("RESULT: no false");
    });
});

describe("routing injection", () => {
    test("keeps the add-or-decline flow without Local or Shared choices", () => {
        const claude = genRoutingInjection("${PARAX_ROOT}/bin/", "claude");
        expect(claude).toContain("`HAS_ROUTING` is `no` AND `ROUTING_DECLINED` is `false`");
        expect(claude).toContain("add the routing rules below to `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md`");
        expect(claude).toContain("keep invoking Skills manually");
        expect(claude).toContain("parax-routing-write.ts --host claude");
        expect(claude).toContain("one complete JSON object");
        expect(claude).toContain("the global or project instruction file could not be read");
        expect(claude).toContain("parax-config.ts set routing_declined true");
        expect(claude).toContain("invoke /parax:plan");
        expect(claude).not.toMatch(/Local|Shared|artifact scope|migrat|parax-artifacts/i);
        expect(claude).not.toContain("git add");
    });

    test("renders the Codex global instruction file and Skill syntax", () => {
        const codex = genRoutingInjection("${PARAX_ROOT}/bin/", "codex");
        expect(codex).toContain("add the routing rules below to `${CODEX_HOME:-$HOME/.codex}/AGENTS.md`");
        expect(codex).toContain("parax-routing-write.ts --host codex");
        expect(codex).toContain("invoke $parax-plan");
        expect(codex).not.toContain("invoke /parax:plan");
    });
});
