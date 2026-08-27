/**
 * @fileoverview 解析终端界面语言并读取本地化文案
 */

import {readFileSync} from "node:fs";
import {join} from "node:path";

import {paraxStateRoot} from "./project-settings.ts";

// 终端界面支持的语言
export type UiLocale = "en" | "zh-CN";

// 终端界面语言设置
export type UiLocalePreference = UiLocale | "auto";

// 已加载的语言资源
const CATALOGS = new Map<UiLocale, Record<string, string>>();

/**
 * 规范化语言设置
 * @param value 原始语言设置
 * @returns 支持的语言或自动选择标记
 */
function normalizeLocale(value: string | undefined): UiLocalePreference | null {
    const normalized = value?.trim().replace(/_/g, "-").toLowerCase() ?? "";
    if (!normalized) {
        return null;
    }
    if (normalized === "auto") {
        return "auto";
    }
    if (normalized === "zh" || normalized.startsWith("zh-cn") || normalized.startsWith("zh-hans")) {
        return "zh-CN";
    }
    if (normalized === "en" || normalized.startsWith("en-")) {
        return "en";
    }
    return null;
}

/**
 * 读取已保存的界面语言设置
 * @returns 保存值或空值
 */
function storedLocalePreference(): string | undefined {
    try {
        const parsed = JSON.parse(
            readFileSync(join(paraxStateRoot(), "config.json"), "utf8"),
        ) as Record<string, unknown>;
        if (typeof parsed.tui_language === "string") {
            return parsed.tui_language;
        }
        return typeof parsed.ui_language === "string" ? parsed.ui_language : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 按系统环境解析终端界面语言
 * @param env 进程环境变量
 * @returns 系统语言受支持时返回对应语言否则返回英文
 */
export function resolveSystemUiLocale(
    env: NodeJS.ProcessEnv = process.env,
): UiLocale {
    for (const candidate of [env.LC_ALL, env.LC_MESSAGES, env.LANG]) {
        const locale = normalizeLocale(candidate);
        if (locale && locale !== "auto") {
            return locale;
        }
    }
    return "en";
}

/**
 * 判断环境变量是否显式设置界面语言
 * @param env 进程环境变量
 * @returns 是否存在有效的临时语言设置
 */
export function hasUiLocaleOverride(
    env: NodeJS.ProcessEnv = process.env,
): boolean {
    return normalizeLocale(env.PARAX_LANG) !== null;
}

/**
 * 解析当前终端界面语言
 * @param env 进程环境变量
 * @param stored 已保存的语言设置
 * @returns 最终界面语言
 */
export function resolveUiLocale(
    env: NodeJS.ProcessEnv = process.env,
    stored: string | undefined = storedLocalePreference(),
): UiLocale {
    const explicit = normalizeLocale(env.PARAX_LANG);
    if (explicit) {
        return explicit === "auto" ? resolveSystemUiLocale(env) : explicit;
    }
    const configured = normalizeLocale(stored);
    if (configured) {
        return configured === "auto" ? resolveSystemUiLocale(env) : configured;
    }
    return resolveSystemUiLocale(env);
}

/**
 * 读取指定语言资源
 * @param locale 界面语言
 * @returns 文案键值映射
 */
function loadCatalog(locale: UiLocale): Record<string, string> {
    const cached = CATALOGS.get(locale);
    if (cached) {
        return cached;
    }
    const catalog = JSON.parse(
        readFileSync(join(import.meta.dir, "..", "locales", `${locale}.json`), "utf8"),
    ) as Record<string, string>;
    CATALOGS.set(locale, catalog);
    return catalog;
}

/**
 * 读取并插值一条终端界面文案
 * @param key 文案键
 * @param values 插值字段
 * @param locale 界面语言
 * @returns 本地化文案
 */
export function uiText(
    key: string,
    values: Readonly<Record<string, string>> = {},
    locale: UiLocale = resolveUiLocale(),
): string {
    const fallback = loadCatalog("en");
    const template = loadCatalog(locale)[key] ?? fallback[key] ?? key;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => values[name] ?? match);
}
