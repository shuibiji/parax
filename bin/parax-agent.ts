#!/usr/bin/env bun
/**
 * @fileoverview 选择外审目标、管理咨询指针并输出统一回执
 */
import {execFileSync, spawnSync} from "node:child_process";
import {readFileSync, rmSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {readExternalRoutes, resolveExternalRoute} from "../lib/agents/routes.ts";
import {readAgentCatalog} from "../lib/agents/catalog.ts";
import {AGENT_CHECK_EXIT, AGENT_RUN_STATUS, type AgentName, resolveExternalAgent} from "../lib/agents/driver.ts";
import {agyDriver} from "../lib/agents/agy.ts";
import {claudeDriver} from "../lib/agents/claude.ts";
import {codexDriver} from "../lib/agents/codex.ts";
import {projectStateDir, withParaxDbReadOnly} from "../lib/db";
import {writeJson} from "../lib/file-write.ts";
import {deriveSlug, getConfigValue, paraxStateRoot} from "../lib/config/settings.ts";

const drivers = {agy: agyDriver, claude: claudeDriver, codex: codexDriver};

// CLI 接受的子命令，也是技能散文校验的运行时契约
export const CODEX_SUBCOMMANDS = [
    "probe",
    "detect",
    "run",
    "resume",
] as const;
// 外审入口还支持直接指定模式和清除会话
export const AGENT_SUBCOMMANDS = [...CODEX_SUBCOMMANDS, "preflight", "review", "consult", "reset-session"] as const;
// 单个 Codex 子命令
type CodexSubcommand = (typeof CODEX_SUBCOMMANDS)[number];

// 取值须紧跟选项，提取宿主参数时也要保留这个边界
const VALUE_FLAGS = ["--model", "-m", "--effort", "--base", "--commit"];

// 可恢复会话标识格式
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 各子命令规范化后的参数
type CodexArgs =
    | {cmd: "probe" | "detect"; model?: string; effort?: string; ignoredArgs: string[]}
    | {cmd: "run"; mode: string; effort?: string; model?: string; scope?: string[]; ignoredArgs: string[]}
    | {cmd: "resume"; sessionId: string; effort?: string; model?: string; ignoredArgs: string[]};

// Codex 参数解析的成功或失败结果
type CodexArgvParseResult =
    | {ok: true; value: CodexArgs}
    | {ok: false; error: string; mode?: string};

/**
 * 判断参数是否为文档占位符
 * @param value 待检查的参数值
 * @returns 值是否为占位符
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析 Codex 命令的完整参数
 * @param argv 原始参数序列
 * @param options 解析选项
 * @returns 解析后的参数或错误信息
 */
export function parseCodexArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): CodexArgvParseResult {
    const [rawCommand = "", ...rawArgs] = argv;
    const args: string[] = [];
    const efforts: string[] = [];
    let model: string | undefined;
    let scope: string[] | undefined;
    /**
     * 给参数错误附上已经识别的调用模式
     * @param error 参数诊断
     */
    const invalid = (error: string): CodexArgvParseResult => ({ok: false, error,
        ...(rawCommand === "run" && args[0] ? {mode: args[0]} : {})});
    for (let index = 0; index < rawArgs.length; index++) {
        const flag = rawArgs[index]!;
        if (flag === "--xhigh") {
            efforts.push("xhigh");
        } else if (VALUE_FLAGS.includes(flag) || flag === "--uncommitted") {
            const value = flag === "--uncommitted" ? undefined : rawArgs[++index];
            if (flag !== "--uncommitted" && (!value || value.startsWith("-"))) {
                return invalid(`${flag} requires a value`);
            }
            if (flag === "--model" || flag === "-m") {
                model = value;
            } else if (flag === "--effort") {
                efforts.push(value!);
            } else {
                if (scope) {
                    return invalid("Review scopes are mutually exclusive");
                }
                scope = value ? [flag, value] : [flag];
            }
        } else if (flag.startsWith("-") && !(options.allowPlaceholders && isPlaceholder(flag))) {
            return invalid(`unknown option "${flag}"`);
        } else {
            args.push(flag);
        }
    }
    if (scope && (rawCommand !== "run" || args[0] !== "review")) {
        return invalid("scope flags require run review");
    }
    if (!(CODEX_SUBCOMMANDS as readonly string[]).includes(rawCommand)) {
        return {
            ok: false,
            error: `unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})`,
        };
    }
    const command = rawCommand as CodexSubcommand;
    let positional: string | undefined;
    if (command === "probe") {
        positional = args[0];
    } else if (command !== "detect") {
        positional = args[1];
    }
    if (positional !== undefined) {
        efforts.push(positional);
    }
    const effort = efforts[0];
    if (effort !== undefined && (!effort || /[\s\p{Cc}"'`]/u.test(effort))) {
        return invalid(`invalid reasoning effort "${effort}"`);
    }
    if (efforts.some(value => value !== effort)) {
        return invalid("conflicting reasoning efforts");
    }
    const overrides = {...(model ? {model} : {}), ...(effort ? {effort} : {})};
    if (command === "probe" || command === "detect") {
        return {ok: true, value: {cmd: command, ...overrides, ignoredArgs: command === "probe" ? args.slice(1) : args}};
    }
    if (command === "run") {
        const mode = args[0] ?? "consult";
        return {
            ok: true,
            value: {cmd: command, mode, ...overrides, ...(scope ? {scope} : {}), ignoredArgs: args.slice(2)},
        };
    }
    const sessionId = args[0] ?? "";
    const placeholderAllowed = options.allowPlaceholders && isPlaceholder(sessionId);
    if (!placeholderAllowed && !SESSION_ID_RE.test(sessionId)) {
        return {
            ok: false,
            error: sessionId
                ? `invalid session id "${sessionId}" (expect a UUID from the session file)`
                : "resume requires a session id: bun parax-codex.ts resume <session-id> (prompt on stdin)",
        };
    }
    return {ok: true, value: {cmd: command, sessionId, ...overrides, ignoredArgs: args.slice(2)}};
}

/**
 * 从分支差异和工作区选择评审或咨询
 */
function detect(): number {
    const cwd = process.env.REPO_ROOT || process.cwd();
    /**
     * 在当前仓库执行查询，可选引用缺席时继续选择基线
     * @param args Git 参数
     * @param optional 是否允许退出码一表示未找到引用
     */
    function git(args: string[], optional = false): string {
        const result = spawnSync("git", args, {cwd, encoding: "utf8"});
        if (optional && result.status === 1) {
            return "";
        }
        if (result.status !== 0) {
            throw result.error ?? new Error(result.stderr.trim() || `git ${args.join(" ")} exited ${result.status}`);
        }
        return result.stdout.trim();
    }
    try {
        const requested = process.env.BASE_BRANCH?.trim();
        const preferred = requested || git(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], true)
            .replace(/^refs\/remotes\/origin\//, "");
        const candidates = preferred ? [`refs/remotes/origin/${preferred}`, `refs/heads/${preferred}`] : [];
        if (!requested) {
            candidates.push("refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master");
        }
        const base = candidates.find(ref => git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], true));
        const ancestor = git(["merge-base", base ?? `refs/heads/${requested || "main"}`, "HEAD"]);
        const committed = git(["diff", "--name-only", ancestor, "HEAD", "--"]);
        const working = git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal"]);
        const diffExists = Boolean(committed || working);
        process.stdout.write(JSON.stringify({diff_exists: diffExists, suggested_mode: diffExists ? "review" : "ask"}));
        return 0;
    } catch (error) {
        process.stdout.write(JSON.stringify({reason: `cannot read branch diff: ${(error as Error).message}`}));
        return 1;
    }
}

