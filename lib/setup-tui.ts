/**
 * @fileoverview 展示 ParaX 安装向导的状态步骤和结果
 */

import {intro, note, outro, spinner} from "@clack/prompts";
import {uiText} from "./ui-locale.ts";

// 宽终端使用的 ParaX 标识
const WIDE_BANNER = [
    "██████╗  █████╗ ██████╗  █████╗ ██╗  ██╗",
    "██╔══██╗██╔══██╗██╔══██╗██╔══██╗╚██╗██╔╝",
    "██████╔╝███████║██████╔╝███████║ ╚███╔╝ ",
    "██╔═══╝ ██╔══██║██╔══██╗██╔══██║ ██╔██╗ ",
    "██║     ██║  ██║██║  ██║██║  ██║██╔╝ ██╗",
    "╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝",
];

// 窄终端使用的 ParaX 标识
const COMPACT_BANNER = "PARAX";

/**
 * 安装状态展示项
 */
export interface SetupStatusItem {
    label: string;
    value: string;
    state: "ready" | "action" | "missing" | "optional";
}

/**
 * 安装向导展示接口
 */
export interface SetupTui {
    readonly active: boolean;
    start(): void;
    setStepTotal(total: number): void;
    status(items: readonly SetupStatusItem[]): void;
    step<T>(label: string, success: string, operation: () => T | Promise<T>): Promise<T>;
    summary(lines: readonly string[]): void;
    finish(message: string): void;
}

/**
 * 为富终端文字添加强调颜色
 * @param value 原始文字
 * @param code ANSI 颜色代码
 * @param enabled 是否启用颜色
 * @returns 终端展示文字
 */
function color(value: string, code: string, enabled: boolean): string {
    return enabled ? `[${code}m${value}[0m` : value;
}

/**
 * 格式化一项安装状态
 * @param item 状态项
 * @param rich 是否启用颜色
 * @returns 单行状态文字
 */
function statusLine(item: SetupStatusItem, rich: boolean): string {
    let marker: string;
    switch (item.state) {
        case "ready":
            marker = color("●", "32", rich);
            break;
        case "action":
            marker = color("●", "36", rich);
            break;
        case "missing":
            marker = color("●", "33", rich);
            break;
        case "optional":
            marker = color("○", "90", rich);
            break;
    }
    return `${marker} ${item.label.padEnd(22)} ${item.value}`;
}

/**
 * 创建安装向导终端界面
 * @param quiet 是否隐藏安装输出
 * @returns 安装向导展示接口
 */
export function createSetupTui(quiet: boolean): SetupTui {
    const active = !quiet && Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const rich = active && process.env.NO_COLOR === undefined;
    let stepTotal = 0;
    let currentStep = 0;
    return {
        active,
        /**
         * 启动安装向导
         */
        start() {
            if (!active) {
                return;
            }
            const banner = (process.stdout.columns ?? 80) >= 52
                ? WIDE_BANNER.join("\n")
                : COMPACT_BANNER;
            process.stdout.write(`${color(banner, "36", rich)}\n\n`);
            intro(uiText("setup.title"));
        },
        /**
         * 设置动态步骤总数
         * @param total 步骤总数
         */
        setStepTotal(total) {
            stepTotal = Math.max(0, total);
            currentStep = 0;
        },
        /**
         * 展示安装状态检查
         * @param items 安装状态项
         */
        status(items) {
            if (!active) {
                return;
            }
            note(items.map((item) => statusLine(item, rich)).join("\n"), uiText("setup.systemCheck"));
        },
        /**
         * 运行并展示一个安装步骤
         * @param label 进行中的步骤说明
         * @param success 成功后的步骤说明
         * @param operation 安装操作
         * @returns 安装操作结果
         */
        async step(label, success, operation) {
            currentStep++;
            if (!active) {
                return await operation();
            }
            const progress = spinner();
            const progressLabel = stepTotal > 0
                ? uiText("setup.stepProgress", {
                    current: String(currentStep),
                    total: String(stepTotal),
                    label,
                })
                : label;
            progress.start(progressLabel);
            try {
                const result = await operation();
                progress.stop(success);
                return result;
            } catch (error) {
                progress.stop(uiText("setup.stepFailed", {label}));
                throw error;
            }
        },
        /**
         * 展示安装结果汇总
         * @param lines 汇总内容
         */
        summary(lines) {
            if (active && lines.length > 0) {
                note(lines.join("\n"), uiText("setup.ready"));
            }
        },
        /**
         * 结束安装向导
         * @param message 结束说明
         */
        finish(message) {
            if (active) {
                outro(message);
            }
        },
    };
}
