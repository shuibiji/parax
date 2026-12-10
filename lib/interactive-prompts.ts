/**
 * @fileoverview 提供公共配置编辑器使用的终端交互提示
 */

import {
    cancel as cancelPrompt,
    confirm,
    isCancel,
    multiselect,
    note,
    select,
} from "@clack/prompts";

/**
 * 选择提示选项
 */
interface SelectOptions {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValue?: string;
}

/**
 * 多选提示选项
 */
interface MultiselectOptions {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValues?: string[];
    required?: boolean;
}

/**
 * 确认提示选项
 */
interface ConfirmOptions {
    message: string;
    initialValue?: boolean;
}

/**
 * 可替换的终端提示接口
 */
interface PromptApi {
    select(options: SelectOptions): Promise<unknown>;
    multiselect(options: MultiselectOptions): Promise<unknown>;
    confirm(options: ConfirmOptions): Promise<unknown>;
    note(message: string, title?: string): void;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
}

// 生产环境使用的终端提示实现
const DEFAULT_PROMPT_API: PromptApi = {
    /**
     * 显示单选提示
     * @param options 单选提示选项
     * @returns 用户选择结果
     */
    select(options) {
        return select(options);
    },
    /**
     * 显示多选提示
     * @param options 多选提示选项
     * @returns 用户选择结果
     */
    multiselect(options) {
        return multiselect(options);
    },
    /**
     * 显示确认提示
     * @param options 确认提示选项
     * @returns 用户确认结果
     */
    confirm(options) {
        return confirm(options);
    },
    /**
     * 显示只读说明块
     * @param message 说明内容
     * @param title 说明标题
     */
    note(message, title) {
        note(message, title);
    },
    /**
     * 判断提示结果是否为取消标记
     * @param value 提示结果
     * @returns 是否已取消
     */
    isCancel(value) {
        return isCancel(value);
    },
    /**
     * 显示取消说明
     * @param message 取消说明
     */
    cancel(message) {
        cancelPrompt(message);
    },
};

/**
 * 单个可交互配置项
 */
export interface InteractiveConfigSpec {
    key: string;
    label: string;
    current: string;
    defaultValue: string;
    source: "set" | "default";
    values: readonly string[];
}

/**
 * 返回配置值的展示名称
 * @param value 配置值
 * @returns 展示名称
 */
function configValueLabel(value: string): string {
    switch (value) {
        case "true":
            return "On";
        case "false":
            return "Off";
        case "enabled":
            return "Enabled";
        case "disabled":
            return "Disabled";
        case "ask":
            return "Ask each time";
        case "smart":
            return "Smart suggestions";
        default:
            return value;
    }
}

/**
 * 返回配置值的当前和默认状态提示
 * @param spec 配置项
 * @param value 配置值
 * @returns 状态提示或空值
 */
function valueHint(spec: InteractiveConfigSpec, value: string): string | undefined {
    const hints = [];
    if (value === spec.current) {
        hints.push("current");
    }
    if (value === spec.defaultValue) {
        hints.push("recommended default");
    }
    return hints.length > 0 ? hints.join(", ") : undefined;
}

/**
 * 交互配置变更
 */
export type InteractiveConfigChange =
    | {key: string; label: string; action: "set"; value: string; previous: string}
    | {key: string; label: string; action: "reset"; previous: string};

/**
 * 生成配置项当前值和来源提示
 * @param spec 配置项
 * @returns 当前值和来源
 */
function configSpecHint(spec: InteractiveConfigSpec): string {
    return `${configValueLabel(spec.current)} · ${spec.source === "set" ? "custom" : "default"}`;
}

// 单项取消会终止整批编辑
const CANCELLED = Symbol("cancelled");

/**
 * 询问枚举配置的新值
 * @param spec 配置项
 * @param api 终端提示接口
 * @returns 配置变更、保持原值的空值或取消标记
 */
async function promptForEnumConfigChange(
    spec: InteractiveConfigSpec,
    api: PromptApi,
): Promise<InteractiveConfigChange | null | typeof CANCELLED> {
    const selected = await api.select({
        message: spec.label,
        options: [
            ...spec.values.map((value) => ({
                value,
                label: configValueLabel(value),
                hint: valueHint(spec, value),
            })),
            ...(spec.source === "set"
                ? [{
                    value: "__reset__",
                    label: "Reset to default",
                    hint: configValueLabel(spec.defaultValue),
                }]
                : []),
        ],
        initialValue: spec.current,
    });
    if (api.isCancel(selected)) {
        return CANCELLED;
    }
    if (selected === "__reset__") {
        return {key: spec.key, label: spec.label, action: "reset", previous: spec.current};
    }
    if (typeof selected !== "string" || !spec.values.includes(selected)) {
        throw new Error(`invalid value for ${spec.key}`);
    }
    return selected === spec.current
        ? null
        : {key: spec.key, label: spec.label, action: "set", value: selected, previous: spec.current};
}

/**
 * 格式化配置变更预览
 * @param change 配置变更
 * @param specs 配置项
 * @returns 单行变更说明
 */
function configChangeLine(
    change: InteractiveConfigChange,
    specs: readonly InteractiveConfigSpec[],
): string {
    const spec = specs.find(({key}) => key === change.key)!;
    const next = change.action === "reset"
        ? `${configValueLabel(spec.defaultValue)} · default`
        : configValueLabel(change.value);
    return `${change.label}: ${configValueLabel(change.previous)} → ${next}`;
}

/**
 * 多选并确认一批配置变更
 * @param specs 可修改的配置项
 * @param api 终端提示接口
 * @returns 已确认的配置变更或取消标记
 */
export async function promptForConfigChanges(
    specs: readonly InteractiveConfigSpec[],
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<InteractiveConfigChange[] | null> {
    const selectedKeys = await api.multiselect({
        message: "Which settings do you want to change?",
        options: specs.map((spec) => ({
            value: spec.key,
            label: spec.label,
            hint: configSpecHint(spec),
        })),
        initialValues: [],
        required: false,
    });
    if (api.isCancel(selectedKeys)) {
        api.cancel("Configuration cancelled");
        return null;
    }
    if (!Array.isArray(selectedKeys)) {
        throw new Error(`invalid config selection: ${String(selectedKeys)}`);
    }

    const changes: InteractiveConfigChange[] = [];
    for (const key of selectedKeys) {
        const spec = specs.find((item) => item.key === key);
        if (!spec) {
            throw new Error(`invalid config prompt result: ${String(key)}`);
        }
        const change = await promptForEnumConfigChange(spec, api);
        if (change === CANCELLED) {
            api.cancel("Configuration cancelled");
            return null;
        }
        if (change) {
            changes.push(change);
        }
    }
    if (changes.length === 0) {
        return [];
    }

    api.note(
        changes.map((change) => configChangeLine(change, specs)).join("\n"),
        "Changes",
    );
    const apply = await api.confirm({
        message: "Apply these changes?",
        initialValue: true,
    });
    if (api.isCancel(apply) || apply !== true) {
        api.cancel("Configuration unchanged");
        return null;
    }
    return changes;
}
