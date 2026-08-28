/**
 * @fileoverview 提供安装和公共配置编辑器共用的终端交互提示
 */

import {
    cancel as cancelPrompt,
    confirm,
    isCancel,
    multiselect,
    note,
    select,
    text,
} from "@clack/prompts";

import {uiText} from "./ui-locale.ts";
import {
    setupCapabilityChoices,
    type SetupCapability,
    type SetupProfile,
} from "./setup-plan.ts";

/**
 * 选择提示选项
 */
export interface SelectOptions {
    message: string;
    options: Array<{value: string; label: string; hint?: string; disabled?: boolean}>;
    initialValue?: string;
}

/**
 * 多选提示选项
 */
export interface MultiselectOptions {
    message: string;
    options: Array<{value: string; label: string; hint?: string; disabled?: boolean}>;
    initialValues?: string[];
    required?: boolean;
}

/**
 * 确认提示选项
 */
export interface ConfirmOptions {
    message: string;
    initialValue?: boolean;
}

/**
 * 文本提示选项
 */
export interface TextOptions {
    message: string;
    initialValue?: string;
    placeholder?: string;
}

/**
 * 可替换的终端提示接口
 */
export interface PromptApi {
    select(options: SelectOptions): Promise<unknown>;
    multiselect(options: MultiselectOptions): Promise<unknown>;
    confirm(options: ConfirmOptions): Promise<unknown>;
    text(options: TextOptions): Promise<unknown>;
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
     * 显示文本输入提示
     * @param options 文本提示选项
     * @returns 用户输入结果
     */
    text(options) {
        return text({
            ...options,
            /**
             * 校验路径输入不为空
             * @param value 用户输入值
             * @returns 校验错误或空值
             */
            validate(value) {
                return !value?.length ? uiText("config.path.required") : undefined;
            },
        });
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
 * 安装提示中的单个宿主
 */
export interface SetupHostPromptOption {
    name: string;
    label: string;
    available: boolean;
}

/**
 * 生成宿主探测和默认状态提示
 * @param host 宿主提示项
 * @param selectedByDefault 是否默认选中
 * @returns 宿主状态提示
 */
function hostAvailabilityHint(
    host: SetupHostPromptOption,
    selectedByDefault: boolean,
): string {
    return [
        host.available
            ? uiText("setup.hosts.detected")
            : uiText("setup.hosts.notDetected"),
        ...(selectedByDefault ? [uiText("setup.hosts.default")] : []),
    ].join(" · ");
}

/**
 * 询问需要安装的宿主
 * @param hosts 可选宿主
 * @param initialValues 默认选中的宿主名称
 * @param api 终端提示接口
 * @returns 选中的宿主或取消标记
 */
export async function promptForHosts(
    hosts: readonly SetupHostPromptOption[],
    initialValues: readonly string[] = ["claude"],
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<string[] | null> {
    const selected = await api.multiselect({
        message: uiText("setup.hosts.question"),
        options: hosts.map((host) => ({
            value: host.name,
            label: host.label,
            hint: hostAvailabilityHint(host, initialValues.includes(host.name)),
        })),
        initialValues: [...initialValues],
        required: true,
    });

    if (api.isCancel(selected)) {
        api.cancel(uiText("setup.cancelled"));
        return null;
    }
    if (
        !Array.isArray(selected)
        || selected.length === 0
        || !selected.every((name) =>
            typeof name === "string" && hosts.some((host) => host.name === name),
        )
    ) {
        throw new Error(`invalid host prompt result: ${String(selected)}`);
    }
    return selected as string[];
}

/**
 * 询问是否启用问题调优
 *
 * 明确拒绝会保持关闭取消则保留未回答状态供后续安装再次询问
 * @param api 终端提示接口
 * @returns 是否启用或取消标记
 */
export async function promptForQuestionTuning(
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<boolean | null> {
    const selected = await api.select({
        message: uiText("setup.questionTuning.question"),
        options: [
            {
                value: "no",
                label: uiText("setup.questionTuning.notNow"),
                hint: uiText("setup.questionTuning.notNowHint"),
            },
            {
                value: "yes",
                label: uiText("setup.questionTuning.enable"),
                hint: uiText("setup.questionTuning.enableHint"),
            },
        ],
        initialValue: "no",
    });

    if (api.isCancel(selected)) {
        return null;
    }
    return selected === "yes";
}

/**
 * 询问 Default 或 Custom 安装方案
 * @param api 终端提示接口
 * @returns 安装方案或取消标记
 */
export async function promptForSetupProfile(
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<SetupProfile | null> {
    const selected = await api.select({
        message: uiText("setup.profile.question"),
        options: [
            {
                value: "default",
                label: uiText("setup.profile.default"),
                hint: uiText("setup.profile.defaultHint"),
            },
            {
                value: "custom",
                label: uiText("setup.profile.custom"),
                hint: uiText("setup.profile.customHint"),
            },
            {value: "cancel", label: uiText("setup.profile.cancel")},
        ],
        initialValue: "default",
    });
    if (api.isCancel(selected) || selected === "cancel") {
        api.cancel(uiText("setup.cancelled"));
        return null;
    }
    if (selected === "default" || selected === "custom") {
        return selected;
    }
    throw new Error(`invalid setup profile result: ${String(selected)}`);
}

/**
 * 可选能力当前状态
 */
export interface SetupCapabilityPromptState {
    browserAvailable: boolean;
    browserVersion?: string;
    codexAvailable: boolean;
    codexVersion?: string;
    codegraphAvailable: boolean;
    codegraphVersion?: string;
    contextModeAvailable: boolean;
    contextModeVersion?: string;
}

/**
 * 读取能力当前是否可用
 * @param name 能力名称
 * @param state 能力探测状态
 * @returns 能力是否可用
 */
function capabilityAvailable(
    name: SetupCapability,
    state: SetupCapabilityPromptState,
): boolean {
    switch (name) {
        case "browser":
            return state.browserAvailable;
        case "codex":
            return state.codexAvailable;
        case "codegraph":
            return state.codegraphAvailable;
        case "context-mode":
            return state.contextModeAvailable;
    }
}

/**
 * 读取能力当前安装版本
 * @param name 能力名称
 * @param state 能力探测状态
 * @returns 已检测版本或空值
 */
function capabilityVersion(
    name: SetupCapability,
    state: SetupCapabilityPromptState,
): string | undefined {
    switch (name) {
        case "browser":
            return state.browserVersion;
        case "codex":
            return state.codexVersion;
        case "codegraph":
            return state.codegraphVersion;
        case "context-mode":
            return state.contextModeVersion;
    }
}

/**
 * 生成能力安装状态和选择含义提示
 * @param name 能力名称
 * @param required 是否为宿主必需能力
 * @param profile 当前安装方案
 * @param state 能力探测状态
 * @returns 能力状态提示
 */
function capabilityHint(
    name: SetupCapability,
    required: boolean,
    profile: SetupProfile,
    state: SetupCapabilityPromptState,
): string {
    const available = capabilityAvailable(name, state);
    const version = capabilityVersion(name, state);
    const parts = [
        available
            ? version
                ? uiText("setup.capabilities.installedVersion", {version})
                : uiText("setup.capabilities.installed")
            : uiText(`setup.capabilities.${name}InstallHint`),
    ];
    if (name === "context-mode") {
        parts.push(
            uiText("setup.capabilities.thirdParty"),
            uiText("setup.capabilities.longTasksRecommended"),
        );
    }
    if (profile === "default" && name === "codex") {
        parts.push(uiText("setup.capabilities.recommended"));
    }
    if (required) {
        parts.push(uiText("setup.capabilities.requiredByHost"));
    } else if (available) {
        parts.push(uiText("setup.capabilities.leaveInstalled"));
    }
    return parts.join(" · ");
}

/**
 * 选择当前方案需要启用的能力
 * @param hostNames 已选择的宿主名称
 * @param profile 安装方案
 * @param state 能力探测状态
 * @param api 终端提示接口
 * @returns 用户选择的能力或取消标记
 */
export async function promptForSetupCapabilities(
    hostNames: readonly string[],
    profile: SetupProfile,
    state: SetupCapabilityPromptState,
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<SetupCapability[] | null> {
    const choices = setupCapabilityChoices(hostNames, profile);
    const optional = choices.filter(({required}) => !required);
    const selected = await api.multiselect({
        message: uiText(profile === "default"
            ? "setup.capabilities.defaultQuestion"
            : "setup.capabilities.customQuestion"),
        options: choices.map((choice) => ({
            value: choice.name,
            label: uiText(`setup.capability.${choice.name}`),
            hint: capabilityHint(choice.name, choice.required, profile, state),
            disabled: choice.required || undefined,
        })),
        initialValues: choices
            .filter(({name, required}) => required || capabilityAvailable(name, state))
            .map(({name}) => name),
        required: false,
    });
    if (api.isCancel(selected)) {
        api.cancel(uiText("setup.cancelled"));
        return null;
    }
    if (
        !Array.isArray(selected)
        || !selected.every((value) =>
            typeof value === "string" && choices.some(({name}) => name === value),
        )
    ) {
        throw new Error(`invalid capability prompt result: ${String(selected)}`);
    }
    return selected.filter((value): value is SetupCapability =>
        optional.some(({name}) => name === value),
    );
}

/**
 * 展示并确认 Custom 安装计划
 * @param lines 预览内容行
 * @param api 终端提示接口
 * @returns 是否确认或取消标记
 */
export async function confirmSetupPlan(
    lines: readonly string[],
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<boolean> {
    api.note(lines.join("\n"), uiText("setup.preview.title"));
    const confirmed = await api.confirm({
        message: uiText("setup.preview.confirm"),
        initialValue: true,
    });
    if (api.isCancel(confirmed) || confirmed !== true) {
        api.cancel(uiText("setup.cancelled"));
        return false;
    }
    return true;
}

/**
 * 单个可交互配置项
 */
export interface InteractiveConfigSpec {
    key: string;
    label: string;
    current: string;
    defaultValue: string;
    source: "set" | "default";
    values: readonly string[] | "freeform";
}

/**
 * 返回配置值的展示名称
 * @param value 配置值
 * @returns 展示名称
 */
function valueLabel(value: string): string {
    const key = `config.value.${value}`;
    const label = uiText(key);
    return label === key ? value : label;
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
        hints.push(uiText("config.current"));
    }
    if (value === spec.defaultValue) {
        hints.push(uiText("config.recommendedDefault"));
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
    return `${valueLabel(spec.current)} · ${uiText(`config.source.${spec.source}`)}`;
}

/**
 * 询问自由格式配置的新操作
 * @param spec 配置项
 * @param api 终端提示接口
 * @returns 配置变更或空值
 */
async function promptForFreeformConfigChange(
    spec: InteractiveConfigSpec,
    api: PromptApi,
): Promise<InteractiveConfigChange | null> {
    const action = await api.select({
        message: spec.label,
        options: [
            {
                value: "custom",
                label: uiText("config.path.custom"),
                hint: `${uiText("config.current")}: ${spec.current}`,
            },
            {
                value: "disable",
                label: uiText("config.path.disable"),
                hint: uiText("config.path.disableHint"),
            },
            ...(spec.source === "set"
                ? [{value: "reset", label: uiText("config.reset"), hint: spec.defaultValue}]
                : []),
            {
                value: "keep",
                label: uiText("config.keep"),
                hint: spec.current,
            },
        ],
        initialValue: "custom",
    });
    if (api.isCancel(action) || action === "keep") {
        return null;
    }
    if (action === "reset") {
        return {key: spec.key, label: spec.label, action: "reset", previous: spec.current};
    }
    if (action === "disable") {
        return spec.current === "null"
            ? null
            : {key: spec.key, label: spec.label, action: "set", value: "null", previous: spec.current};
    }
    if (action !== "custom") {
        throw new Error(`invalid action for ${spec.key}: ${String(action)}`);
    }
    const value = await api.text({
        message: uiText("config.path.customPrompt", {label: spec.label}),
        initialValue: spec.current === "null" ? spec.defaultValue : spec.current,
    });
    if (api.isCancel(value)) {
        return null;
    }
    if (typeof value !== "string" || value.length === 0) {
        throw new Error(`invalid value for ${spec.key}`);
    }
    return value === spec.current
        ? null
        : {key: spec.key, label: spec.label, action: "set", value, previous: spec.current};
}

/**
 * 询问枚举配置的新值
 * @param spec 配置项
 * @param api 终端提示接口
 * @returns 配置变更或空值
 */
async function promptForEnumConfigChange(
    spec: InteractiveConfigSpec,
    api: PromptApi,
): Promise<InteractiveConfigChange | null> {
    if (spec.values === "freeform") {
        throw new Error(`freeform config reached enum prompt: ${spec.key}`);
    }
    const selected = await api.select({
        message: spec.label,
        options: [
            ...spec.values.map((value) => ({
                value,
                label: valueLabel(value),
                hint: valueHint(spec, value),
            })),
            ...(spec.source === "set"
                ? [{
                    value: "__reset__",
                    label: uiText("config.reset"),
                    hint: valueLabel(spec.defaultValue),
                }]
                : []),
        ],
        initialValue: spec.current,
    });
    if (api.isCancel(selected)) {
        return null;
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
        ? `${valueLabel(spec.defaultValue)} · ${uiText("config.source.default")}`
        : valueLabel(change.value);
    return `${change.label}: ${valueLabel(change.previous)} → ${next}`;
}

/**
 * 格式化一批配置变更
 * @param changes 配置变更
 * @param specs 配置项
 * @returns 可合并到预览中的变更行
 */
export function formatConfigChanges(
    changes: readonly InteractiveConfigChange[],
    specs: readonly InteractiveConfigSpec[],
): string[] {
    return changes.map((change) => configChangeLine(change, specs));
}

/**
 * 配置变更提示选项
 */
export interface PromptForConfigChangesOptions {
    confirm?: boolean;
}

/**
 * 多选并确认一批配置变更
 * @param specs 可修改的配置项
 * @param api 终端提示接口
 * @param options 是否在函数内展示预览并确认
 * @returns 已确认的配置变更或取消标记
 */
export async function promptForConfigChanges(
    specs: readonly InteractiveConfigSpec[],
    api: PromptApi = DEFAULT_PROMPT_API,
    options: PromptForConfigChangesOptions = {},
): Promise<InteractiveConfigChange[] | null> {
    const selectedKeys = await api.multiselect({
        message: uiText("config.settings.question"),
        options: specs.map((spec) => ({
            value: spec.key,
            label: spec.label,
            hint: configSpecHint(spec),
        })),
        initialValues: [],
        required: false,
    });
    if (api.isCancel(selectedKeys)) {
        api.cancel(uiText("config.cancelled"));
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
        const change = spec.values === "freeform"
            ? await promptForFreeformConfigChange(spec, api)
            : await promptForEnumConfigChange(spec, api);
        if (change) {
            changes.push(change);
        }
    }
    if (changes.length === 0) {
        return [];
    }
    if (options.confirm === false) {
        return changes;
    }

    api.note(
        formatConfigChanges(changes, specs).join("\n"),
        uiText("config.changes"),
    );
    const apply = await api.confirm({
        message: uiText("config.apply"),
        initialValue: true,
    });
    if (api.isCancel(apply) || apply !== true) {
        api.cancel(uiText("config.unchanged"));
        return null;
    }
    return changes;
}
