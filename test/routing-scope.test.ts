/**
 * @fileoverview Skill 路由必须分别支持 Claude Code 与 Codex 的全局和项目级指令文件
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    hasParaxRouting,
    installRoutingBlock,
    installedRoutingScope,
    projectRoutingDeclined,
    removeRoutingBlock,
    routingBlock,
    routingInstructionFile,
    setProjectRoutingDeclined,
} from "../lib/skill-routing.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax.ts");

let sandbox = UNINITIALIZED_DIR;
let projectRoot = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

/**
 * 在隔离 HOME 中运行生产路由命令
 * @param args 路由命令参数
 * @returns 退出码和标准输出错误
 */
function run(...args: string[]): {exitCode: number; stdout: string; stderr: string} {
    const child = Bun.spawnSync([process.execPath, CLI, "routing", ...args], {
        cwd: projectRoot,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-routing-scope-"));
    projectRoot = join(sandbox, "project");
    mkdirSync(projectRoot, {recursive: true});
    env = {
        HOME: join(sandbox, "home"),
        CLAUDE_CONFIG_DIR: join(sandbox, "home", ".claude"),
        CODEX_HOME: join(sandbox, "home", ".codex"),
        PARAX_STATE_ROOT: join(sandbox, "state"),
    };
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("routing scope files", () => {
    test("maps each host and scope to the documented instruction file", () => {
        expect(routingInstructionFile("claude", "project", projectRoot, env))
            .toBe(join(projectRoot, "CLAUDE.md"));
        expect(routingInstructionFile("claude", "global", projectRoot, env))
            .toBe(join(env.CLAUDE_CONFIG_DIR!, "CLAUDE.md"));
        expect(routingInstructionFile("codex", "project", projectRoot, env))
            .toBe(join(projectRoot, "AGENTS.md"));
        expect(routingInstructionFile("codex", "global", projectRoot, env))
            .toBe(join(env.CODEX_HOME!, "AGENTS.md"));
    });

    test("writes one managed block and gives project scope precedence", () => {
        const global = installRoutingBlock("claude", "global", projectRoot, env);
        expect(global.status).toBe("created");
        expect(installedRoutingScope("claude", projectRoot, env)).toBe("global");

        const project = installRoutingBlock("claude", "project", projectRoot, env);
        expect(project.status).toBe("created");
        expect(installedRoutingScope("claude", projectRoot, env)).toBe("project");
        expect(installRoutingBlock(
            "claude",
            "project",
            projectRoot,
            env,
        ).status).toBe("present");

        const content = readFileSync(project.file, "utf8");
        expect(content.split("<!-- parax:routing:start -->")).toHaveLength(2);
        expect(content).toContain("/parax:plan");
        expect(content).toContain("/parax:ship");
        expect(hasParaxRouting(project.file)).toBe(true);
    });

    test("updates and removes only the managed block", () => {
        const target = routingInstructionFile("claude", "project", projectRoot, env);
        writeFileSync(
            target,
            "Before\n\n<!-- parax:routing:start -->\nold\n<!-- parax:routing:end -->\n\nAfter\n",
            "utf8",
        );

        expect(installRoutingBlock(
            "claude",
            "project",
            projectRoot,
            env,
        ).status).toBe("updated");
        const updated = readFileSync(target, "utf8");
        expect(updated).toContain("Before");
        expect(updated).toContain("After");
        expect(updated).toContain("/parax:plan");
        expect(updated).not.toContain("\nold\n");

        expect(removeRoutingBlock(
            "claude",
            "project",
            projectRoot,
            env,
        ).status).toBe("removed");
        expect(removeRoutingBlock(
            "claude",
            "project",
            projectRoot,
            env,
        ).status).toBe("absent");
        expect(readFileSync(target, "utf8")).toBe("Before\n\nAfter\n");
    });

    test("keeps project decline state separate for each host", () => {
        setProjectRoutingDeclined("claude", "owner-repo", true, env);
        expect(projectRoutingDeclined("claude", "owner-repo", env)).toBe(true);
        expect(projectRoutingDeclined("codex", "owner-repo", env)).toBe(false);
        setProjectRoutingDeclined("claude", "owner-repo", false, env);
        expect(projectRoutingDeclined("claude", "owner-repo", env)).toBe(false);
    });

    test("generates the correct instruction file command and Skill syntax for each host", () => {
        const claude = genRoutingInjection(2, "${PARAX_ROOT}/bin/", "claude");
        expect(claude).toContain("CLAUDE.md");
        expect(claude).toContain("--host claude --mode local");
        expect(claude).toContain("invoke /parax:plan");
        expect(claude).not.toContain("$parax-plan");
        expect(claude).not.toContain("AGENTS.md");

        const codex = genRoutingInjection(2, "${PARAX_ROOT}/bin/", "codex");
        expect(codex).toContain("AGENTS.md");
        expect(codex).toContain("--host codex --mode shared");
        expect(codex).toContain("invoke $parax-plan");
        expect(codex).not.toContain("/parax:plan");
        expect(codex).not.toContain("CLAUDE.md");
    });

    test("generated blocks use stable ownership markers", () => {
        const claude = routingBlock("claude");
        const codex = routingBlock("codex");
        expect(claude).toStartWith("<!-- parax:routing:start -->");
        expect(claude).toContain("invoke /parax:plan");
        expect(claude).toEndWith("<!-- parax:routing:end -->");
        expect(codex).toStartWith("<!-- parax:routing:start -->");
        expect(codex).toContain("invoke $parax-plan");
        expect(codex).not.toContain("/parax:plan");
        expect(codex).toEndWith("<!-- parax:routing:end -->");
    });
});

describe("production routing CLI", () => {
    test("applies local shared and manual presets without duplicate blocks", () => {
        const common = ["--host", "claude", "--project", projectRoot, "--slug", "owner-repo"];
        const globalFile = routingInstructionFile("claude", "global", projectRoot, env);
        const projectFile = routingInstructionFile("claude", "project", projectRoot, env);

        expect(run("preset", "--mode", "local", ...common).exitCode).toBe(0);
        expect(hasParaxRouting(globalFile)).toBe(true);
        expect(hasParaxRouting(projectFile)).toBe(false);

        expect(run("preset", "--mode", "shared", ...common).exitCode).toBe(0);
        expect(hasParaxRouting(globalFile)).toBe(false);
        expect(hasParaxRouting(projectFile)).toBe(true);

        expect(run("preset", "--mode", "manual", ...common).exitCode).toBe(0);
        expect(hasParaxRouting(globalFile)).toBe(false);
        expect(hasParaxRouting(projectFile)).toBe(false);
        expect(run("status", ...common).stdout.trim()).toBe("declined-global");
        expect(run("preset", "--mode", "manual", ...common).exitCode).toBe(0);
    });

    test("supports project decline reset and project installation", () => {
        const common = ["--host", "claude", "--project", projectRoot, "--slug", "owner-repo"];
        expect(run("status", ...common).stdout.trim()).toBe("missing");
        const declined = run(
            "decline",
            "--host",
            "claude",
            "--scope",
            "project",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        );
        expect(declined.exitCode).toBe(0);
        expect(run("status", ...common).stdout.trim()).toBe("declined-project");
        const reset = run(
            "reset",
            "--host",
            "claude",
            "--scope",
            "project",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        );
        expect(reset.exitCode).toBe(0);
        expect(run("status", ...common).stdout.trim()).toBe("missing");

        const installed = run(
            "install",
            "--host",
            "claude",
            "--scope",
            "project",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        );
        expect(installed.exitCode, installed.stderr).toBe(0);
        expect(installed.stdout).toContain("ROUTING_CREATED project");
        expect(run("status", ...common).stdout.trim()).toBe("project");
    });

    test("supports host-specific global files and global declines", () => {
        const claudeCommon = [
            "--host",
            "claude",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        ];
        const codexCommon = [
            "--host",
            "codex",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        ];
        const declined = run("decline", "--scope", "global", ...claudeCommon);
        expect(declined.exitCode, declined.stderr).toBe(0);
        expect(run("status", ...claudeCommon).stdout.trim()).toBe("declined-global");
        expect(run("status", ...codexCommon).stdout.trim()).toBe("missing");
        expect(run("reset", "--scope", "global", ...claudeCommon).exitCode).toBe(0);

        const codex = run("install", "--scope", "global", ...codexCommon);
        expect(codex.exitCode, codex.stderr).toBe(0);
        expect(codex.stdout).toContain("ROUTING_CREATED global");
        expect(existsSync(join(env.CODEX_HOME!, "AGENTS.md"))).toBe(true);
        expect(run("status", ...codexCommon).stdout.trim()).toBe("global");
    });
});
