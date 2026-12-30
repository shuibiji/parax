/**
 * @fileoverview 调用生产 Codex 适配器并解析真实结果
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";

/**
 * 提取本轮评测使用的模型和供应商路由
 * @param source 当前 Codex 主目录
 * @param override 用户指定的评测模型
 */
export function testRoute(source: string, override?: string) {
    const file = join(source, "config.toml");
    const config = existsSync(file) ? Bun.TOML.parse(readFileSync(file, "utf8")) as Record<string, unknown> : {};
    const provider = config.model_provider as string | undefined;
    const providers = config.model_providers as Record<string, Record<string, unknown> & {env_key?: string; env_http_headers?: Record<string, string>}> | undefined;
    const selected = provider ? providers?.[provider] : undefined;
    const lines: string[] = [];
    /**
     * 以点分键写入选定的路由配置
     * @param key 配置键路径
     * @param value 配置值
     */
    function append(key: string, value: unknown): void {
        if (value && typeof value === "object" && !Array.isArray(value)) {
            for (const [name, child] of Object.entries(value)) {
                append(`${key}.${JSON.stringify(name)}`, child);
            }
        } else if (value !== undefined) {
            lines.push(`${key} = ${JSON.stringify(value)}`);
        }
    }
    append("model", override ?? config.model);
    append("model_reasoning_effort", config.model_reasoning_effort);
    append("model_provider", provider);
    if (provider && selected) {
        for (const key of ["name", "base_url", "wire_api", "env_key", "env_http_headers", "requires_openai_auth", "supports_websockets"]) {
            append(`model_providers.${JSON.stringify(provider)}.${key}`, selected[key]);
        }
    }
    const routeKeys = [...(selected?.env_key ? [selected.env_key] : []), ...Object.values(selected?.env_http_headers ?? {})];
    return {lines, routeKeys};
}

/**
 * 描述隔离的 Codex 主目录
 */
export interface CodexAuth {
    // 子进程主目录
    home: string;
    routeKeys: string[];
    // 固定为主目录下的 Codex 配置目录
    codexHome: string;
    // 仅登录模式需要核对原文件及其链接
    login?: {sourceAuth: string; sourceAuthMtimeMs: number};
}

/**
 * 创建隔离的 Codex 主目录，仅在没有测试密钥时链接登录文件
 * @param prefix 临时目录前缀
 * @param override 纯 Codex 用例指定的评测模型
 * @param tempRoot 本轮夹具的临时目录
 * @returns 隔离目录信息
 */
export function isolatedCodexHome(prefix: string, override?: string,
    tempRoot = process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, "tmp") : tmpdir()): CodexAuth {
    const sourceCodexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
    const {lines, routeKeys} = testRoute(sourceCodexHome, override);
    let login: CodexAuth["login"];
    if (!process.env.CODEX_API_KEY?.trim() && !process.env.OPENAI_API_KEY?.trim()) {
        const sourceAuth = join(sourceCodexHome, "auth.json");
        if (existsSync(sourceAuth)) {
            login = {sourceAuth, sourceAuthMtimeMs: statSync(sourceAuth).mtimeMs};
        } else if (!routeKeys.some((key) => process.env[key]?.trim())) {
            throw new Error(`Codex credentials not found at ${sourceAuth}; run codex login or configure CODEX_API_KEY`);
        }
    }
    mkdirSync(tempRoot, {recursive: true});
    const home = mkdtempSync(join(tempRoot, prefix));
    const codexHome = join(home, ".codex");
    try {
        mkdirSync(codexHome, {recursive: true});
        if (lines.length) {
            writeFileSync(join(codexHome, "config.toml"), lines.join("\n") + "\n", {mode: 0o600});
        }
        if (login) {
            symlinkSync(login.sourceAuth, join(codexHome, "auth.json"));
        }
        return {home, codexHome, routeKeys, login};
    } catch (error) {
        rmSync(home, {recursive: true, force: true});
        throw error;
    }
}

/**
 * Codex 适配器返回的结果字段
 */
export interface CodexResult {
    status?: string;
    agent_text?: string;
    trace?: string;
    session_id?: string | null;
    tokens?: Record<string, number> | null;
    auth_failed?: boolean;
    reason?: string;
}

/**
 * 执行生产 Codex 适配器
 * @param runtimeRoot ParaX 运行时根目录
 * @param cwd 目标仓库目录
 * @param env 环境变量覆盖值
 * @param args 适配器参数
 * @param prompt 标准输入题面
 * @returns Codex 结果
 */
export function runCodexAdapter(
    runtimeRoot: string,
    cwd: string,
    env: Record<string, string>,
    args: string[],
    prompt: string,
): CodexResult {
    const result = spawnSync(
        "bun",
        [join(runtimeRoot, "bin", "parax-agent.ts"), "--host", "claude", "--agent", "codex", ...args],
        {
            cwd,
            input: prompt,
            encoding: "utf8",
            timeout: 360_000,
            env: {
                PARAX_CODEX_EXPLICIT: "1",
                REPO_ROOT: cwd,
                ...env,
            },
        },
    );
    if (result.error || result.signal || result.status !== 0) {
        throw new Error(
            `Codex adapter failed: status=${result.status} signal=${result.signal} error=${result.error?.message ?? ""} ` +
            `stderr=${(result.stderr ?? "").slice(0, 400)} stdout=${(result.stdout ?? "").slice(0, 400)}`,
        );
    }
    if (!result.stdout) {
        throw new Error(
            `Codex adapter produced no JSON; stderr=${(result.stderr ?? "").slice(0, 400)}`,
        );
    }
    return JSON.parse(result.stdout) as CodexResult;
}
