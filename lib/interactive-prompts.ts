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
    text,
} from "@clack/prompts";
import {compareEfforts, type AgentCatalog, type previewAgentCatalog} from "./agent-models-refresh";
import {AGENT_NAMES, type AgentName} from "./agents";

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
export interface PromptApi {
    text(options: {message: string; initialValue: string; validate(value?: string): string | undefined}): Promise<unknown>;
    select(options: SelectOptions): Promise<unknown>;
    multiselect(options: MultiselectOptions): Promise<unknown>;
    confirm(options: ConfirmOptions): Promise<unknown>;
    note(message: string, title?: string): void;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
}

// 生产环境使用的终端提示实现
const DEFAULT_PROMPT_API: PromptApi = {
    text,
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

// 省略模型或档位表示跟随工具
export interface ReviewChoice {
    host: AgentName;
    target: AgentName;
    model?: string;
    effort?: string;
}

// 候选随批次交给写入方，确认后无需再拉取
export interface ConfigBatch {
    reviews?: ReviewChoice[];
    concurrency?: number;
    catalogs?: AgentCatalog[];
    refresh?: AgentName | "all";
}

interface EditorState {
    specs: InteractiveConfigSpec[];
    tools: string;
    catalogs: AgentCatalog[];
    reviews: ReviewChoice[];
    concurrency: number;
    reviewSummary(row: ReviewChoice): string;
    seed(): AgentCatalog[];
    refresh(scope: AgentName | "all"): {candidates: AgentCatalog[]; preview: ReturnType<typeof previewAgentCatalog>};
}

/**
 * 为一个宿主选择跨家工具、模型和可用档位
 * @param current 当前复核选择
 * @param catalogs 本批可用的候选清单
 * @param api 终端提示接口
 */
async function promptReview(current: ReviewChoice, catalogs: AgentCatalog[], api: PromptApi) {
    const {host} = current;
    const target = await api.select({
        message: `Review agent for ${host}`,
        options: AGENT_NAMES.filter(name => name !== host).map(value => ({value, label: value})),
        initialValue: current.target,
    });
    if (api.isCancel(target)) {
        return null;
    }
    const list = catalogs.find(row => row.agent === target)!;
    const follow = {value: "", label: "Follow tool"};
    const model = await api.select({
        message: `Model for ${target}`,
        options: [follow, ...list.models.map(row => ({value: row.code, label: row.code, hint: row.is_default ? "recommended" : undefined}))],
        initialValue: target === current.target ? current.model ?? "" : "",
    });
    if (api.isCancel(model)) {
        return null;
    }
    const selected = list.models.find(row => model ? row.code === model : row.is_default)!;
    const choice: ReviewChoice = {host, target: list.agent, model: model ? selected.code : undefined};
    if (selected.efforts.length) {
        const levels = [...selected.efforts].sort((a, b) => compareEfforts(a.effort, b.effort));
        const effort = await api.select({
            message: `Effort for ${selected.code}`,
            options: [follow, ...levels.map(row => ({value: row.effort, label: row.effort, hint: row.is_default ? "recommended" : undefined}))],
            initialValue: target === current.target && choice.model === current.model ? current.effort ?? "" : "",
        });
        if (api.isCancel(effort)) {
            return null;
        }
        choice.effort = effort ? String(effort) : undefined;
    }
    return choice;
}

/**
 * 标明迁移前后的清单项是手选还是跟随
 * @param value 模型或档位名称
 * @param manual 手选标记
 */
function migrationValue(value: string | null, manual: number) {
    return `${value ?? "none"} (${manual ? "manual" : "follow"})`;
}

/**
 * 列出各家模型与档位的增删改和宿主迁移
 * @param results 刷新预览或实际写入结果
 * @param saved 同批保存的最终复核选择，预览自动迁移时省略
 */
function refreshLines(results: ReturnType<typeof previewAgentCatalog>, saved?: ReadonlyMap<AgentName, string>) {
    const lines: string[] = [];
    for (const {agent, models, efforts, migrations} of results) {
        lines.push(`${agent}: models +${models.added}/-${models.deleted}, efforts +${efforts.added}/-${efforts.deleted}, updated ${models.updated} models and ${efforts.updated} efforts`);
        for (const {host, from, to} of migrations) {
            const before = `${migrationValue(from.model, from.modelManual)}/${migrationValue(from.effort, from.effortManual)}`;
            const final = saved?.get(host);
            lines.push(final ? `${final} (was ${before})`
                : `${host}: ${before} → ${migrationValue(to.model, to.modelManual)}/${migrationValue(to.effort, to.effortManual)}`);
        }
    }
    return lines;
}

/**
 * 提交成功后展示刷新回执
 * @param results 事务返回的各家清单变化
 * @param saved 覆盖自动迁移的同批复核选择
 * @param api 终端提示接口
 */
export function showRefreshResult(results: ReturnType<typeof previewAgentCatalog>, saved: ReadonlyMap<AgentName, string>, api: PromptApi = DEFAULT_PROMPT_API) {
    api.note(refreshLines(results, saved).join("\n"), "Refresh saved");
}

/**
 * 展示三块配置，收集并一次确认整批变更
 * @param state 配置快照及按需获取清单的操作
 * @param api 终端提示接口
 */
export async function promptForConfigChanges(state: EditorState, api: PromptApi = DEFAULT_PROMPT_API) {
    const {specs, reviews, concurrency, reviewSummary} = state;
    /**
     * 丢弃整批未确认的选择
     */
    const cancel = () => {
        api.cancel("Configuration cancelled");
        return null;
    };
    api.note(state.tools, "Local tools");
    api.note(reviews.map(reviewSummary).join("\n"), "Cross-host review");
    api.note([...specs.map(spec => `${spec.label}: ${configSpecHint(spec)}`), `Concurrency: ${concurrency}`].join("\n"), "Global settings");
    const blocks = await api.multiselect({
        message: "Select changes, submit empty to finish, or cancel to discard",
        options: [
            {value: "review", label: "Edit cross-host review"},
            {value: "settings", label: "Edit global settings and concurrency"},
            {value: "refresh", label: "Refresh model catalog"},
        ],
        required: false,
    });
    if (api.isCancel(blocks)) {
        return cancel();
    }
    if (!Array.isArray(blocks)) {
        throw new Error(`invalid config selection: ${String(blocks)}`);
    }
    const batch: ConfigBatch & {changes: InteractiveConfigChange[]; reviews: ReviewChoice[]} = {changes: [], reviews: []};
    const lines: string[] = [];
    let catalogs = state.catalogs;
    if (blocks.includes("refresh")) {
        const scope = await api.select({message: "Refresh models for", options: ["all", ...AGENT_NAMES].map(value => ({value, label: value}))});
        if (api.isCancel(scope)) {
            return cancel();
        }
        const target = scope as AgentName | "all";
        const {candidates, preview} = state.refresh(target);
        const changed = preview.filter(({models, efforts, migrations}) =>
            migrations.length || Object.values(models).some(Boolean) || Object.values(efforts).some(Boolean));
        lines.push(...refreshLines(changed));
        for (const {migrations} of changed) {
            for (const {host, to} of migrations) {
                const row = reviews.find(item => item.host === host)!;
                row.model = to.modelManual ? to.model : undefined;
                row.effort = to.effortManual ? to.effort ?? undefined : undefined;
            }
        }
        if (lines.length) {
            batch.refresh = target;
            batch.catalogs = candidates;
            catalogs = [...candidates, ...catalogs.filter(list => !candidates.some(item => item.agent === list.agent))];
        } else {
            api.note("No catalog changes", "Refresh");
        }
    }
    if (blocks.includes("review")) {
        const hosts = await api.multiselect({message: "Which hosts?", options: reviews.map(row => ({value: row.host, label: reviewSummary(row)})), required: false});
        if (api.isCancel(hosts)) {
            return cancel();
        }
        for (const host of hosts as AgentName[]) {
            if (!catalogs.length) {
                catalogs = batch.catalogs = state.seed();
            }
            const current = reviews.find(row => row.host === host)!;
            const choice = await promptReview(current, catalogs, api);
            if (!choice) {
                return cancel();
            }
            if (choice.target !== current.target || choice.model !== current.model || choice.effort !== current.effort) {
                batch.reviews.push(choice);
                lines.push(reviewSummary(choice));
            }
        }
    }
    if (blocks.includes("settings")) {
        const keys = await api.multiselect({
            message: "Which settings do you want to change?",
            options: [...specs.map(spec => ({value: spec.key, label: spec.label, hint: configSpecHint(spec)})),
                {value: "max_concurrency", label: "Concurrency", hint: String(concurrency)}],
            required: false,
        });
        if (api.isCancel(keys)) {
            return cancel();
        }
        for (const key of keys as string[]) {
            if (key === "max_concurrency") {
                const value = await api.text({message: "Concurrency", initialValue: String(concurrency),
                    validate: input => /^[1-9]\d*$/.test(input ?? "") ? undefined : "Enter a positive integer"});
                if (api.isCancel(value)) {
                    return cancel();
                }
                if (Number(value) !== concurrency) {
                    batch.concurrency = Number(value);
                    lines.push(`Concurrency: ${concurrency} → ${value}`);
                }
                continue;
            }
            const spec = specs.find(item => item.key === key);
            if (!spec) {
                throw new Error(`invalid config prompt result: ${key}`);
            }
            const change = await promptForEnumConfigChange(spec, api);
            if (change === CANCELLED) {
                return cancel();
            }
            if (change) {
                batch.changes.push(change);
                lines.push(configChangeLine(change, specs));
            }
        }
    }
    if (!lines.length) {
        return null;
    }
    api.note(lines.join("\n"), "Changes");
    return await api.confirm({message: "Apply these changes?", initialValue: true}) === true ? batch : cancel();
}
