/**
 * @fileoverview 验证全局路由规则写入的幂等、异常和并发行为
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {routingBlockForHost} from "../lib/routing-rules.ts";
import {
    routingInstructionPath,
    writeRoutingInstructions,
} from "../lib/routing-write.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 路由写入命令
const CLI = join(ROOT, "bin", "parax-routing-write.ts");
// 测试创建的临时目录
const roots: string[] = [];

/**
 * 创建隔离的路由写入环境
 * @returns 临时根目录和环境变量
 */
function fixture(): {root: string; env: NodeJS.ProcessEnv} {
    const root = mkdtempSync(join(tmpdir(), "parax-routing-write-"));
    roots.push(root);
    return {
        root,
        env: {
            ...process.env,
            HOME: join(root, "home"),
            CLAUDE_CONFIG_DIR: join(root, "claude"),
            CODEX_HOME: join(root, "codex"),
        },
    };
}

/**
 * 运行一次生产路由写入命令
 * @param env 隔离环境变量
 * @param host 目标宿主
 * @returns 退出码和输出
 */
async function runCli(
    env: NodeJS.ProcessEnv,
    host: "claude" | "codex",
): Promise<{exitCode: number; stdout: string; stderr: string}> {
    const child = Bun.spawn([process.execPath, CLI, "--host", host], {
        cwd: ROOT,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
    ]);
    return {exitCode, stdout, stderr};
}

/**
 * 清理每个测试创建的临时目录
 */
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 覆盖全局路由规则写入的完整文件行为
 */
describe("routing instruction writer", () => {
    /**
     * 验证两个宿主使用各自的全局指令路径
     */
    test("resolves each host global instruction file from its environment", () => {
        const fx = fixture();
        expect(routingInstructionPath("claude", fx.env)).toBe(
            join(fx.root, "claude", "CLAUDE.md"),
        );
        expect(routingInstructionPath("codex", fx.env)).toBe(
            join(fx.root, "codex", "AGENTS.md"),
        );
        expect(routingInstructionPath("claude", {HOME: fx.root})).toBe(
            join(fx.root, ".claude", "CLAUDE.md"),
        );
        expect(routingInstructionPath("codex", {HOME: fx.root})).toBe(
            join(fx.root, ".codex", "AGENTS.md"),
        );
        expect(routingInstructionPath("claude", {})).toBe(
            join(homedir(), ".claude", "CLAUDE.md"),
        );
    });

    /**
     * 验证缺失目录和文件可以一次创建
     */
    test("creates a missing directory and writes the canonical Claude block", () => {
        const fx = fixture();
        const block = routingBlockForHost("claude");
        const result = writeRoutingInstructions("claude", block, fx.env);
        expect(result).toEqual({
            changed: true,
            path: join(fx.root, "claude", "CLAUDE.md"),
        });
        expect(readFileSync(result.path, "utf8")).toBe(`${block}\n`);
    });

    /**
     * 验证追加内容时保留原指令和文件权限
     */
    test("preserves existing instructions, permissions, and block separation", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, "# Existing rules\n", "utf8");
        chmodSync(path, 0o600);
        writeRoutingInstructions("claude", routingBlockForHost("claude"), fx.env);
        expect(readFileSync(path, "utf8")).toBe(
            `# Existing rules\n\n${routingBlockForHost("claude")}\n`,
        );
        expect(statSync(path).mode & 0o777).toBe(0o600);
    });

    /**
     * 验证符号链接保留并写入真实目标
     */
    test("updates a symlink target without replacing the instruction link", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const target = join(fx.root, "shared-claude.md");
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(target, "# Shared rules\n", "utf8");
        symlinkSync(target, path);
        expect(writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toEqual({changed: true, path});
        expect(lstatSync(path).isSymbolicLink()).toBe(true);
        expect(readFileSync(target, "utf8")).toBe(
            `# Shared rules\n\n${routingBlockForHost("claude")}\n`,
        );
    });

    /**
     * 验证已有路由时不改动任何字节
     */
    test("leaves the file byte-identical when routing already exists", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const existing = "# Existing\n\n## Skill routing\n\nCustom rules\n";
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, existing, "utf8");
        expect(writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toEqual({changed: false, path});
        expect(readFileSync(path, "utf8")).toBe(existing);
    });

    /**
     * 验证无效正文不会产生部分文件
     */
    test("rejects malformed routing blocks without creating a file", () => {
        const fx = fixture();
        expect(() => writeRoutingInstructions("claude", "")).toThrow();
        for (const content of [
            "## Other heading\n",
            "## Skill routing\n\nOne\n## Skill routing\n\nTwo\n",
            "## Skill routing\n\0",
        ]) {
            expect(() => writeRoutingInstructions("claude", content, fx.env)).toThrow();
        }
        expect(existsSync(routingInstructionPath("claude", fx.env))).toBe(false);
    });

    /**
     * 验证指令路径被目录占用时保持原状
     */
    test("does not replace a directory occupying the instruction path", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        mkdirSync(path, {recursive: true});
        expect(() => writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toThrow();
        expect(lstatSync(path).isDirectory()).toBe(true);
    });

    /**
     * 验证中断进程留下的失效锁可以回收
     */
    test("reclaims a lock left by an interrupted writer", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const lock = `${path}.lock`;
        mkdirSync(lock, {recursive: true});
        writeFileSync(join(lock, "owner.json"), JSON.stringify({
            pid: 2_147_483_647,
            token: "interrupted-writer",
            createdAt: Date.now(),
        }));
        expect(writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        ).changed).toBe(true);
        expect(existsSync(lock)).toBe(false);
    });

    /**
     * 验证并发进程只写入一个路由区块
     */
    test("serializes concurrent writers into one routing block", async () => {
        const fx = fixture();
        const results = await Promise.all(
            Array.from({length: 16}, () => runCli(fx.env, "claude")),
        );
        for (const result of results) {
            expect(result.exitCode, result.stderr).toBe(0);
        }
        const records = results.map((result) => JSON.parse(result.stdout) as {
            changed: boolean;
            path: string;
        });
        expect(records.filter(({changed}) => changed)).toHaveLength(1);
        expect(new Set(records.map(({path}) => path))).toEqual(new Set([
            routingInstructionPath("claude", fx.env),
        ]));
        const written = readFileSync(records[0]!.path, "utf8");
        expect(written.match(/^## Skill routing$/gm)).toHaveLength(1);
        expect(written).toBe(`${routingBlockForHost("claude")}\n`);
    });

    /**
     * 验证生产命令写入 Codex 的调用语法
     */
    test("writes Codex syntax through the production CLI", async () => {
        const fx = fixture();
        const result = await runCli(fx.env, "codex");
        expect(result.exitCode, result.stderr).toBe(0);
        const record = JSON.parse(result.stdout) as {changed: boolean; path: string};
        const written = readFileSync(record.path, "utf8");
        expect(record.changed).toBe(true);
        expect(written).toContain("invoke $parax-plan");
        expect(written).not.toContain("invoke /parax:plan");
    });

    /**
     * 验证不支持的宿主不会写入任何文件
     */
    test("rejects an unsupported host without writing instructions", () => {
        const fx = fixture();
        const result = Bun.spawnSync([process.execPath, CLI, "--host", "other"], {
            cwd: ROOT,
            env: fx.env,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("--host requires claude or codex");
        expect(existsSync(join(fx.root, "claude", "CLAUDE.md"))).toBe(false);
        expect(existsSync(join(fx.root, "codex", "AGENTS.md"))).toBe(false);
    });
});
