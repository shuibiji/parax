#!/usr/bin/env bun
/**
 * @fileoverview 管理本机与共享协作产物范围
 */

import {existsSync} from "node:fs";
import {resolve} from "node:path";

import {
    artifactMigrationEntries,
    copyArtifactMigration,
    removeMigratedSources,
} from "../lib/artifact-migration.ts";
import {
    ARTIFACT_SCOPES,
    collaborationPaths,
    resolveArtifactScope,
    sharedProjectConfigPath,
    writeLocalProjectSettings,
    writeSharedProjectSettings,
    type ArtifactScope,
} from "../lib/project-settings.ts";
import {deriveSlug} from "./parax-slug.ts";

// 支持的协作产物操作
const ACTIONS = ["status", "set"] as const;
type ArtifactAction = (typeof ACTIONS)[number];

/**
 * 协作产物命令参数
 */
interface ArtifactArgs {
    action: ArtifactAction;
    scope?: ArtifactScope;
    migrate: boolean;
    projectRoot: string;
    slug: string;
}

// 协作产物命令帮助文本
const USAGE = [
    "Usage: parax artifacts <status|set> [options]",
    "",
    "  status [--project <path>] [--slug <slug>]",
    "  set --scope <local|shared> [--migrate] [--project <path>] [--slug <slug>]",
].join("\n");

/**
 * 返回当前 Git 仓库根目录
 * @returns 仓库根目录或当前目录
 */
function defaultProjectRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0
        ? resolve(result.stdout.toString().trim())
        : resolve(process.cwd());
}

/**
 * 解析协作产物命令参数
 * @param argv 命令参数
 * @returns 已校验参数
 */
export function parseArtifactArgv(argv: readonly string[]): ArtifactArgs {
    const [rawAction = "", ...rest] = argv;
    if (!(ACTIONS as readonly string[]).includes(rawAction)) {
        throw new Error(`unknown artifacts action "${rawAction}"`);
    }
    const values = new Map<string, string>();
    let migrate = false;
    for (let index = 0; index < rest.length; index++) {
        const flag = rest[index]!;
        if (flag === "--migrate") {
            if (migrate) {
                throw new Error("duplicate artifacts option --migrate");
            }
            migrate = true;
            continue;
        }
        if (!["--scope", "--project", "--slug"].includes(flag)) {
            throw new Error(`invalid artifacts option "${flag}"`);
        }
        const value = rest[++index];
        if (!value || value.startsWith("--")) {
            throw new Error(`${flag} requires a value`);
        }
        if (values.has(flag)) {
            throw new Error(`duplicate artifacts option "${flag}"`);
        }
        values.set(flag, value);
    }
    const action = rawAction as ArtifactAction;
    const rawScope = values.get("--scope");
    if (action === "status" && (rawScope !== undefined || migrate)) {
        throw new Error("status does not accept --scope or --migrate");
    }
    if (action === "set" && !(ARTIFACT_SCOPES as readonly string[]).includes(rawScope ?? "")) {
        throw new Error("set requires --scope local or shared");
    }
    return {
        action,
        ...(rawScope ? {scope: rawScope as ArtifactScope} : {}),
        migrate,
        projectRoot: resolve(values.get("--project") ?? defaultProjectRoot()),
        slug: values.get("--slug") ?? deriveSlug(),
    };
}

/**
 * 写入目标产物范围设置
 * @param args 命令参数
 * @param scope 目标产物范围
 * @returns 配置是否变化
 */
function writeScope(args: ArtifactArgs, scope: ArtifactScope): boolean {
    if (scope === "shared") {
        return writeSharedProjectSettings(args.projectRoot, {artifact_scope: scope}).changed;
    }
    const local = writeLocalProjectSettings(args.slug, {artifact_scope: scope}).changed;
    const sharedPath = sharedProjectConfigPath(args.projectRoot);
    let shared = false;
    if (existsSync(sharedPath)) {
        shared = writeSharedProjectSettings(args.projectRoot, {artifact_scope: scope}).changed;
    }
    return local || shared;
}

/**
 * 执行协作产物命令
 * @param args 已解析参数
 * @returns 进程退出码
 */
function dispatch(args: ArtifactArgs): number {
    const current = resolveArtifactScope(args.projectRoot, args.slug);
    if (args.action === "status") {
        const paths = collaborationPaths(args.projectRoot, args.slug, current);
        process.stdout.write(`${JSON.stringify({scope: current, ...paths})}\n`);
        return 0;
    }
    const target = args.scope!;
    let migrated = 0;
    let entries: ReturnType<typeof artifactMigrationEntries> = [];
    if (args.migrate) {
        const sourceScope: ArtifactScope = target === "shared" ? "local" : "shared";
        const sourcePaths = collaborationPaths(args.projectRoot, args.slug, sourceScope);
        const targetPaths = collaborationPaths(args.projectRoot, args.slug, target);
        entries = artifactMigrationEntries(sourcePaths, targetPaths);
        const result = copyArtifactMigration(entries);
        migrated = result.copied + result.present;
    }
    const configChanged = writeScope(args, target);
    if (args.migrate) {
        removeMigratedSources(entries);
    }
    let status: "MIGRATED" | "UPDATED" | "UNCHANGED";
    if (migrated > 0) {
        status = "MIGRATED";
    } else if (configChanged || current !== target) {
        status = "UPDATED";
    } else {
        status = "UNCHANGED";
    }
    process.stdout.write(`ARTIFACTS_${status} ${target}\n`);
    return 0;
}

/**
 * 执行协作产物命令入口
 */
function main(): void {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
        process.stdout.write(`${USAGE}\n`);
        return;
    }
    try {
        process.exitCode = dispatch(parseArtifactArgv(argv));
    } catch (error) {
        process.stderr.write(`artifacts: ${(error as Error).message}\n${USAGE}\n`);
        process.exitCode = 2;
    }
}

if (import.meta.main) {
    main();
}
