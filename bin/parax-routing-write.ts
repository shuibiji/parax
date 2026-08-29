#!/usr/bin/env bun
/**
 * @fileoverview 严格检查并写入宿主全局或项目路由规则
 */
import {realpathSync} from "node:fs";

import {
    routingBlockForHost,
    type RoutingHost,
} from "../lib/routing-rules.ts";
import {
    inspectRoutingInstructions,
    writeProjectRoutingInstructions,
    writeRoutingInstructions,
} from "../lib/routing-write.ts";

interface RoutingArgs {
    action: "status" | "write";
    host: RoutingHost;
    scope: "global" | "project";
    projectRoot: string;
}

/**
 * 返回当前项目的物理根目录
 * @returns 项目根目录
 */
function currentProjectRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const root = result.exitCode === 0
        ? result.stdout.toString().trim()
        : process.cwd();
    return realpathSync(root);
}

/**
 * 解析路由命令参数
 * @param argv 命令行参数
 * @returns 闭合参数
 */
function parseArgs(argv: readonly string[]): RoutingArgs {
    let index = 0;
    let action: RoutingArgs["action"] = "write";
    let host: RoutingHost | null = null;
    let scope: RoutingArgs["scope"] = "global";
    let scopeSet = false;
    let projectRootValue: string | null = null;
    if (argv[0] === "status" || argv[0] === "write") {
        action = argv[0];
        index++;
    }
    while (index < argv.length) {
        const name = argv[index++];
        const value = argv[index++];
        if (value === undefined) {
            throw new Error(`${name} requires a value`);
        }
        if (name === "--host") {
            if (host !== null) {
                throw new Error("--host may be provided only once");
            }
            if (value !== "claude" && value !== "codex") {
                throw new Error("--host requires claude or codex");
            }
            host = value;
            continue;
        }
        if (name === "--scope") {
            if (scopeSet) {
                throw new Error("--scope may be provided only once");
            }
            if (value !== "global" && value !== "project") {
                throw new Error("--scope requires global or project");
            }
            scope = value;
            scopeSet = true;
            continue;
        }
        if (name === "--project-root") {
            if (projectRootValue !== null) {
                throw new Error("--project-root may be provided only once");
            }
            projectRootValue = value;
            continue;
        }
        throw new Error(`unknown routing argument: ${name}`);
    }
    if (host === null) {
        throw new Error("--host requires claude or codex");
    }
    if (action === "status" && scopeSet) {
        throw new Error("--scope is valid only for routing writes");
    }
    return {
        action,
        host,
        scope,
        projectRoot: projectRootValue === null
            ? currentProjectRoot()
            : realpathSync(projectRootValue),
    };
}

/**
 * 执行路由规则命令
 */
function main(): void {
    const args = parseArgs(process.argv.slice(2));
    if (args.action === "status") {
        const result = inspectRoutingInstructions(args.host, args.projectRoot);
        process.stdout.write(`${JSON.stringify(result)}\n`);
        if (result.effective === null) {
            process.exitCode = 3;
        }
        return;
    }
    const block = routingBlockForHost(args.host);
    const result = args.scope === "global"
        ? writeRoutingInstructions(args.host, block)
        : writeProjectRoutingInstructions(args.host, args.projectRoot, block);
    process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`routing command failed: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
