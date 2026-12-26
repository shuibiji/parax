#!/usr/bin/env bun
/**
 * @fileoverview 解析经验管理参数并输出命令结果
 */
import {readFileSync} from "node:fs";
import {assertAbsoluteStateRoot, deriveProjectIdentity} from "../lib/config/settings";
import {
    learningStats, logLearning, removeLearning, searchLearnings, type LearningInput, type LearningType,
} from "../lib/services/learning";

// 支持的经验类型
const LEARNING_TYPES = [
    "pattern",
    "pitfall",
    "preference",
    "architecture",
    "tool",
    "operational",
    "investigation",
] as const;
// 支持的经验来源
const LEARNING_SOURCES = ["observed", "user-stated", "inferred", "cross-model"] as const;
// 写入校验和统计共用命令允许的类型与来源
const LEARNING_VALUES = {types: LEARNING_TYPES, sources: LEARNING_SOURCES};

// CLI 支持的经验管理子命令
export const LEARNING_SUBCOMMANDS = ["log", "remove", "search", "stats"] as const;
// 经验管理子命令类型
type LearningSubcommand = (typeof LEARNING_SUBCOMMANDS)[number];

// 已解析的经验管理参数
type LearningArgs =
    | {cmd: "log" | "remove" | "stats"}
    | {
        cmd: "search";
        limit: number;
        type?: LearningType;
        query: string;
    };

// 经验管理参数解析结果
type LearningArgvParseResult =
    | {ok: true; value: LearningArgs}
    | {ok: false; error: string};

/**
 * 解析经验管理 CLI 参数
 *
 * @param argv 命令参数
 * @returns 成功时返回结构化参数，失败时返回错误信息
 */
export function parseLearningArgv(
    argv: readonly string[],
): LearningArgvParseResult {
    const [rawCmd = "", ...args] = argv;
    if (!(LEARNING_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
        return {ok: false, error: `learning: unknown subcommand (${LEARNING_SUBCOMMANDS.join(" | ")})`};
    }
    const cmd = rawCmd as LearningSubcommand;
    if (cmd === "log" || cmd === "remove") {
        if (args.length > 0) {
            return {
                ok: false,
                error: `learning ${cmd}: unexpected positional argument "${args[0]}" — slug is auto-derived, JSON must come from stdin (printf '%s' '<json>' | ... ${cmd})`,
            };
        }
        return {ok: true, value: {cmd}};
    }
    if (cmd === "stats") {
        if (args.length > 0) {
            return {
                ok: false,
                error: `learning stats: unexpected positional argument "${args[0]}" — slug is auto-derived`,
            };
        }
        return {ok: true, value: {cmd}};
    }
    let limit = 10;
    let type: LearningType | undefined;
    let query = "";
    /**
     * 读取指定旗标后的参数值
     *
     * @param index 旗标在参数数组中的索引
     * @param flag 用于报错的旗标名
     * @returns 参数值或解析错误
     */
    const takeValue = (
        index: number,
        flag: string,
    ): LearningArgvParseResult | string => {
        const value = args[index + 1];
        if (value === undefined || (flag !== "--query" && value.startsWith("--"))) {
            return {ok: false, error: `learning search: ${flag} requires a value`};
        }
        return value;
    };
    for (let index = 0; index < args.length; index++) {
        const token = args[index]!;
        if (token === "--limit" || token === "--type" || token === "--query") {
            const taken = takeValue(index, token);
            if (typeof taken !== "string") {
                return taken;
            }
            index++;
            if (token === "--limit") {
                if (!/^[1-9]\d*$/.test(taken)) {
                    return {ok: false, error: `learning search: illegal --limit "${taken}" (expect a positive integer)`};
                }
                limit = parseInt(taken, 10);
            } else if (token === "--type") {
                if (!(LEARNING_TYPES as readonly string[]).includes(taken)) {
                    return {ok: false, error: `learning: illegal --type "${taken}" (allowed: ${LEARNING_TYPES.join("|")})`};
                }
                type = taken as LearningType;
            } else {
                query = taken;
            }
        } else if (token.startsWith("--")) {
            return {ok: false, error: `learning search: unknown option "${token}"`};
        } else {
            return {
                ok: false,
                error: `learning search: unexpected positional argument "${token}" — slug is auto-derived; only flags allowed`,
            };
        }
    }
    return {
        ok: true,
        value: {
            cmd,
            query,
            limit,
            ...(type === undefined ? {} : {type}),
        },
    };
}

/**
 * 从标准输入读取新增记录或删除身份
 * @param cmd 当前写入命令
 */
function readStdinJsonObject(cmd: "log" | "remove"): Record<string, unknown> {
    const text = readFileSync(0, "utf8").trim();
    if (!text) {
        throw new Error(`learning ${cmd}: empty input — JSON must come from stdin`);
    }
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("learning: invalid JSON");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`learning: ${cmd === "log" ? "record" : "identity"} must be a JSON object`);
    }
    return value as Record<string, unknown>;
}

/**
 * 分派经验管理子命令
 *
 * @param argv 命令参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const parsed = parseLearningArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`${parsed.error}\n`);
        return 1;
    }
    const args = parsed.value;
    try {
        assertAbsoluteStateRoot();
        const {slug, gitRemote} = deriveProjectIdentity();
        switch (args.cmd) {
            case "log":
                logLearning(slug, readStdinJsonObject("log") as LearningInput, LEARNING_VALUES, gitRemote);
                break;
            case "remove": {
                const identity = readStdinJsonObject("remove") as {type: string; key: string};
                process.stdout.write(`REMOVED: ${removeLearning(slug, identity)}\n`);
                break;
            }
            case "stats":
                process.stdout.write(JSON.stringify(learningStats(slug, LEARNING_VALUES)));
                break;
            case "search":
                process.stdout.write(JSON.stringify(searchLearnings(slug, args)));
                break;
        }
        return 0;
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        return 1;
    }
}

/**
 * 运行经验管理 CLI 并设置退出状态
 */
function main(): void {
    process.exitCode = dispatch(process.argv.slice(2));
}

if (import.meta.main) {
    main();
}
