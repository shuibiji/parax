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
import {routingBlockForHost} from "../lib/platform/skill-routing-rules.ts";
import {
    inspectRoutingInstructions,
    projectRoutingInstructionPath,
    readRoutingInstructions,
    routingInstructionPath,
    writeRoutingInstructions,
} from "../lib/platform/skill-routing-files.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// 技能路由查询和写入命令
const CLI = join(ROOT, "bin", "parax-skill-routing.ts");
// 测试创建的临时目录
const roots: string[] = [];

/**
 * 创建隔离的路由测试环境
 * @returns 临时根目录和环境变量
 */
function fixture(): {root: string; env: NodeJS.ProcessEnv} {
    const root = mkdtempSync(join(tmpdir(), "parax-skill-routing-files-"));
    roots.push(root);
    return {
        root,
        env: {
            ...process.env,
            HOME: join(root, "home"),
            CLAUDE_CONFIG_DIR: join(root, "claude"),
            CODEX_HOME: join(root, "codex"),
            GEMINI_HOME: join(root, "gemini home"),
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
        const preamble = genPreambleBash("${PARAX_ROOT}/bin/", "claude");
        const setup = genRoutingInjection("${PARAX_ROOT}/bin/", "claude", 2);
        expect(preamble).toContain(
            "parax-preamble-start.ts\" --host claude",
        );
        expect(preamble).not.toContain("grep -q \"## Skill routing\"");
        expect(setup).toContain(
            "parax-skill-routing.ts\" --host claude",
        );
        expect(setup).toContain("parax-config.ts\" set routing_declined true");
    });
});

/**
 * 覆盖技能路由规则的查询和写入行为
 */