/**
 * 定位调用和管理咨询会话所用的仓库根目录
 */
function repositoryRoot(): string {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
        cwd: process.env.REPO_ROOT || process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).trim();
}

/**
 * 定位本项目指定外审目标的会话指针
 * @param repoRoot 仓库根目录
 * @param agent 外审目标
 */
function sessionFile(repoRoot: string, agent: AgentName): string {
    return join(projectStateDir(paraxStateRoot(), deriveSlug(repoRoot)), `${agent}-session.json`);
}

/**
 * 保存可恢复的咨询会话标识
 * @param repoRoot 仓库最上层目录
 * @param agent 外审目标
 * @param sessionId 会话标识
 * @returns 是否保存成功
 */
function saveSession(repoRoot: string, agent: AgentName, sessionId: string): boolean {
    try {
        const branch = execFileSync("git", ["branch", "--show-current"], {
            cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
        }).trim() || "HEAD";
        const file = sessionFile(repoRoot, agent);
        const record = {session_id: sessionId, branch, saved_at: new Date().toISOString()};
        writeJson(file, record);
        return true;
    } catch (error) {
        process.stderr.write(`consult session not saved: ${(error as Error).message}\n`);
        return false;
    }
}

/**
 * 单次指定档位时从原始路由区分跟随和无档位模型
 * @param host 发起复核的宿主
 * @param request 本次命令的覆盖参数
 */
function externalRoute(host: string, request?: CodexArgs) {
    if (!request?.effort) {
        return resolveExternalRoute(paraxStateRoot(), host);
    }
    const row = readExternalRoutes(paraxStateRoot()).find(route => route.host === host);
    if (!row) {
        return;
    }
    const noEffort = !request.model && row.model && row.effort === null;
    return {target: row.target, model: row.modelManual ? row.model : undefined, effort: noEffort ? undefined : request.effort};
}

