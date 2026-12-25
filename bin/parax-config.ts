#!/usr/bin/env bun
/**
 * @fileoverview 解析配置命令并启动终端交互菜单
 */
import {readFileSync} from "node:fs";

import {prepareAgentCatalog, previewAgentCatalog, type ModelChange} from "../lib/agents/catalog.ts";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, type AgentName} from "../lib/agents/driver.ts";
import type {ConfigMenuApi, ExternalRouteChoice} from "../lib/config/menu.ts";
import {
    getConfigValue, isKnownKey, paraxStateRoot, publicKey, readMaxConcurrency, readProjectCarefulPatterns,
    readUserConfig, validatedSettings, validateSet, writeProjectCarefulPatterns,
} from "../lib/config/settings.ts";
import {
    applyConfigChanges, configProjectSlug, configSnapshot, externalRouteChoices, externalRouteSummary, localTools,
    resolveDefaults, resolveList, saveChanges, storedCatalog,
} from "../lib/config/store.ts";

/**
 * 仅在终端编辑时加载配置菜单
 */
const loadConfigMenu = () => import("../lib/config/menu.ts");

// CLI 接受的配置子命令
export const CONFIG_SUBCOMMANDS = [
    "get",
    "set",
    "reset",
    "list",
    "defaults",
    "is-set",
    "careful-patterns",
    "show",
    "review",
    "model",
    "refresh",
    "concurrency",
] as const;
// 配置命令帮助文本
const CONFIG_USAGE = [
    `Usage: parax config [${CONFIG_SUBCOMMANDS.join("|")}] [arguments]`,
    "",
    "  parax config                         interactive editor (TTY only)",
    "  parax config list                    show effective values and sources",
    "  parax config defaults                show implicit defaults",
    "  parax config get <key>               print an effective value",
    "  parax config set <key> <value>       store an explicit value",
    "  parax config reset <key>             remove the explicit value",
    "  parax config is-set <key>            report whether a value is explicit",
    "  parax config careful-patterns <get|set|clear> <--project|--global>  set reads stdin",
    "  parax config show [--agent H] [--json]",
    "  parax config review H --reset | H T [M [E]] | H T --effort E",
    "  parax config model add T M | model remove T M",
    "  parax config refresh [H|all]",
    "  parax config concurrency [N]",
].join("\n");
// 配置子命令
type ConfigSubcommand = (typeof CONFIG_SUBCOMMANDS)[number];

// 已解析的配置命令参数
type ConfigArgs =
    | {cmd: "show"; agent?: AgentName; json: boolean; ignoredArgs: string[]}
    | {cmd: "review"; choice: ExternalRouteChoice; ignoredArgs: string[]}
    | {cmd: "model"; model: ModelChange; ignoredArgs: string[]}
    | {cmd: "refresh"; scope: AgentName | "all"; ignoredArgs: string[]}
    | {cmd: "concurrency"; limit?: number; ignoredArgs: string[]}
    | {cmd: "careful-patterns"; action: "get" | "set" | "clear"; scope: "--global" | "--project"; ignoredArgs: string[]}
    | {cmd: "get" | "is-set" | "reset"; key: string; ignoredArgs: string[]}
    | {cmd: "set"; key: string; value: string; ignoredArgs: string[]}
    | {cmd: "list" | "defaults"; ignoredArgs: string[]};

// 通用命令参数解析结果
type ArgvParseResult<T> =
    | {ok: true; value: T}
    | {ok: false; error: string};

/**
 * 判断文本是否为配置子命令
 *
 * @param command 待检查文本
 * @returns 文本是否属于子命令闭集
 */
function isSubcommand(command: string): command is ConfigSubcommand {
    return (CONFIG_SUBCOMMANDS as readonly string[]).includes(command);
}

/**
 * 判断文本是否是文档中的参数占位符
 *
 * @param value 待检查文本
 * @returns 文本是否含占位符语法
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析配置命令的完整参数
 *
 * @param argv 命令行参数
 * @param options 占位符解析选项
 * @returns 解析后的子命令参数或错误
 */
