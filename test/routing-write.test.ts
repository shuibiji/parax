/**
 * @fileoverview 验证全局路由规则检查和写入的幂等与异常行为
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
    writeRoutingInstructions,
} from "../lib/routing-write.ts";

// 仓库最上层目录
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
        const setup = genRoutingInjection("${PARAX_ROOT}/bin/", "claude");
        expect(preamble).toContain(
            "parax-routing-write.ts\" status --host claude --project-root \"$REPO_ROOT\"",
        );
        expect(preamble).not.toContain("grep -q \"## Skill routing\"");
        expect(setup).toContain(
            "parax-routing-write.ts\" --host claude",
        );
        expect(setup).toContain("the global or project instruction file could not be read");
        expect(setup).toContain("parax-config.ts\" set routing_declined true");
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

    test("accepts an absolute host directory with a trailing separator", () => {
        const fx = fixture();
        for (const host of ["claude", "codex"] as const) {
            const env = {...fx.env};
            const key = host === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
            env[key] = `${env[key]}/`;
            const result = writeRoutingInstructions(host, routingBlockForHost(host), env);
            expect(result.path).toBe(routingInstructionPath(host, fx.env));
            expect(readFileSync(result.path, "utf8")).toContain("## Skill routing");
        }
    });

    test("preserves a readable routing source when the other file is unreadable", async () => {
        for (const host of ["claude", "codex"] as const) {
            const fx = fixture();
            const project = join(fx.root, "project");
            mkdirSync(project);
            const global = routingInstructionPath(host, fx.env);
            const local = projectRoutingInstructionPath(host, project);
            mkdirSync(dirname(global), {recursive: true});
            writeFileSync(global, "## Skill routing\n");
            writeFileSync(local, Buffer.from([0xff]));
            const globalResult = await runCliArgs(fx.env, ["status", "--host", host, "--project-root", project], project);
            expect(globalResult.exitCode, globalResult.stderr).toBe(0);
            expect(JSON.parse(globalResult.stdout).effective).toBe("global");
            expect(globalResult.stderr).toBe("");
            writeFileSync(global, Buffer.from([0xff]));
            writeFileSync(local, "## Skill routing\n");
            const localResult = await runCliArgs(fx.env, ["status", "--host", host, "--project-root", project], project);
            expect(localResult.exitCode, localResult.stderr).toBe(0);
            expect(JSON.parse(localResult.stdout).effective).toBe("project");
            expect(localResult.stderr).toContain("not valid UTF-8");
        }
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
     * 验证已有 Skill routing 一节就算有，文件不变
     */
    test("treats an existing Skill routing section as present without changing bytes", () => {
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
     * 验证读不出来的字节会报错且文件不变
     */
    test("rejects undecodable bytes without rewriting the file", () => {
        const fx = fixture();
        const path = routingInstructionPath("claude", fx.env);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, Buffer.from([0xff, 0x0a]));
        expect(() => readRoutingInstructions(path)).toThrow("not valid UTF-8");
        expect(() => writeRoutingInstructions(
            "claude",
            routingBlockForHost("claude"),
            fx.env,
        )).toThrow("not valid UTF-8");
        expect(readFileSync(path)).toEqual(Buffer.from([0xff, 0x0a]));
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

    test("checks both locations and prefers the global section", () => {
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
        writeFileSync(projectRoutingInstructionPath("claude", project), `${routingBlockForHost("claude")}\n`);
        expect(inspectRoutingInstructions("claude", project, fx.env).effective).toBe("project");
        writeRoutingInstructions("claude", routingBlockForHost("claude"), fx.env);
        expect(inspectRoutingInstructions("claude", project, fx.env).effective).toBe("global");
    });

    test("returns closed status JSON for absence, project routing and an unreadable file", async () => {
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

        writeFileSync(join(project, "CLAUDE.md"), `${routingBlockForHost("claude")}\n`);
        const active = await runCliArgs(fx.env, [
            "status",
            "--host",
            "claude",
            "--project-root",
            project,
        ], project);
        expect(active.exitCode, active.stderr).toBe(0);
        expect(JSON.parse(active.stdout)).toMatchObject({effective: "project"});

        writeFileSync(join(project, "CLAUDE.md"), Buffer.from([0xff, 0x0a]));
        const unreadable = await runCliArgs(fx.env, [
            "status",
            "--host",
            "claude",
            "--project-root",
            project,
        ], project);
        expect(unreadable.exitCode).toBe(1);
        expect(unreadable.stdout).toBe("");
        expect(unreadable.stderr).toContain(join(project, "CLAUDE.md"));
    });

    /**
     * 验证生产命令写入 Codex 的调用语法
     */
    test("writes Codex syntax through the production CLI", async () => {
        const fx = fixture();
        const result = await runCliArgs(fx.env, ["--host", "codex"]);
        expect(result.exitCode, result.stderr).toBe(0);
        const record = JSON.parse(result.stdout) as {changed: boolean; path: string};
        const written = readFileSync(record.path, "utf8");
        expect(record.changed).toBe(true);
        expect(written).toContain("invoke $parax-plan");
        expect(written).not.toContain("invoke /parax:plan");
    });

    test("rejects malformed duplicate and unknown command arguments", async () => {
        const fx = fixture();
        const project = join(fx.root, "project");
        mkdirSync(project);
        for (const args of [
            [],
            ["--host"],
            ["--host", "claude", "--host", "claude"],
            ["--host", "claude", "--scope", "project"],
            ["other", "--host", "claude"],
            ["status", "--host", "claude"],
            ["--host", "claude", "--project-root", project],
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