/**
 * 只对目标工具清单中明确无档位的模型省略档位
 * @param agent 本次复核工具
 * @param model 本次指定的模型
 */
function hasNoEffort(agent: AgentName, model: string): boolean {
    const catalog = withParaxDbReadOnly(paraxStateRoot(), (db, version) => version < 3 ? [] : readAgentCatalog(db), "snapshot");
    return catalog?.find(list => list.agent === agent)?.models
        .find(row => row.code.trim().toLowerCase() === model.trim().toLowerCase())?.efforts.length === 0;
}

/**
 * 解析外审入口的宿主、目标和各模式参数
 * @param argv 命令行参数
 * @param options 旧入口和文档占位符选项
 */
export function parseAgentArgv(argv: readonly string[], options: {legacy?: boolean; allowPlaceholders?: boolean} = {}) {
    const {legacy, allowPlaceholders} = options;
    let host = legacy ? "claude" : "";
    const args: string[] = [];
    let target: string | undefined;
    let resume: string | undefined;
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i]!;
        if (legacy || !["--host", "--agent", "--resume"].includes(flag)) {
            args.push(flag);
            continue;
        }
        if (VALUE_FLAGS.includes(args.at(-1) ?? "")) {
            args.push("");
        }
        const value = argv[++i] ?? "";
        if (flag === "--host") {
            host = value;
        } else if (flag === "--agent") {
            target = value;
        } else {
            resume = value;
        }
    }
    const command = args[0] ?? "";
    let mode = command === "resume" ? "consult" : command || "consult";
    if (command === "preflight") {
        args[0] = "probe";
    } else if (command === "consult" && resume !== undefined) {
        args.splice(0, 1, "resume", resume);
    } else if (command === "review" || command === "consult") {
        args.unshift("run");
    }
    const parsed = command === "reset-session" ? {ok: true as const, value: null} : parseCodexArgv(args, options);
    if (parsed.ok && parsed.value?.cmd === "run") {
        mode = parsed.value.mode;
    } else if (!parsed.ok) {
        mode = parsed.mode ?? mode;
    }
    let agent: AgentName;
    try {
        agent = resolveExternalAgent(host, allowPlaceholders && target && isPlaceholder(target) ? undefined : target);
    } catch (error) {
        return {host, target, command, mode, agent: null, ok: false as const, error: (error as Error).message};
    }
    const context = {host, target, command, mode, agent};
    /**
     * 让参数错误沿用本次调用的回执字段
     * @param error 参数诊断
     */
    const invalid = (error: string) => ({...context, ok: false as const, error});
    if (!(AGENT_SUBCOMMANDS as readonly string[]).includes(command)) {
        return invalid(`unknown subcommand (${AGENT_SUBCOMMANDS.join(" | ")})`);
    }
    if (resume !== undefined && command !== "consult") {
        return invalid("--resume requires consult");
    }
    if (command === "reset-session" && args.length > 1) {
        return invalid(`unexpected reset-session argument "${args[1]}"`);
    }
    return {...parsed, ...context};
}

/**
 * 分派外审命令，旧入口沿用原来的探测和差异输出
 * @param argv 命令行参数
 * @param legacy 是否由旧版 Codex 入口调用
 */
