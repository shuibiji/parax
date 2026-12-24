/**
 * @fileoverview 检查并安装 ParaX 使用的 Chromium
 */

import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {existsSync} from "node:fs";

import {chromium} from "playwright";

import {BROWSER_LAUNCH_ENV} from "./browser-state.ts";

/**
 * 浏览器能力状态
 */
export interface BrowserCapabilityStatus {
    available: boolean;
    reason: string;
}

/**
 * Chromium 启动检查结果
 */
export interface BrowserChromiumProbeResult {
    ok: boolean;
    error: string;
}

/**
 * 浏览器路径解析所需的操作
 */
export interface BrowserExecutableResolverOptions {
    env?: Readonly<NodeJS.ProcessEnv>;
    managedExecutablePath?: string;
    executableExists?: (path: string) => boolean;
    which?: (command: string) => string | null;
}

// 可由 Playwright 驱动的系统浏览器命令
const SYSTEM_CHROMIUM_COMMANDS = [
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
] as const;

/**
 * 解析 Playwright 应使用的 Chromium 可执行文件
 * @param options 环境变量和可替换的路径检查操作
 * @returns 按优先级找到的浏览器路径或空值
 */
export function resolveBrowserExecutablePath(
    options: BrowserExecutableResolverOptions = {},
): string | undefined {
    const env = options.env ?? process.env;
    const explicit = env[BROWSER_LAUNCH_ENV.EXECUTABLE_PATH]?.trim();
    if (explicit) {
        return explicit;
    }

    const managedPath = options.managedExecutablePath ?? chromium.executablePath();
    const executableExists = options.executableExists ?? existsSync;
    if (managedPath && executableExists(managedPath)) {
        return managedPath;
    }

    const which = options.which ?? Bun.which;
    for (const command of SYSTEM_CHROMIUM_COMMANDS) {
        const path = which(command);
        if (path) {
            return path;
        }
    }
    return undefined;
}

/**
 * 检查运行时中的 Chromium 并保留启动错误
 * @param runtimeRoot ParaX 运行时目录
 * @param env 浏览器启动环境
 * @returns Chromium 启动结果
 */
export function probeBrowserChromiumDetailed(
    runtimeRoot: string,
    env: NodeJS.ProcessEnv = process.env,
): BrowserChromiumProbeResult {
    const script = process.platform === "win32"
        ? `const {chromium}=require('playwright');(async()=>{const executablePath=process.env.${BROWSER_LAUNCH_ENV.EXECUTABLE_PATH};const browser=await chromium.launch(executablePath?{executablePath}:{});await browser.close()})().catch((error)=>{console.error(error?.stack||String(error));process.exit(1)})`
        : `import {chromium} from 'playwright'; const executablePath=process.env.${BROWSER_LAUNCH_ENV.EXECUTABLE_PATH}; const browser = await chromium.launch(executablePath?{executablePath}:{}); await browser.close();`;
    const executable = process.platform === "win32" ? "node" : process.execPath;
    const executablePath = resolveBrowserExecutablePath({env});
    const launchEnv = executablePath
        ? {...env, [BROWSER_LAUNCH_ENV.EXECUTABLE_PATH]: executablePath}
        : env;
    const result = spawnSync(executable, [process.platform === "win32" ? "-e" : "--eval", script], {
        cwd: runtimeRoot,
        env: launchEnv,
        stdio: ["ignore", "ignore", "pipe"],
        timeout: 30_000,
    });
    if (result.status === 0) {
        return {ok: true, error: ""};
    }
    const stderr = result.stderr?.toString().trim() ?? "";
    const error = stderr
        || result.error?.message
        || (result.signal ? `Chromium probe terminated by ${result.signal}` : `Chromium probe exited ${result.status ?? "unknown"}`);
    return {ok: false, error};
}

/**
 * 检查浏览器能力是否可用
 * @param runtimeRoot ParaX 运行时目录
 * @param env 浏览器启动环境
 * @returns 可供所有调用方消费的能力状态
 */
export function probeBrowserCapability(
    runtimeRoot: string,
    env: NodeJS.ProcessEnv = process.env,
): BrowserCapabilityStatus {
    if (env[BROWSER_LAUNCH_ENV.CDP_ENDPOINT]) {
        return {available: true, reason: "configured CDP endpoint"};
    }
    const probe = probeBrowserChromiumDetailed(runtimeRoot, env);
    return probe.ok
        ? {available: true, reason: "Playwright Chromium launch verified"}
        : {
            available: false,
            reason: "Playwright Chromium is not installed or could not be launched",
        };
}

/**
 * 安装运行时使用的 Playwright Chromium
 * @param runtimeRoot ParaX 运行时目录
 */
function installBrowserChromium(runtimeRoot: string): void {
    const result = spawnSync(process.execPath, [join(runtimeRoot, "node_modules", "playwright", "cli.js"), "install", "chromium"], {
        cwd: runtimeRoot,
        encoding: "utf8",
        stdio: ["ignore", "ignore", "pipe"],
        timeout: 300_000,
    });
    if (result.status !== 0) {
        const reason = result.stderr?.trim() || result.error?.message || result.signal || `exit ${result.status}`;
        throw new Error(`Playwright Chromium install failed: ${reason}`);
    }
}

/**
 * 探测 Chromium，缺失时安装并验证启动结果
 * @param runtimeRoot ParaX 运行时目录
 */
export function ensureBrowserChromium(runtimeRoot: string): string {
    if (probeBrowserChromiumDetailed(runtimeRoot).ok) {
        return "ready";
    }
    installBrowserChromium(runtimeRoot);
    const probe = probeBrowserChromiumDetailed(runtimeRoot);
    if (!probe.ok) {
        throw new Error(`Playwright Chromium was installed but could not be launched: ${probe.error}`);
    }
    return "installed and verified";
}
