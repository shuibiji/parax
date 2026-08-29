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

import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";
import {routingBlockForHost} from "../lib/routing-rules.ts";
import {
    inspectRoutingInstructions,
    projectRoutingInstructionPath,
    readRoutingInstructions,
    routingInstructionPath,
    writeProjectRoutingInstructions,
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
 * 使用任意参数运行生产路由命令
 * @param env 隔离环境变量
 * @param args 命令参数
 * @param cwd 工作目录
 * @returns 退出码和输出
 */
async function runCliArgs(
    env: NodeJS.ProcessEnv,
    args: string[],
    cwd = ROOT,
): Promise<{exitCode: number; stdout: string; stderr: string}> {
    const child = Bun.spawn([process.execPath, CLI, ...args], {
        cwd,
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

describe("routing Skill wiring", () => {
    test("uses strict TypeScript status and global write commands", () => {
        const preamble = genPreambleBash("${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "claude");
        const setup = genRoutingInjection(2, "${PARAX_ROOT}/bin/", "claude");
        expect(preamble).toContain(
            "parax-routing-write.ts status --host claude --project-root \"$REPO_ROOT\"",
        );
        expect(preamble).not.toContain("grep -q \"## Skill routing\"");
        expect(setup).toContain(
            "parax-routing-write.ts --host claude",
        );
        expect(setup).toContain("do not treat a malformed routing section as absent");
        expect(setup).toContain("parax-config.ts set routing_declined true");
    });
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

    test("resolves the project instruction path without using the global root", () => {
        const fx = fixture();
        const project = join(fx.root, "project");
        mkdirSync(project);
        expect(projectRoutingInstructionPath("claude", project)).toBe(
            join(project, "CLAUDE.md"),
        );
        expect(projectRoutingInstructionPath("codex", project)).toBe(
            join(project, "AGENTS.md"),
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
        expect(statSync(result.path).mode & 0o777).toBe(0o600);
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
     * 验证符号链接不会成为正式指令文件
     */
    test("rejects a symlink without changing its target", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const target = join(fx.root, "shared-claude.md");
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(target, "# Shared rules\n", "utf8");
        symlinkSync(target, path);
        expect(() => writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toThrow(/symbolic link|regular file/i);
        expect(lstatSync(path).isSymbolicLink()).toBe(true);
        expect(readFileSync(target, "utf8")).toBe("# Shared rules\n");
    });

    /**
     * 验证已有非规范路由节点不会冒充有效配置
     */
    test("rejects a noncanonical routing section without changing bytes", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const existing = "# Existing\n\n## Skill routing\n\nCustom rules\n";
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, existing, "utf8");
        expect(() => writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toThrow(/canonical|routing section/i);
        expect(readFileSync(path, "utf8")).toBe(existing);
    });

    test("keeps a canonical routing section byte-identical", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const existing = `# Existing\n\n${routingBlockForHost("claude")}\n`;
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
     * 验证代码围栏和相似文本不会冒充固定标题
     */
    test("requires a live exact H2 before treating routing as present", () => {
        const mutations = [
            "# Existing\n\nMention ## Skill routing inline.\n",
            "# Existing\n\n```md\n## Skill routing\n```\n",
            "# Existing\n\n### Skill routing\n",
            "# Existing\n\n## Skill routing extra\n",
            "# Existing\n\n> ## Skill routing\n",
        ];
        const skipped: number[] = [];
        for (const [index, existing] of mutations.entries()) {
            const fx = fixture();
            const path = routingInstructionPath("claude", fx.env);
            mkdirSync(dirname(path), {recursive: true});
            writeFileSync(path, existing, "utf8");
            const result = writeRoutingInstructions(
                "claude",
                routingBlockForHost("claude"),
                fx.env,
            );
            if (!result.changed) {
                skipped.push(index);
            }
            expect(readFileSync(path, "utf8")).toBe(
                `${existing}\n${routingBlockForHost("claude")}\n`,
            );
        }
        expect(skipped).toEqual([]);
    });

    /**
     * 验证未闭合代码围栏不会吞掉新增标题
     */
    test("rejects an unclosed Markdown fence without changing bytes", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        const before = "# Existing\n\n```md\nunfinished\n";
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, before, "utf8");
        expect(() => writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toThrow("unclosed Markdown fence");
        expect(readFileSync(path, "utf8")).toBe(before);
    });

    /**
     * 验证无效正文不会产生部分文件
     */
    test("rejects malformed routing blocks without creating a file", () => {
        const contents = [
            "",
            "## Other heading\n",
            "## Skill routing\n\nOne\n## Skill routing\n\nTwo\n",
            "## Skill routing\n\0",
            "## Skill routing\n\nCustom rules\n",
            routingBlockForHost("codex"),
        ];
        const accepted: number[] = [];
        for (const [index, content] of contents.entries()) {
            const fx = fixture();
            try {
                writeRoutingInstructions("claude", content, fx.env);
                accepted.push(index);
            } catch {
                // 无效正文被拒绝即符合预期
            }
            expect(existsSync(routingInstructionPath("claude", fx.env))).toBe(false);
        }
        expect(accepted).toEqual([]);
    });

    /**
     * 验证指令路径被目录占用时保持原状
     */
    test("rejects malformed formal bytes without rewriting the file", () => {
        const block = routingBlockForHost("claude");
        const mutations: Array<string | Buffer> = [
            `${block.replaceAll("\n", "\r\n")}\r\n`,
            block,
            `${block}\n\n`,
            `${block}\n\0`,
            Buffer.from([0xff, 0x0a]),
            `${block}\n\n${block}\n`,
        ];
        const accepted: number[] = [];
        for (const [index, content] of mutations.entries()) {
            const fx = fixture();
            const path = routingInstructionPath("claude", fx.env);
            mkdirSync(dirname(path), {recursive: true});
            writeFileSync(path, content);
            const before = readFileSync(path);
            try {
                readRoutingInstructions(path, "claude");
                accepted.push(index);
            } catch {
                // 无效正式字节被拒绝即符合预期
            }
            expect(() => writeRoutingInstructions("claude", block, fx.env)).toThrow();
            expect(readFileSync(path)).toEqual(before);
        }
        expect(accepted).toEqual([]);
    });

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

    test("cleans recognized atomic temps and preserves unrelated files", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        writeRoutingInstructions("claude", routingBlockForHost("claude"), fx.env);
        const interrupted = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
        const unrelated = `${path}.backup`;
        writeFileSync(interrupted, "partial\n");
        writeFileSync(unrelated, "backup\n");
        expect(writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        ).changed).toBe(false);
        expect(existsSync(interrupted)).toBe(false);
        expect(readFileSync(unrelated, "utf8")).toBe("backup\n");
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

    test("checks both locations and prefers a validated global block", () => {
        const fx = fixture();
        const project = join(fx.root, "project");
        mkdirSync(project);
        expect(inspectRoutingInstructions("claude", project, fx.env)).toEqual({
            global: {
                path: routingInstructionPath("claude", fx.env),
                routing: "absent",
            },
            project: {
                path: projectRoutingInstructionPath("claude", project),
                routing: "absent",
            },
            effective: null,
        });
        writeProjectRoutingInstructions("claude", project, routingBlockForHost("claude"));
        expect(inspectRoutingInstructions("claude", project, fx.env).effective).toBe("project");
        writeRoutingInstructions("claude", routingBlockForHost("claude"), fx.env);
        expect(inspectRoutingInstructions("claude", project, fx.env).effective).toBe("global");

        writeFileSync(
            projectRoutingInstructionPath("claude", project),
            "## Skill routing\n\nBroken\n",
        );
        expect(() => inspectRoutingInstructions("claude", project, fx.env)).toThrow(
            /canonical.*project.*CLAUDE\.md|project.*CLAUDE\.md.*canonical/i,
        );
    });

    test("returns closed status JSON for valid absence and project routing", async () => {
        const fx = fixture();
        const project = join(fx.root, "project");
        mkdirSync(project);
        const absent = await runCliArgs(fx.env, [
            "status",
            "--host",
            "claude",
            "--project-root",
            project,
        ], project);
        expect(absent.exitCode, absent.stderr).toBe(3);
        expect(JSON.parse(absent.stdout)).toMatchObject({effective: null});

        const written = await runCliArgs(fx.env, [
            "write",
            "--host",
            "claude",
            "--scope",
            "project",
            "--project-root",
            project,
        ], project);
        expect(written.exitCode, written.stderr).toBe(0);
        expect(JSON.parse(written.stdout)).toEqual({
            changed: true,
            path: join(project, "CLAUDE.md"),
        });
        const active = await runCliArgs(fx.env, [
            "status",
            "--host",
            "claude",
            "--project-root",
            project,
        ], project);
        expect(active.exitCode, active.stderr).toBe(0);
        expect(JSON.parse(active.stdout)).toMatchObject({effective: "project"});

        writeFileSync(join(project, "CLAUDE.md"), "## Skill routing\n\nBroken\n");
        const malformed = await runCliArgs(fx.env, [
            "status",
            "--host",
            "claude",
            "--project-root",
            project,
        ], project);
        expect(malformed.exitCode).toBe(1);
        expect(malformed.stdout).toBe("");
        expect(malformed.stderr).toContain(join(project, "CLAUDE.md"));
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

    test("rejects malformed duplicate and misplaced command arguments", async () => {
        const fx = fixture();
        const project = join(fx.root, "project");
        mkdirSync(project);
        for (const args of [
            [],
            ["--host"],
            ["--host", "claude", "--host", "claude"],
            ["--host", "claude", "--scope", "other"],
            ["status", "--host", "claude", "--scope", "project"],
            ["other", "--host", "claude"],
        ]) {
            const result = await runCliArgs(fx.env, args, project);
            expect(result.exitCode).toBe(1);
            expect(result.stdout).toBe("");
            expect(result.stderr).not.toBe("");
        }
        expect(existsSync(join(fx.root, "claude", "CLAUDE.md"))).toBe(false);
        expect(existsSync(join(project, "CLAUDE.md"))).toBe(false);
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
