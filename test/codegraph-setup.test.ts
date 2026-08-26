// 层级 gate，成本 free，方法为伪造 CLI 的逐宿主真实子进程执行
/**
 * @fileoverview 验证 Codegraph MCP 配置按宿主独立调用
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

import {configureCodegraphHost} from "../lib/codegraph-setup.ts";

const roots: string[] = [];

/**
 * 创建记录参数的伪造 Codegraph 命令
 * @returns 临时根目录日志路径和命令环境
 */
function fixture(): {root: string; log: string; env: NodeJS.ProcessEnv} {
    const root = mkdtempSync(join(tmpdir(), "parax-codegraph-setup-"));
    roots.push(root);
    const bin = join(root, "bin");
    const log = join(root, "calls.log");
    mkdirSync(bin, {recursive: true});
    const executable = join(bin, "codegraph");
    writeFileSync(executable, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n`);
    chmodSync(executable, 0o755);
    return {
        root,
        log,
        env: {...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`},
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Codegraph host configuration", () => {
    test("runs one target-specific command for each selected host", async () => {
        const fx = fixture();
        const claude = await configureCodegraphHost("claude", fx.root, fx.env);
        const codex = await configureCodegraphHost("codex", fx.root, fx.env);
        expect(claude.ok, claude.stderr || claude.error).toBe(true);
        expect(codex.ok, codex.stderr || codex.error).toBe(true);
        expect((await Bun.file(fx.log).text()).trim().split("\n")).toEqual([
            "install --target=claude --location=global --yes",
            "install --target=codex --location=global --yes",
        ]);
    });
});
