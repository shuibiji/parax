#!/usr/bin/env bun
/**
 * @fileoverview 检查宿主全局和项目路由规则，并写入全局路由规则
 */
import {realpathSync} from "node:fs";
import {ALL_HOST_NAMES} from "../hosts";

import {
    routingBlockForHost,
    type RoutingHost,
} from "../lib/platform/skill-routing-rules.ts";
import {
    inspectRoutingInstructions,
    writeRoutingInstructions,
} from "../lib/platform/skill-routing-files.ts";

// 路由命令的闭合参数
type RoutingArgs =
    | {action: "status"; host: RoutingHost; projectRoot: string}
    | {action: "write"; host: RoutingHost};

/**
 * 解析路由命令参数
 * @param argv 命令行参数
 * @returns 闭合参数
 */
function parseArgs(argv: readonly string[]): RoutingArgs {
    const status = argv[0] === "status";
    let index = status ? 1 : 0;
    let host: RoutingHost | null = null;
    let projectRootValue: string | null = null;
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
            if (!ALL_HOST_NAMES.includes(value)) {
                throw new Error("--host requires claude, codex or agy");
            }
            host = value as RoutingHost;
            continue;
        }
        if (status && name === "--project-root") {
            if (projectRootValue !== null) {
                throw new Error("--project-root may be provided only once");
            }
            projectRootValue = value;
            continue;
        }
        throw new Error(`unknown routing argument: ${name}`);
    }
    if (host === null) {
        throw new Error("--host requires claude, codex or agy");
    }
    if (!status) {
        return {action: "write", host};
    }
    if (projectRootValue === null) {
        throw new Error("status requires --project-root");
    }
    return {action: "status", host, projectRoot: realpathSync(projectRootValue)};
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
    const result = writeRoutingInstructions(args.host, routingBlockForHost(args.host));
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
