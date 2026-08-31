/**
 * @fileoverview 验证 Context Mode 的宿主安装、校验和所有权边界
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

import {
    contextModeOwnershipPath,
    enableContextModeHost,
    probeContextModeHost,
    probeContextModeRuntime,
} from "../lib/context-mode-setup.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * Context Mode 安装测试夹具
 */
interface Fixture {
    root: string;
    env: NodeJS.ProcessEnv;
    log: string;
    plugin: (host: "claude" | "codex") => string;
    marketplace: (host: "claude" | "codex") => string;
}

/**
 * 写入可执行测试命令
 * @param path 命令路径
 * @param body 命令正文
 */
function executable(path: string, body: string): void {
    writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`);
    chmodSync(path, 0o755);
}

/**
 * 创建隔离的宿主命令和安装状态
 * @returns 测试夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-context-mode-setup-"));
    roots.push(root);
    const bin = join(root, "bin");
    const state = join(root, "host-state");
    const log = join(root, "calls.log");
    mkdirSync(bin, {recursive: true});
    mkdirSync(state, {recursive: true});

    executable(join(bin, "node"), 'printf "%s\\n" "${CM_NODE_VERSION:-v22.5.0}"');
    executable(join(bin, "bun"), 'printf "%s\\n" "1.3.0"');
    executable(join(bin, "claude"), `
args="$*"
printf 'claude %s\\n' "$args" >> "${log}"
if [ -n "\${CM_FAIL_MATCH:-}" ] && printf '%s' "$args" | grep -F -- "$CM_FAIL_MATCH" >/dev/null; then
  printf 'forced failure\\n' >&2
  exit 7
fi
case "$args" in
  "plugin list --json")
    if [ -f "${state}/claude-plugin" ]; then
      printf '%s\\n' '[{"id":"context-mode@context-mode","version":"1.0.169","enabled":true}]'
    else
      printf '%s\\n' '[]'
    fi
    ;;
  "plugin marketplace list --json")
    if [ -f "${state}/claude-marketplace" ]; then
      printf '%s\\n' '[{"name":"context-mode","repo":"mksglu/context-mode"}]'
    else
      printf '%s\\n' '[]'
    fi
    ;;
  "plugin marketplace add --scope user mksglu/context-mode")
    touch "${state}/claude-marketplace"
    ;;
  "plugin install --scope user --yes context-mode@context-mode")
    if [ -n "\${CM_INSTALL_SLEEP:-}" ]; then sleep "$CM_INSTALL_SLEEP"; fi
    if [ "\${CM_SKIP_INSTALL_STATE:-0}" != "1" ]; then touch "${state}/claude-plugin"; fi
    ;;
esac`);
    executable(join(bin, "codex"), `
args="$*"
printf 'codex %s\\n' "$args" >> "${log}"
if [ -n "\${CM_FAIL_MATCH:-}" ] && printf '%s' "$args" | grep -F -- "$CM_FAIL_MATCH" >/dev/null; then
  printf 'forced failure\\n' >&2
  exit 7
fi
case "$args" in
  "plugin list --json")
    if [ -f "${state}/codex-plugin" ]; then
      printf '%s\\n' '{"installed":[{"pluginId":"context-mode@context-mode","name":"context-mode","version":"1.0.169","installed":true,"enabled":true}]}'
    else
      printf '%s\\n' '{"installed":[]}'
    fi
    ;;
  "plugin marketplace list --json")
    if [ -f "${state}/codex-marketplace" ]; then
      printf '%s\\n' '{"marketplaces":[{"name":"context-mode","marketplaceSource":{"source":"mksglu/context-mode"}}]}'
    else
      printf '%s\\n' '{"marketplaces":[]}'
    fi
    ;;
  "plugin marketplace add mksglu/context-mode --json")
    touch "${state}/codex-marketplace"
    printf '%s\\n' '{}'
    ;;
  "plugin add context-mode@context-mode --json")
    if [ "\${CM_SKIP_INSTALL_STATE:-0}" != "1" ]; then touch "${state}/codex-plugin"; fi
    printf '%s\\n' '{}'
    ;;
  "features enable hooks"|"features enable plugin_hooks") ;;
