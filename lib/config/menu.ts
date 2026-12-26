/**
 * @fileoverview 通过终端菜单收集并确认配置变更
 */

import {
    cancel as cancelPrompt,
    confirm,
    isCancel,
    multiline,
    multiselect,
    note,
    select,
    text,
} from "@clack/prompts";
import {catalogChoices, compareEfforts, type AgentCatalog, type ModelChange, type previewAgentCatalog} from "../agents/catalog";
import {AGENT_NAMES, type AgentName} from "../agents/driver";
import {DEFAULT_PROTECTED_BRANCHES, validateBranchName} from "../safety/branch-guard";
import type {ProjectSettingsChange, ProjectSettings, readProjectSnapshot} from "./settings";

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
export interface ConfigMenuApi {
    multiline(options: {message: string; initialValue: string; showSubmit: boolean}): Promise<unknown>;
    text(options: {message: string; initialValue: string; validate(value?: string): string | undefined}): Promise<unknown>;
    select(options: SelectOptions): Promise<unknown>;
    multiselect(options: MultiselectOptions): Promise<unknown>;
    confirm(options: ConfirmOptions): Promise<unknown>;
    note(message: string, title?: string): void;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
}

// 生产环境使用的终端提示实现
const DEFAULT_CONFIG_MENU_API: ConfigMenuApi = {
    text,
    multiline,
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
export interface ConfigMenuSpec {
    key: string;
    label: string;
    current: string;
    number: number;
    scope: "global" | "routes" | "project";
    action: "set" | "review" | "concurrency" | "branch configure" | "careful-patterns" | "audit";
    slug?: string;
    defaultValue?: string;
    source: string;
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
function valueHint(spec: ConfigMenuSpec, value: string): string | undefined {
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
export type ConfigMenuChange =
    | {key: string; label: string; action: "set"; value: string; previous: string}
    | {key: string; label: string; action: "reset"; previous: string};

/**
 * 生成配置项当前值和来源提示
 * @param spec 配置项
 * @returns 当前值和来源
 */
function configMenuHint(spec: ConfigMenuSpec): string {
    let value = spec.current;
    if (spec.action === "careful-patterns") {
        value = `${value} rules`;
    } else if (spec.action === "set" || spec.action === "audit" || spec.key === "branch_naming_mode") {
        value = configValueLabel(value);
    }
    return `${value} · ${spec.source === "set" ? "custom" : spec.source}`;
}

// 单项取消会终止整批编辑
const CANCELLED = Symbol("cancelled");

/**
 * 询问枚举配置的新值
 * @param spec 配置项
 * @param api 终端提示接口
 * @returns 配置变更、保持原值的空值或取消标记
 */
async function chooseConfigMenuValue(
    spec: ConfigMenuSpec,
    api: ConfigMenuApi,
): Promise<ConfigMenuChange | null | typeof CANCELLED> {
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
                    hint: configValueLabel(spec.defaultValue!),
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
function configMenuChangeLine(
    change: ConfigMenuChange,
    specs: readonly ConfigMenuSpec[],
): string {
    const spec = specs.find(({key}) => key === change.key)!;
    const next = change.action === "reset"
        ? `${configValueLabel(spec.defaultValue!)} · default`
        : configValueLabel(change.value);
    return `${change.label}: ${configValueLabel(change.previous)} → ${next}`;
}

// 省略模型或档位表示跟随工具
export interface ExternalRouteChoice {
    host: AgentName;
    target: AgentName;
    model?: string;
    effort?: string;
}

// 候选随批次交给写入方，确认后无需再拉取
export interface ConfigMenuBatch {
    reviews?: ExternalRouteChoice[];
    concurrency?: number;
    globalPatterns?: string;
    project?: ProjectSettingsChange;
    catalogs?: AgentCatalog[];
    model?: ModelChange;
    refresh?: AgentName | "all";
}

interface ConfigMenuState {
    specs: ConfigMenuSpec[];
    tools: string;
    catalogs: AgentCatalog[];
    reviews: ExternalRouteChoice[];
    globalPatterns: string;
    project?: ReturnType<typeof readProjectSnapshot> & {slug: string; cwd: string};
    branches(): Promise<string[]>;
    projectError?: string;
    externalRouteSummary(row: ExternalRouteChoice): string;
    seed(): Promise<AgentCatalog[]>;
    refresh(scope: AgentName | "all"): Promise<{candidates: AgentCatalog[]; preview: ReturnType<typeof previewAgentCatalog>}>;
}

/**
 * 为一个宿主选择跨家工具、模型和可用档位
 * @param current 当前复核选择
 * @param catalogs 本批可用的候选清单
 * @param api 终端提示接口
 */
async function chooseExternalRoute(current: ExternalRouteChoice, catalogs: AgentCatalog[], api: ConfigMenuApi) {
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
        options: [follow, ...list.models.map(row => ({value: row.code, label: row.code, hint: row.is_default ? "recommended" : row.source}))],
        initialValue: target === current.target ? current.model ?? "" : "",
    });
    if (api.isCancel(model)) {
        return null;
    }
    const selected = list.models.find(row => row.code === model);
    const choice: ExternalRouteChoice = {host, target: list.agent, model: selected?.code};
    if (!selected?.effort_fixed) {
        const levels = [...(selected?.efforts ?? [])].sort((a, b) => compareEfforts(a.effort, b.effort));
        const initialValue = target === current.target && choice.model === current.model ? current.effort ?? "" : "";
        const effort = levels.length ? await api.select({
            message: `Effort for ${choice.model}`,
            options: [follow, ...levels.map(row => ({value: row.effort, label: row.effort, hint: row.is_default ? "recommended" : undefined}))],
            initialValue,
        }) : await api.text({message: `Effort for ${choice.model ?? target} (blank to Follow tool)`, initialValue,
            validate: value => value && (value.startsWith("-") || /[\s\p{Cc}"'`]/u.test(value)) ? "Enter one effort name" : undefined});
        if (api.isCancel(effort)) {
            return null;
        }
        choice.effort = effort ? String(effort) : undefined;
    }
    return choice;
}

/**
 * 收集一项手填模型变更，删除时只展示手填项
 * @param catalogs 本批可选目录
 * @param api 终端提示接口
 */
async function manageModel(catalogs: AgentCatalog[], api: ConfigMenuApi): Promise<ModelChange | null> {
    const action = await api.select({message: "Manage models", options: [{value: "add", label: "Add model"}, {value: "remove", label: "Remove model"}]});
    if (api.isCancel(action)) {
        return null;
    }
    const target = await api.select({message: "Tool", options: AGENT_NAMES.map(value => ({value, label: value}))});
    if (api.isCancel(target)) {
        return null;
    }
    const {agent, models} = catalogs.find(row => row.agent === target)!;
    if (action === "add") {
        const code = await api.text({message: "Model code", initialValue: "",
            validate: value => !value?.trim() || value.trim().startsWith("-") ? "Enter a model code" : undefined});
        return api.isCancel(code) ? null : {action, agent, code: String(code).trim()};
    }
    const options = models.filter(row => row.source === "manual").map(row => ({value: row.code, label: row.code}));
    if (!options.length) {
        throw new Error(`No manual models for ${agent}`);
    }
    const code = await api.select({message: "Remove manual model", options});
    return api.isCancel(code) ? null : {action: "remove", agent, code: String(code)};
}

/**
 * 标明迁移前后的手选值或跟随状态
 * @param value 模型或档位名称
 */
function migrationValue(value: string | null) {
    return value === null ? "follow" : `${value} (manual)`;
}

/**
 * 列出各家模型与档位的增删改和宿主迁移
 * @param results 刷新预览或实际写入结果
 * @param saved 同批保存的最终复核选择，预览自动迁移时省略
 */
function catalogRefreshLines(results: ReturnType<typeof previewAgentCatalog>, saved?: ReadonlyMap<AgentName, string>) {
    const lines: string[] = [];
    for (const {agent, models, efforts, migrations} of results) {
        lines.push(`${agent}: models +${models.added}/-${models.deleted}, efforts +${efforts.added}/-${efforts.deleted}, updated ${models.updated} models and ${efforts.updated} efforts`);
        for (const {host, from, to} of migrations) {
            const before = `${migrationValue(from.model)}/${migrationValue(from.effort)}`;
            const final = saved?.get(host);
            lines.push(final ? `${final} (was ${before})`
                : `${host}: ${before} → ${migrationValue(to.model)}/${migrationValue(to.effort)}`);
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
export function showCatalogRefresh(results: ReturnType<typeof previewAgentCatalog>, saved: ReadonlyMap<AgentName, string>, api: ConfigMenuApi = DEFAULT_CONFIG_MENU_API) {
    api.note(catalogRefreshLines(results, saved).join("\n"), "Refresh saved");
}

/**
 * 编辑指定范围的规则原文并记录整段替换
 * @param api 终端提示接口
 * @param label 规则范围
 * @param current 该范围的规则原文
 * @param lines 确认前的变更摘要
 */
async function editRules(api: ConfigMenuApi, label: string, current: string, lines: string[]) {
    const rules = await api.multiline({message: label, initialValue: current, showSubmit: true});
    if (api.isCancel(rules)) {
        return CANCELLED;
    }
    if (rules !== current) {
        lines.push(`${label}: ${JSON.stringify(current)} → ${JSON.stringify(rules)}`);
        return String(rules);
    }
}

/**
 * 只查询选中项需要的本地分支，把命名模式和格式合成一个覆盖
 * @param state 当前配置快照
 * @param selected 选中的项目项
 * @param batch 待确认的变更
 * @param lines 确认前的变更摘要
 * @param api 终端提示接口
 */
async function editProject(state: ConfigMenuState, selected: ConfigMenuSpec[], batch: ConfigMenuBatch & {changes: ConfigMenuChange[]}, lines: string[], api: ConfigMenuApi) {
    const {slug, cwd, settings, naming, carefulPatterns} = state.project!;
    const change: ProjectSettingsChange = {slug, cwd};
    const branch: ProjectSettings = {};
    const start = lines.length;
    const names = selected.some(item => item.key === "base_branch" || item.key === "protected_branches") ? await state.branches() : [];
    for (const spec of selected) {
        const message = spec.label;
        const options = spec.values.map(value => ({value, label: configValueLabel(value)}));
        if (spec.key === "base_branch") {
            const choices = new Set(names);
            if (settings.base_branch) {
                choices.add(settings.base_branch);
            }
            let value = await api.select({message, initialValue: settings.base_branch ?? "", options: [
                {value: "", label: "Auto"}, ...Array.from(choices, name => ({value: name, label: name})),
                {value: "custom branch", label: "Custom"},
            ]});
            if (value === "custom branch") {
                value = await api.text({message, initialValue: "",
                    validate: input => input && validateBranchName(input).valid ? undefined : "Enter a valid Git branch name"});
            }
            if (api.isCancel(value)) {
                return false;
            }
            if (value !== (settings.base_branch ?? "")) {
                branch.base_branch = value ? String(value) : undefined;
                lines.push(`${message}: ${spec.current} → ${value || "auto"}`);
            }
        } else if (spec.key === "branch_naming_mode") {
            const initialValue = settings.branch_naming?.mode ?? "inherit";
            const mode = await api.select({message, initialValue, options: options.map(option => option.value === "inherit"
                ? {...option, label: "Follow global and clear pattern"} : option)});
            if (api.isCancel(mode)) {
                return false;
            }
            if (mode !== initialValue) {
                branch.branch_naming = mode === "inherit" ? undefined : {...naming, mode: mode as "ask" | "smart"};
                lines.push(`${message}: ${initialValue} → ${mode === "inherit" ? "follow global and clear pattern" : mode}`);
            }
        } else if (spec.key === "branch_naming_pattern") {
            if (Object.hasOwn(branch, "branch_naming") && !branch.branch_naming) {
                continue;
            }
            const pattern = await api.text({message: `${message} (blank to clear)`, initialValue: naming.pattern ?? "", validate: () => undefined});
            if (api.isCancel(pattern)) {
                return false;
            }
            const next = String(pattern).trim();
            if (next !== (naming.pattern ?? "")) {
                let mode = branch.branch_naming?.mode ?? naming.mode;
                if (!settings.branch_naming && !branch.branch_naming) {
                    const pending = batch.changes.find(item => item.key === "branch_naming_default");
                    if (pending) {
                        const value = pending.action === "set" ? pending.value : state.specs.find(item => item.key === pending.key)!.defaultValue;
                        mode = value as "ask" | "smart";
                    }
                }
                branch.branch_naming = {mode, pattern: next || undefined};
                lines.push(`${message}: ${spec.current} → ${next || "none"} (${branch.branch_naming.mode})`);
            }
        } else if (spec.key === "protected_branches") {
            const builtIn = new Set<string>(DEFAULT_PROTECTED_BRANCHES);
            const initialValues = (settings.protected_branches ?? []).filter(name => !builtIn.has(name));
            const choices = [...new Set([...initialValues, ...names])].filter(name => !builtIn.has(name));
            const picked = await api.multiselect({message, initialValues, required: false, options: [
                ...choices.map(value => ({value, label: value})), {value: "", label: "Add names or globs"},
            ]});
            if (api.isCancel(picked)) {
                return false;
            }
            const values = picked as string[];
            if (values.includes("")) {
                const extra = await api.multiline({message: "One name or glob per line", initialValue: "", showSubmit: true});
                if (api.isCancel(extra)) {
                    return false;
                }
                values.push(...String(extra).split("\n").map(line => line.trim()));
            }
            const next = [...new Set(values.filter(name => name && !builtIn.has(name)))];
            if (next.length !== initialValues.length || next.some(name => !initialValues.includes(name))) {
                branch.protected_branches = next;
                lines.push(`${message}: ${spec.current} → ${JSON.stringify(next)}`);
            }
        } else if (spec.action === "audit") {
            const value = await api.select({message, options, initialValue: spec.current});
            if (api.isCancel(value)) {
                return false;
            }
            if (value !== spec.current) {
                change.noTestBootstrap = value === "true";
                lines.push(`${message}: ${spec.current} → ${value}`);
            }
        } else {
            const rules = await editRules(api, message, carefulPatterns, lines);
            if (rules === CANCELLED) {
                return false;
            }
            change.carefulPatterns = rules;
        }
    }
    if (Object.keys(branch).length) {
        change.branch = branch;
    }
    if (lines.length > start) {
        batch.project = change;
    }
    return true;
}

/**
 * 展示全局和当前项目配置，收集并一次确认整批变更
 * @param state 配置快照及按需获取清单的操作
 * @param api 终端提示接口
 */
export async function runConfigMenu(state: ConfigMenuState, api: ConfigMenuApi = DEFAULT_CONFIG_MENU_API) {
    const {specs, reviews, externalRouteSummary, project} = state;
    const global = specs.filter(spec => spec.scope === "global");
    const local = specs.filter(spec => spec.scope === "project");
    /**
     * 生成概览和选项共用的当前值提示
     * @param spec 配置项
     */
    const summary = (spec: ConfigMenuSpec) => `${spec.label}: ${configMenuHint(spec)}`;
    /**
     * 丢弃整批未确认的选择
     */
    const cancel = () => {
        api.cancel("Configuration cancelled");
        return null;
    };
    api.note(state.tools, "Local tools");
    api.note(reviews.map(externalRouteSummary).join("\n"), "Cross-host review");
    api.note([...global.map(summary), "Autoplan still runs engineering review."].join("\n"), "Global settings");
    if (project) {
        api.note(local.map(summary).join("\n"), "Current project");
    } else if (state.projectError) {
        api.note(state.projectError, "Project unavailable");
    }
    const blocks = await api.multiselect({
        message: "Select changes, submit empty to finish, or cancel to discard",
        options: [
            {value: "settings", label: "Global"},
            {value: "review", label: "Routes"},
            ...(project ? [{value: "project", label: "Project"}] : []),
            {value: "refresh", label: "Refresh"},
        ],
        required: false,
    });
    if (api.isCancel(blocks)) {
        return cancel();
    }
    if (!Array.isArray(blocks)) {
        throw new Error(`invalid config selection: ${String(blocks)}`);
    }
    const batch: ConfigMenuBatch & {changes: ConfigMenuChange[]; reviews: ExternalRouteChoice[]} = {changes: [], reviews: []};
    const lines: string[] = [];
    if (blocks.includes("refresh")) {
        const scope = await api.select({message: "Refresh models for", options: ["all", ...AGENT_NAMES].map(value => ({value, label: value}))});
        if (api.isCancel(scope)) {
            return cancel();
        }
        const target = scope as AgentName | "all";
        const {candidates, preview} = await state.refresh(target);
        const changed = preview.filter(({agent, models, efforts, migrations}) =>
            !state.catalogs.find(row => row.agent === agent)?.initialized || migrations.length || Object.values(models).some(Boolean) || Object.values(efforts).some(Boolean));
        lines.push(...catalogRefreshLines(changed));
        for (const {migrations} of changed) {
            for (const {host, to} of migrations) {
                const row = reviews.find(item => item.host === host)!;
                row.model = to.model ?? undefined;
                row.effort = to.effort ?? undefined;
            }
        }
        if (lines.length) {
            batch.refresh = target;
            batch.catalogs = candidates.filter(({agent}) => changed.some(row => row.agent === agent));
        } else {
            api.note("No catalog changes", "Refresh");
        }
    }
    if (blocks.includes("review")) {
        const selected = await api.multiselect({message: "Which hosts?", options: [
            ...reviews.map(row => ({value: row.host, label: externalRouteSummary(row)})),
            {value: "manage", label: "Manage models"},
        ], required: false});
        if (api.isCancel(selected)) {
            return cancel();
        }
        const picks = selected as string[];
        const hosts = picks.filter(name => name !== "manage");
        if (hosts.length && !blocks.includes("refresh")) {
            batch.catalogs = await state.seed();
        }
        let catalogs = catalogChoices(state.catalogs, batch.catalogs ?? []);
        if (picks.includes("manage")) {
            const change = await manageModel(catalogs, api);
            if (!change) {
                return cancel();
            }
            batch.model = change;
            catalogs = catalogChoices(catalogs, [], change);
            lines.push(`Model: ${change.action} ${change.agent} ${change.code}`);
            for (const row of reviews) {
                if (change.action === "remove" && row.target === change.agent && row.model === change.code) {
                    row.model = undefined;
                    row.effort = undefined;
                    lines.push(externalRouteSummary(row));
                }
            }
        }
        for (const host of hosts) {
            const current = reviews.find(row => row.host === host)!;
            const choice = await chooseExternalRoute(current, catalogs, api);
            if (!choice) {
                return cancel();
            }
            if (choice.target !== current.target || choice.model !== current.model || choice.effort !== current.effort) {
                batch.reviews.push(choice);
                lines.push(externalRouteSummary(choice));
            }
        }
    }
    for (const group of ["settings", "project"]) {
        if (!blocks.includes(group)) {
            continue;
        }
        const items = group === "settings" ? global : local;
        const keys = await api.multiselect({
            message: group === "settings" ? "Which global settings?" : "Which project settings?",
            options: items.map(spec => ({value: spec.key, label: spec.label, hint: configMenuHint(spec)})), required: false,
        });
        if (api.isCancel(keys)) {
            return cancel();
        }
        const selected = items.filter(item => (keys as string[]).includes(item.key));
        if (group === "project") {
            if (!await editProject(state, selected, batch, lines, api)) {
                return cancel();
            }
            continue;
        }
        for (const spec of selected) {
            if (spec.action === "careful-patterns") {
                const rules = await editRules(api, spec.label, state.globalPatterns, lines);
                if (rules === CANCELLED) {
                    return cancel();
                }
                batch.globalPatterns = rules;
                continue;
            }
            if (spec.action === "concurrency") {
                const values = [...spec.values, "Custom"];
                let value = await api.select({message: spec.label, options: values.map(item => ({value: item, label: item})),
                    initialValue: values.includes(spec.current) ? spec.current : "Custom"});
                if (value === "Custom") {
                    value = await api.text({message: spec.label, initialValue: spec.current,
                        validate: input => /^[1-9]\d*$/.test(input ?? "") ? undefined : "Enter a positive integer"});
                }
                if (api.isCancel(value)) {
                    return cancel();
                }
                if (value !== spec.current) {
                    batch.concurrency = Number(value);
                    lines.push(`${spec.label}: ${spec.current} → ${value}`);
                }
                continue;
            }
            const change = await chooseConfigMenuValue(spec, api);
            if (change === CANCELLED) {
                return cancel();
            }
            if (change) {
                batch.changes.push(change);
                lines.push(configMenuChangeLine(change, specs));
            }
        }
    }
    if (!lines.length) {
        return null;
    }
    api.note(lines.join("\n"), "Changes");
    return await api.confirm({message: "Apply these changes?", initialValue: true}) === true ? batch : cancel();
}
