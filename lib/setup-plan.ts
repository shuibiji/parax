/**
 * @fileoverview 生成宿主感知的 Setup 能力安装计划
 */

// Setup 支持的安装方案
export const SETUP_PROFILES = ["default", "custom"] as const;
export type SetupProfile = (typeof SETUP_PROFILES)[number];

// Setup 管理的第三方能力
export const SETUP_CAPABILITIES = ["browser", "codex", "codegraph", "context-mode"] as const;
export type SetupCapability = (typeof SETUP_CAPABILITIES)[number];

/**
 * 能力选择项
 */
export interface SetupCapabilityChoice {
    name: SetupCapability;
    required: boolean;
}

/**
 * 最终能力安装计划
 */
export interface SetupCapabilityPlan {
    browser: boolean;
    codex: boolean;
    codegraph: boolean;
    contextMode: boolean;
}

/**
 * 判断文本是否为 Setup 安装方案
 * @param value 待检查文本
 * @returns 是否属于安装方案闭集
 */
export function isSetupProfile(value: string): value is SetupProfile {
    return (SETUP_PROFILES as readonly string[]).includes(value);
}

/**
 * 判断文本是否为 Setup 能力名称
 * @param value 待检查文本
 * @returns 是否属于能力闭集
 */
export function isSetupCapability(value: string): value is SetupCapability {
    return (SETUP_CAPABILITIES as readonly string[]).includes(value);
}

/**
 * 生成当前宿主和方案应展示的能力选项
 * @param hostNames 已选择的宿主名称
 * @param profile 安装方案
 * @returns 可选和锁定的能力项
 */
export function setupCapabilityChoices(
    hostNames: readonly string[],
    profile: SetupProfile,
): SetupCapabilityChoice[] {
    const hasClaude = hostNames.includes("claude");
    const hasCodex = hostNames.includes("codex");
    if (profile === "default") {
        return [
            ...(hasClaude
                ? [{name: "codex" as const, required: hasCodex}]
                : []),
            {name: "codegraph", required: false},
        ];
    }
    return [
        {name: "browser", required: false},
        ...(hasClaude
            ? [{name: "codex" as const, required: hasCodex}]
            : []),
        {name: "codegraph", required: false},
        {name: "context-mode", required: false},
    ];
}

/**
 * 构建最终宿主感知能力计划
 * @param hostNames 已选择的宿主名称
 * @param profile 安装方案
 * @param selected 用户明确选择的能力
 * @returns 每项能力是否应启用
 */
export function createSetupCapabilityPlan(
    hostNames: readonly string[],
    profile: SetupProfile,
    selected: readonly SetupCapability[] = [],
): SetupCapabilityPlan {
    const allowed = new Set(setupCapabilityChoices(hostNames, profile).map(({name}) => name));
    const invalid = selected.find((name) => !allowed.has(name));
    if (invalid) {
        throw new Error(`capability "${invalid}" is not selectable for ${profile} installation`);
    }
    const hasCodexHost = hostNames.includes("codex");
    return {
        browser: profile === "default" || selected.includes("browser"),
        codex: hasCodexHost || selected.includes("codex"),
        codegraph: selected.includes("codegraph"),
        contextMode: selected.includes("context-mode"),
    };
}