export function agentMain(argv: readonly string[], legacy = false): number {
    const parsed = parseAgentArgv(argv, {legacy});
    const {host, target, command, mode} = parsed;
    let agent: AgentName | null = null;
    let model: string | undefined;
    let effort: string | undefined;
    const explicit = process.env.PARAX_CODEX_EXPLICIT === "1";
    /**
     * 补齐未执行原生命令时的回执字段
     * @param fields 本次调用结果
     * @param exit 命令退出码
     */
    function send(fields: Record<string, unknown>, exit = 1): number {
        process.stdout.write(JSON.stringify({host, agent, mode, status: AGENT_RUN_STATUS.UNAVAILABLE,
            agent_text: "", trace: "", tokens: null, session_id: null, session_saved: false, stderr_tail: null,
            malformed_lines: 0, auth_failed: false, exit_code: exit, reason: "ok",
            ...(mode === "preflight" || mode === "probe" ? {model: model ?? null, effort: effort ?? null} : {}), ...fields}));
        return exit;
    }
    /**
     * 按调用模式返回路由或执行异常
     * @param error 捕获的异常
     */
    function fail(error: unknown): number {
        const reason = (error as Error).message;
        if (mode === "preflight" || mode === "probe") {
            const failure = {available: false, exitCode: AGENT_CHECK_EXIT.PROBE_ERROR, reason};
            if (legacy) {
                process.stdout.write(JSON.stringify(failure));
                return failure.exitCode;
            }
            return send(failure, failure.exitCode);
        }
        return send({reason});
    }
    try {
        if (process.env.HOME === "") {
            process.env.HOME = homedir();
        }
        if (legacy && !(CODEX_SUBCOMMANDS as readonly string[]).includes(command)) {
            process.stderr.write(`codex: unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})\n`);
            return 1;
        }
        const disabled = command !== "reset-session" && !explicit && command !== "detect" && !(legacy && command === "probe")
            && getConfigValue("codex_reviews") === "disabled";
        let route;
        try {
            if (!disabled && command !== "detect") {
                route = externalRoute(host, parsed.ok ? parsed.value ?? undefined : undefined);
            }
        } catch (error) {
            // 旧入口的显式咨询已锁定 Codex，配置读取失败时仍可使用本次参数
            if (!legacy || !explicit || mode !== "consult") {
                return fail(error);
            }
            process.stderr.write(`Review routing: ${(error as Error).message}\n`);
        }
        if (parsed.agent === null) {
            return fail(new Error(parsed.error));
        }
        agent = !legacy && target === undefined && route ? resolveExternalAgent(host, route.target) : parsed.agent;
        if (disabled) {
            return send({
                reason: 'codex_reviews disabled; re-enable: bun "${PARAX_ROOT}/bin/parax-config.ts"'
                    + ' set codex_reviews enabled (explicit /codex bypasses)',
            });
        }
        if (!parsed.ok) {
            return send({reason: parsed.error});
        }
        const request = parsed.value;
        if (!request) {
            rmSync(sessionFile(repositoryRoot(), agent), {force: true});
            return send({status: AGENT_RUN_STATUS.OK}, 0);
        }
        if (request.cmd === "detect") {
            return detect();
        }
        const selected = route?.target === agent ? route : undefined;
        model = request.model ?? selected?.model ?? undefined;
        effort = selected ? selected.effort : request.effort;
        if (route && request.model && effort && hasNoEffort(agent, request.model)) {
            effort = undefined;
        }
        const driver = drivers[agent];
        const check = driver.probe();
        if (request.cmd === "probe") {
            if (check.available && explicit && agent === "codex") {
                const probe = codexDriver.probeModel(model);
                Object.assign(check, probe, {reason: [probe.reason, check.reason].filter(Boolean).join("; ")});
            }
            if (legacy) {
                process.stdout.write(JSON.stringify(check));
                return check.exitCode;
            }
            if (check.available) {
                return send({...check, status: AGENT_RUN_STATUS.OK}, 0);
            }
        }
        if (!check.available) {
            const auth = check.exitCode === AGENT_CHECK_EXIT.AUTH_FAILED;
            return send({...check, status: auth ? AGENT_RUN_STATUS.AUTH_FAILED : AGENT_RUN_STATUS.UNAVAILABLE, auth_failed: auth, exit_code: check.exitCode},
                command === "preflight" ? check.exitCode : 1);
        }
        if (check.reason) {
            process.stderr.write(`${check.reason}\n`);
        }
        const timeoutMs = Number(process.env.CODEX_TIMEOUT_MS ?? 300_000);
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            return send({reason: "CODEX_TIMEOUT_MS must be a positive finite number"});
        }
        const repoRoot = repositoryRoot();
        const scope = request.cmd === "run" ? request.scope : undefined;
        const prompt = scope && process.stdin.isTTY ? "" : readFileSync(0, "utf8");
        if (scope && (agent !== "codex" || prompt.trim())) {
            return send({reason: "native Review scope requires Codex and cannot include a prompt"});
        }
        const input = {repoRoot, prompt, timeoutMs, scope, model, effort};
        const result = request.cmd === "resume" ? driver.resume(request.sessionId, input) : driver.run(input);
        const ok = result.status === AGENT_RUN_STATUS.OK;
        const session_saved = ok && explicit && mode === "consult" && process.env.CODEX_SAVE_SESSION === "1"
            && !!result.session_id && SESSION_ID_RE.test(result.session_id) && saveSession(repoRoot, agent, result.session_id);
        if (result.status === AGENT_RUN_STATUS.TIMEOUT) {
            result.reason += `; ${agent} exceeded ${timeoutMs}ms`;
        }
        if (agent === "codex" && result.auth_failed) {
            result.reason += "; check the configured API key or run codex login";
        }
        if (agent === "codex" && result.status === AGENT_RUN_STATUS.FAILED && result.reason.startsWith("incomplete response")) {
            const detail = result.exit_code === 0 ? "missing turn.completed event" : `codex exit ${result.exit_code}; not a timeout`;
            result.reason = result.reason.replace("incomplete response", detail);
        }
        return send({...result, session_saved}, ok ? 0 : 1);
    } catch (error) {
        return fail(error);
    }
}

if (import.meta.main) {
    process.exitCode = agentMain(process.argv.slice(2));
}