esac`);

    return {
        root,
        log,
        env: {
            ...process.env,
            HOME: join(root, "home"),
            CLAUDE_CONFIG_DIR: join(root, "home", ".claude"),
            CODEX_HOME: join(root, "home", ".codex"),
            PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
            PARAX_STATE_ROOT: join(root, "parax-state"),
        },
        plugin: (host) => join(state, `${host}-plugin`),
        marketplace: (host) => join(state, `${host}-marketplace`),
    };
}

/**
 * 读取测试命令调用记录
 * @param fixtureState 测试夹具
 * @returns 命令调用行
 */
function calls(fixtureState: Fixture): string[] {
    if (!existsSync(fixtureState.log)) {
        return [];
    }
    return readFileSync(fixtureState.log, "utf8").trim().split("\n").filter(Boolean);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Context Mode integration boundary", () => {
    test("keeps Context Mode optional without a ParaX proxy or duplicate Skill", () => {
        const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            dependencies?: Record<string, string>;
            optionalDependencies?: Record<string, string>;
            scripts?: Record<string, string>;
        };
        expect(manifest.dependencies).not.toHaveProperty("context-mode");
        expect(manifest.optionalDependencies).not.toHaveProperty("context-mode");
        expect(Object.keys(manifest.scripts ?? {})).not.toContain("postinstall");
        expect(existsSync(join(ROOT, "bin", "parax-context-mode.ts"))).toBe(false);
        expect(existsSync(join(ROOT, "skills", "context-mode"))).toBe(false);
    });
});

describe("Context Mode runtime detection", () => {
    test("accepts Bun for Claude and requires modern Node for Codex", () => {
        const fx = fixture();
        expect(probeContextModeRuntime("claude", fx.root, fx.env).available).toBe(true);
        expect(probeContextModeRuntime("codex", fx.root, fx.env).available).toBe(true);

        const oldNode = {...fx.env, CM_NODE_VERSION: "v20.19.0"};
        expect(probeContextModeRuntime("claude", fx.root, oldNode).available).toBe(true);
        const codex = probeContextModeRuntime("codex", fx.root, oldNode);
        expect(codex.available).toBe(false);
        expect(codex.error).toMatch(/Node.js 22.5 or newer/);
    });
});

describe("Context Mode host integration", () => {
    test("rejects open duplicate and noncanonical ownership markers", async () => {
        const mutations = [
            {
                schemaVersion: 1,
                package: "context-mode",
                managedHosts: ["claude"],
                unexpected: true,
            },
            {
                schemaVersion: 1,
                package: "context-mode",
                managedHosts: ["claude", "claude"],
            },
            {
                schemaVersion: 1,
                package: "context-mode",
                managedHosts: ["codex", "claude"],
            },
        ];
        const accepted: number[] = [];
        for (const [index, marker] of mutations.entries()) {
            const fx = fixture();
            writeFileSync(fx.plugin("claude"), "");
            const path = contextModeOwnershipPath(fx.env);
            mkdirSync(join(path, ".."), {recursive: true});
            const before = `${JSON.stringify(marker, null, 2)}\n`;
            writeFileSync(path, before);
            try {
                await enableContextModeHost("claude", fx.root, fx.env);
                accepted.push(index);
            } catch {
                // 无效所有权标记被拒绝即符合预期
            }
            expect(readFileSync(path, "utf8")).toBe(before);
        }
        expect(accepted).toEqual([]);
    });

    test("detects an existing installation without claiming or reinstalling it", async () => {
        const fx = fixture();
        writeFileSync(fx.plugin("claude"), "");
        const before = probeContextModeHost("claude", fx.root, fx.env);
        expect(before).toMatchObject({installed: true, version: "1.0.169"});

        const result = await enableContextModeHost("claude", fx.root, fx.env);
        expect(result).toMatchObject({ok: true, alreadyInstalled: true, ownedByParax: false});
        expect(calls(fx).some((line) => line.includes("marketplace add"))).toBe(false);
        expect(calls(fx).some((line) => line.includes("plugin install"))).toBe(false);
        expect(existsSync(contextModeOwnershipPath(fx.env))).toBe(false);
    });

    test("installs and verifies Claude through the official plugin marketplace", async () => {
        const fx = fixture();
        const result = await enableContextModeHost("claude", fx.root, fx.env);
        expect(result).toMatchObject({ok: true, alreadyInstalled: false, ownedByParax: true});
        expect(calls(fx)).toContain("claude plugin marketplace add --scope user mksglu/context-mode");
        expect(calls(fx)).toContain("claude plugin install --scope user --yes context-mode@context-mode");
        expect(probeContextModeHost("claude", fx.root, fx.env).installed).toBe(true);
        const marker = JSON.parse(readFileSync(contextModeOwnershipPath(fx.env), "utf8"));
        expect(marker).toMatchObject({schemaVersion: 1, package: "context-mode", managedHosts: ["claude"]});
    });

    test("installs Codex and enables both required hook features", async () => {
        const fx = fixture();
        const result = await enableContextModeHost("codex", fx.root, fx.env);
        expect(result).toMatchObject({ok: true, alreadyInstalled: false, ownedByParax: true});
        expect(calls(fx)).toContain("codex plugin marketplace add mksglu/context-mode --json");
        expect(calls(fx)).toContain("codex plugin add context-mode@context-mode --json");
        expect(calls(fx)).toContain("codex features enable hooks");
        expect(calls(fx)).toContain("codex features enable plugin_hooks");
        expect(probeContextModeHost("codex", fx.root, fx.env).installed).toBe(true);
    });

    test("reuses an existing marketplace without adding a duplicate", async () => {
        const fx = fixture();
        writeFileSync(fx.marketplace("claude"), "");
        const result = await enableContextModeHost("claude", fx.root, fx.env);
        expect(result.ok).toBe(true);
        expect(calls(fx).some((line) => line.includes("marketplace add"))).toBe(false);
        expect(calls(fx)).toContain("claude plugin install --scope user --yes context-mode@context-mode");
    });

    test("recovers a Codex feature interruption without losing ParaX ownership", async () => {
        const fx = fixture();
        const interrupted = await enableContextModeHost("codex", fx.root, {
            ...fx.env,
            CM_FAIL_MATCH: "features enable hooks",
        });
        expect(interrupted.ok).toBe(false);
        expect(existsSync(fx.plugin("codex"))).toBe(true);

        const resumed = await enableContextModeHost("codex", fx.root, fx.env);
        expect(resumed).toMatchObject({
            ok: true,
            alreadyInstalled: true,
            ownedByParax: true,
        });
        const marker = JSON.parse(readFileSync(contextModeOwnershipPath(fx.env), "utf8"));
        expect(marker).toMatchObject({managedHosts: ["codex"]});
        expect(calls(fx).filter((line) => line.includes("plugin add context-mode"))).toHaveLength(1);
    });

    test("serializes concurrent setup before probing and installing the plugin", async () => {
        const fx = fixture();
        const runner = join(fx.root, "enable-context-mode-concurrent.ts");
        writeFileSync(runner, `