describe("Skill routing files", () => {
    /**
     * 验证各宿主使用各自的全局指令路径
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
        expect(routingInstructionPath("agy", {HOME: fx.root})).toBe(
            join(fx.root, ".gemini/config/plugins/parax/rules/AGENTS.md"),
        );
        expect(routingInstructionPath("codex", {HOME: "", USERPROFILE: fx.root})).toBe(
            join(homedir(), ".codex", "AGENTS.md"),
        );
        expect(routingInstructionPath("claude", {})).toBe(
            join(homedir(), ".claude", "CLAUDE.md"),
        );
    });

    test.each(["claude", "codex", "agy"] as const)("reads all %s invocations in adjacent Markdown table cells", (host) => {
        const path = join(fixture().root, "instructions.md");
        const names = routingBlockForHost(host).match(/(?:\/parax[:-]|\$parax-)[\w-]+/g)!;
        const rows = names.map(name => `| invoke | ${name} | here |`);
        writeFileSync(path, ["## Skill routing", "", "| Action | Skill | Scope |", "| --- | --- | --- |", ...rows].join("\n"));
        expect(readRoutingInstructions(path, host)).toEqual({path, routing: "valid"});
    });

    test("AGY reports plugin ownership without creating rules or touching user instructions", async () => {
        const {root, env} = fixture();
        const gemini = join(root, "gemini home");
        const path = join(gemini, "config/plugins/parax/rules/AGENTS.md");
        mkdirSync(gemini);
        const userFile = join(gemini, "GEMINI.md");
        writeFileSync(userFile, routingBlockForHost("agy"));
        const args = ["status", "--host", "agy", "--project-root", root];
        const absent = await runCliArgs(env, args);
        expect(absent.exitCode).toBe(3);
        expect(JSON.parse(absent.stdout)).toEqual({
            global: {path, routing: "absent"},
            project: {path: join(root, "AGENTS.md"), routing: "absent"},
            effective: null,
        });
        const result = await runCliArgs(env, ["--host", "agy"]);
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({changed: false, path, managedBy: "plugin"});
        expect(existsSync(join(gemini, "config"))).toBe(false);
        expect(readFileSync(userFile, "utf8")).toBe(routingBlockForHost("agy"));
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, routingBlockForHost("agy"));
        const active = await runCliArgs(env, args);
        expect(active.exitCode).toBe(0);
        expect(JSON.parse(active.stdout)).toEqual({global: {path, routing: "valid"}, effective: "global"});
    });

    test("AGY checks the actual heading and ignores command names inside link paths", () => {
        const {root, env} = fixture();
        const path = routingInstructionPath("agy", env);
        mkdirSync(dirname(path), {recursive: true});
        const block = routingBlockForHost("agy");
        writeFileSync(path, `See the heading \`## Skill routing\` below.\n${block}\n`);
        expect(inspectRoutingInstructions("agy", root, env).global).toEqual({path, routing: "valid"});
        writeFileSync(path, block.replace("/parax-codex", "[docs](/parax-codex/README.md)"));
        expect(inspectRoutingInstructions("agy", root, env).global?.missing).toEqual(["/parax-codex"]);
    });

    test("AGY ignores a relative link to a skill directory", () => {
        const {root, env} = fixture();
        const path = join(root, "AGENTS.md");
        writeFileSync(path, routingBlockForHost("agy").replace("/parax-codex", "[docs](./parax-codex)"));
        expect(inspectRoutingInstructions("agy", root, env).project?.missing).toEqual(["/parax-codex"]);
    });

    test("a command in a routing subheading belongs to the current section", () => {
        const {root, env} = fixture();
        const path = join(root, "CLAUDE.md");
        const block = routingBlockForHost("claude").replace("- Explicit external review", "### Explicit external review");
        writeFileSync(path, block);
        expect(inspectRoutingInstructions("claude", root, env).project).toEqual({path, routing: "valid"});
    });

    test.each(["claude", "codex"] as const)("an open fence leaves %s instructions untouched", (host) => {
        const {env} = fixture();
        const path = routingInstructionPath(host, env);
        const original = "# Examples\n\n```sh\necho example\n";
        mkdirSync(dirname(path));
        writeFileSync(path, original);
        expect(() => writeRoutingInstructions(host, routingBlockForHost(host), env)).toThrow("routing instructions");
        expect(readFileSync(path, "utf8")).toBe(original);
    });

    test("a fenced routing example leaves room for a real section", () => {
        const {root, env} = fixture();
        const path = routingInstructionPath("claude", env);
        mkdirSync(dirname(path));
        const example = genRoutingInjection("/bin/", "claude", 2);
        writeFileSync(path, example);
        expect(inspectRoutingInstructions("claude", root, env).effective).toBeNull();
        const block = routingBlockForHost("claude");
        expect(writeRoutingInstructions("claude", block, env)).toEqual({path, changed: true});
        expect(readFileSync(path, "utf8")).toBe(`${example}\n${block}\n`);
        expect(inspectRoutingInstructions("claude", root, env).global).toEqual({path, routing: "valid"});
    });

    test.each([["claude", "/parax:"], ["codex", "$parax-"]] as const)(
        "%s lists missing exact invocations without replacing existing rules", (host, prefix) => {
            const {root, env} = fixture();
            const path = routingInstructionPath(host, env);
            mkdirSync(dirname(path), {recursive: true});
            const block = routingBlockForHost(host);
            const edited = block.replace("## Skill routing", "## Skill routing (custom)")
                .replace(`${prefix}plan\n`, `${prefix}plan-review\n`)
                .replace(`${prefix}codex`, `${prefix}codex-extra foo${prefix}codex`) + `\n## Other\n${prefix}codex`;
            writeFileSync(path, edited);
            const missing = [`${prefix}plan`, `${prefix}codex`];
            expect(inspectRoutingInstructions(host, root, env)).toEqual({
                global: {path, routing: "valid", missing}, effective: "global",
            });
            expect(writeRoutingInstructions(host, block, env)).toEqual({changed: false, path, missing});
            expect(readFileSync(path, "utf8")).toBe(edited);
        },
    );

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
        )).toEqual({changed: false, path, missing: Array.from(routingBlockForHost("claude").matchAll(/\/parax:[\w-]+/g), ([name]) => name)});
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
        expect(() => readRoutingInstructions(path, "claude")).toThrow("not valid UTF-8");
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
        expect(result.stderr.toString()).toContain("--host requires claude, codex or agy");
        expect(existsSync(join(fx.root, "claude", "CLAUDE.md"))).toBe(false);
        expect(existsSync(join(fx.root, "codex", "AGENTS.md"))).toBe(false);
    });
});