export function parseConfigArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): ArgvParseResult<ConfigArgs> {
    const [rawCommand = "", ...args] = argv;
    if (!isSubcommand(rawCommand)) {
        return {
            ok: false,
            error: `unknown subcommand (${CONFIG_SUBCOMMANDS.join(" | ")})`,
        };
    }
    const placeholder = options.allowPlaceholders && args.length === 1 && args[0] === "$@";
    /**
     * 只接受已登记的工具名
     * @param value 命令行传入的宿主或复核目标
     */
    const agentName = (value?: string) => AGENT_NAMES.find(agent => agent === value);
    if (rawCommand === "show") {
        let agent: AgentName | undefined;
        let json = false;
        for (let i = 0; !placeholder && i < args.length; i++) {
            if (args[i] === "--json" && !json) {
                json = true;
            } else if (args[i] === "--agent" && !agent) {
                const name = args[++i];
                agent = options.allowPlaceholders && name === "<H>" ? "claude" : agentName(name);
                if (!agent) {
                    return {ok: false, error: "expected --agent <claude|codex|agy>"};
                }
            } else {
                return {ok: false, error: "expected show [--agent H] [--json]"};
            }
        }
        return {ok: true, value: {cmd: rawCommand, agent, json, ignoredArgs: []}};
    }
    if (rawCommand === "concurrency") {
        const limit = placeholder || (options.allowPlaceholders && args[0] === "<N>") ? undefined : args[0];
        if (args.length > 1 || (limit !== undefined && !/^[1-9]\d*$/.test(limit))) {
            return {ok: false, error: "expected concurrency [positive integer]"};
        }
        return {ok: true, value: {cmd: rawCommand, limit: limit === undefined ? undefined : Number(limit), ignoredArgs: []}};
    }
    if (rawCommand === "refresh") {
        const scope = placeholder || args[0] === undefined || args[0] === "all" || (options.allowPlaceholders && args[0] === "<H>")
            ? "all" : agentName(args[0]);
        if (!scope || args.length > 1) {
            return {ok: false, error: "expected refresh [claude|codex|agy|all]"};
        }
        return {ok: true, value: {cmd: rawCommand, scope, ignoredArgs: []}};
    }
    if (rawCommand === "model") {
        const [action, target, code] = placeholder ? ["add", "claude", "<M>"] : args;
        const agent = agentName(target);
        if ((!placeholder && args.length !== 3) || (action !== "add" && action !== "remove") || !agent
            || !code?.trim() || code.trim().startsWith("-")) {
            return {ok: false, error: "expected model <add|remove> <claude|codex|agy> <code>"};
        }
        return {ok: true, value: {cmd: rawCommand, model: {action, agent, code: code.trim()}, ignoredArgs: []}};
    }
    if (rawCommand === "review") {
        const [h, t, model, effort] = placeholder ? ["<H>", "<T>"] : args;
        const host = options.allowPlaceholders && h === "<H>" ? AGENT_NAMES.find(name => name !== t) : agentName(h);
        const target = host && (t === "--reset" || (options.allowPlaceholders && t === "<T>"))
            ? DEFAULT_EXTERNAL_AGENT[host] : agentName(t);
        const effortOnly = model === "--effort";
        if (!host || !target || target === host || args.length > 4 || (t === "--reset" && args.length !== 2)
            || (effortOnly && !effort) || (effort && /[\s\p{Cc}"'`]/u.test(effort))
            || args.slice(2).some((arg, index) => !arg.trim() || (arg.trim().startsWith("-") && !(index === 0 && effortOnly)))) {
            return {ok: false, error: "expected review H --reset | H T [M [E]] | H T --effort E (distinct agents)"};
        }
        return {ok: true, value: {cmd: rawCommand, choice: {host, target, model: effortOnly ? undefined : model, effort}, ignoredArgs: []}};
    }
    if (rawCommand === "careful-patterns") {
        const [action, scope] = args;
        if (args.length !== 2 || (action !== "get" && action !== "set" && action !== "clear")
            || (scope !== "--global" && scope !== "--project")) {
            return {ok: false, error: "expected careful-patterns <get|set|clear> <--project|--global>"};
        }
        return {ok: true, value: {cmd: rawCommand, action, scope, ignoredArgs: []}};
    }
    if (rawCommand === "list" || rawCommand === "defaults") {
        return {
            ok: true,
            value: {
                cmd: rawCommand,
                ignoredArgs: args,
            },
        };
    }
    const key = args[0] ?? "";
    if (!(options.allowPlaceholders && isPlaceholder(key)) && !isKnownKey(key)) {
        return {
            ok: false,
            error: `unknown key "${key}"`,
        };
    }
    if (rawCommand === "get" || rawCommand === "is-set" || rawCommand === "reset") {
        return {
            ok: true,
            value: {
                cmd: rawCommand,
                key,
                ignoredArgs: args.slice(1),
            },
        };
    }
    const value = args[1] ?? "";
    const placeholderAllowed = options.allowPlaceholders
        && (isPlaceholder(key) || isPlaceholder(value));
    if (!placeholderAllowed) {
        const error = validateSet(key, value);
        if (error) {
            return {ok: false, error};
        }
    }
    return {
        ok: true,
        value: {
            cmd: rawCommand,
            key,
            value,
            ignoredArgs: args.slice(2),
        },
    };
}

/**
 * 列出工具的实时版本和清单推荐项
 * @param tools 本次查询的工具
 * @param compact 终端概览只列安装状态和版本
 */
function toolSummary(tools: ReturnType<typeof localTools>["tools"], compact = false) {
    return tools.map(tool => [
        `${tool.agent}: ${tool.error ?? tool.version ?? "not installed"}`,
        ...(compact ? [] : tool.models).map(model => {
            const levels = model.efforts.map(level => level.effort + (level.recommended ? " (recommended)" : ""));
            return `  ${model.code}${model.recommended ? " (recommended)" : ""} [${model.source}]: ${levels.join(", ") || (model.effort_fixed ? "fixed" : "unknown")}`;
        }),
    ].join("\n")).join("\n");
}

/**
 * 展示配置快照并一次保存终端确认的全部选择
 * @param api 可注入的终端提示接口
 * @param env 配置和工具的运行环境
 * @param cwd 项目工作目录
 */
export async function editConfig(api?: ConfigMenuApi, env = process.env, cwd = process.cwd()) {
    const {runConfigMenu, showCatalogRefresh} = await loadConfigMenu();
    const root = paraxStateRoot(env);
    const {tools, catalogs} = localTools(root, undefined, env);
    const batch = await runConfigMenu({
        ...configSnapshot(cwd, env), tools: toolSummary(tools, true), catalogs, externalRouteSummary,
        branches: async () => (await import("../lib/safety/branch-guard.ts")).localBranches(cwd, env),
        seed: () => prepareAgentCatalog(undefined, catalogs, env),
        /**
         * 用同一份候选预览并提交刷新
         * @param scope 刷新的工具范围
         */
        async refresh(scope) {
            const candidates = await prepareAgentCatalog(scope, catalogs, env);
            return {candidates, preview: previewAgentCatalog(root, candidates)};
        },
    }, api);
    if (batch) {
        const result = applyConfigChanges(batch.changes, env, batch);
        if (result) {
            showCatalogRefresh(result, new Map(batch.reviews.map(row => [row.host, externalRouteSummary(row)])), api);
        }
        process.stdout.write("Saved configuration\n");
    }
}

/**
 * 执行一个配置子命令
 *
 * @param argv 命令行参数
 * @returns 进程退出码
 */
async function dispatch(argv: readonly string[]): Promise<number> {
    const parsed = parseConfigArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`config: ${parsed.error}\n`);
        return 1;
    }
    const args = parsed.value;
    switch (args.cmd) {
        case "show": {
            const root = paraxStateRoot();
            const {tools} = localTools(root, args.agent);
            const reviews = externalRouteChoices(root, args.agent);
            const settings = resolveList(validatedSettings(readUserConfig()).stored);
            const concurrency = readMaxConcurrency(root);
            if (args.json) {
                console.log(JSON.stringify({
                    tools,
                    reviews: reviews.map(row => ({
                        ...row,
                        model: row.model ? {manual: row.model} : "follow",
                        effort: row.effort ? {manual: row.effort} : "follow",
                    })),
                    settings,
                    concurrency,
                }));
            } else {
                console.log([
                    "Local tools", toolSummary(tools),
                    "Cross-host review", ...reviews.map(externalRouteSummary),
                    "Global settings", ...settings.map(row => `${row.key}: ${row.value} (${row.source})`),
                    `Concurrency: ${concurrency}`,
                ].join("\n"));
            }
            return 0;
        }
        case "review": {
            const catalogs = await prepareAgentCatalog(undefined, storedCatalog(paraxStateRoot()));
            saveChanges([], process.env, {reviews: [args.choice], catalogs});
            return 0;
        }
        case "model": {
            saveChanges([], process.env, {model: args.model});
            return 0;
        }
        case "refresh": {
            const catalogs = await prepareAgentCatalog(args.scope, []);
            console.log(JSON.stringify(saveChanges([], process.env, {refresh: args.scope, catalogs})));
            return 0;
        }
        case "concurrency": {
            if (args.limit === undefined) {
                process.stdout.write(String(readMaxConcurrency(paraxStateRoot())));
            } else {
                saveChanges([], process.env, {concurrency: args.limit});
            }
            return 0;
        }
        case "careful-patterns": {
            const slug = args.scope === "--project" ? configProjectSlug(process.cwd(), process.env) : null;
            if (args.action === "get") {
                process.stdout.write(slug ? readProjectCarefulPatterns(slug) : readUserConfig()?.careful_patterns ?? "");
                return 0;
            }
            const text = args.action === "set" ? readFileSync(0, "utf8") : "";
            if (slug) {
                writeProjectCarefulPatterns(slug, text, process.env, process.cwd());
            } else {
                saveChanges([], process.env, {globalPatterns: text});
            }
            return 0;
        }
        case "get": {
            process.stdout.write(getConfigValue(args.key)!);
            return 0;
        }
        case "set": {
            saveChanges([{action: "set", key: args.key, value: args.value}]);
            return 0;
        }
        case "reset": {
            saveChanges([{action: "reset", key: args.key}]);
            return 0;
        }
        case "list": {
            process.stdout.write(JSON.stringify(resolveList(validatedSettings(readUserConfig()).stored)));
            return 0;
        }
        case "defaults": {
            process.stdout.write(JSON.stringify(resolveDefaults()));
            return 0;
        }
        case "is-set": {
            const isSet = validatedSettings(readUserConfig()).stored[publicKey(args.key)] !== undefined;
            process.stdout.write(isSet ? "true" : "false");
            return 0;
        }
    }
}

/**
 * 执行配置命令或交互配置入口
 *
 * @returns 配置流程完成后的 Promise
 */
async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
        process.stdout.write(`${CONFIG_USAGE}\n`);
        return;
    }
    if (argv.length > 0) {
        process.exitCode = await dispatch(argv);
        return;
    }

    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        process.stderr.write(
            "parax config: no interactive terminal; use parax config "
            + "list|get|set|reset|defaults|is-set|careful-patterns|show|review|model|refresh|concurrency\n",
        );
        process.exitCode = 1;
        return;
    }

    await editConfig();
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message.replace(/[\r\n]+/g, " ")}\n`);
        process.exitCode = 1;
    }
}