import {enableContextModeHost} from ${JSON.stringify(join(ROOT, "lib", "context-mode-setup.ts"))};
const result = await enableContextModeHost("claude", process.cwd(), process.env);
process.stdout.write(JSON.stringify(result) + "\\n");
if (!result.ok) {
    process.exitCode = 1;
}
`);
        const childEnv = {...fx.env, CM_INSTALL_SLEEP: "0.25"};
        const children = [0, 1].map(() => Bun.spawn([process.execPath, runner], {
            cwd: fx.root,
            env: childEnv,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));

        expect(results.map((result) => result.exitCode), results.map((result) => result.stderr).join("\n"))
            .toEqual([0, 0]);
        expect(calls(fx).filter((line) => line.includes("plugin install"))).toHaveLength(1);
        const outcomes = results.map((result) => JSON.parse(result.stdout));
        expect(outcomes.filter((result) => result.alreadyInstalled === false)).toHaveLength(1);
        expect(outcomes.filter((result) => result.alreadyInstalled === true)).toHaveLength(1);
    });

    test("serializes ownership writes across setup processes", async () => {
        const fx = fixture();
        const ownershipPath = contextModeOwnershipPath(fx.env);
        const lockPath = `${ownershipPath}.lock`;
        mkdirSync(lockPath, {recursive: true});
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "context-mode-setup-test",
            createdAt: Date.now(),
        })}\n`);
        const runner = join(fx.root, "enable-context-mode.ts");
        writeFileSync(runner, `
import {enableContextModeHost} from ${JSON.stringify(join(ROOT, "lib", "context-mode-setup.ts"))};
const result = await enableContextModeHost("claude", process.cwd(), process.env);
if (!result.ok) {
    process.stderr.write(result.error + "\\n");
    process.exitCode = 1;
}
`);
        const child = Bun.spawn([process.execPath, runner], {
            cwd: fx.root,
            env: fx.env,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        const error = new Response(child.stderr).text();
        try {
            for (let attempt = 0; attempt < 100 && !existsSync(fx.plugin("claude")); attempt++) {
                await Bun.sleep(10);
            }
            expect(existsSync(fx.plugin("claude"))).toBe(true);
            const state = await Promise.race([
                child.exited.then(() => "exited" as const),
                Bun.sleep(100).then(() => "waiting" as const),
            ]);
            expect(state).toBe("waiting");
        } finally {
            rmSync(lockPath, {recursive: true, force: true});
        }
        expect(await child.exited, await error).toBe(0);
        const marker = JSON.parse(readFileSync(ownershipPath, "utf8"));
        expect(marker).toMatchObject({managedHosts: ["claude"]});
    });

    test("reports installation failures without writing ownership", async () => {
        const fx = fixture();
        const env = {...fx.env, CM_FAIL_MATCH: "plugin install"};
        const result = await enableContextModeHost("claude", fx.root, env);
        expect(result.ok).toBe(false);
        expect(result.error).toContain("forced failure");
        expect(existsSync(contextModeOwnershipPath(fx.env))).toBe(false);
    });

    test("reports registration verification failures without writing ownership", async () => {
        const fx = fixture();
        const env = {...fx.env, CM_SKIP_INSTALL_STATE: "1"};
        const result = await enableContextModeHost("claude", fx.root, env);
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/not registered after installation/);
        expect(existsSync(contextModeOwnershipPath(fx.env))).toBe(false);
    });
});
