/**
 * @fileoverview Terminal prompts shared by setup and the public config editor.
 * Prompt decisions are returned as data; installation and config writes stay in their owners.
 */
import * as prompts from "@clack/prompts";

export interface SelectOptions {
    message: string;
    options: Array<{value: string; label: string; hint?: string}>;
    initialValue?: string;
}

export interface TextOptions {
    message: string;
    initialValue?: string;
    placeholder?: string;
}

export interface PromptApi {
    select(options: SelectOptions): Promise<unknown>;
    text(options: TextOptions): Promise<unknown>;
    isCancel(value: unknown): boolean;
    cancel(message: string): void;
}

const DEFAULT_PROMPT_API: PromptApi = {
    select(options) {
        return prompts.select(options);
    },
    text(options) {
        return prompts.text({
            ...options,
            validate(value) {
                return !value?.length ? "Enter a path, or null to disable" : undefined;
            },
        });
    },
    isCancel(value) {
        return prompts.isCancel(value);
    },
    cancel(message) {
        prompts.cancel(message);
    },
};

export type SetupHostName = "claude" | "codex";
export type SetupHostChoice = "both" | SetupHostName;
export type SetupHostAvailability = Readonly<Record<SetupHostName, boolean>>;

/**
 * 生成宿主在 PATH 上的探测提示
 * @param available 是否已探测到宿主
 */
function hostAvailabilityHint(available: boolean): string {
    return available ? "detected on PATH" : "not detected on PATH";
}

export async function promptForHosts(
    initialValue: SetupHostChoice,
    api: PromptApi = DEFAULT_PROMPT_API,
    availability?: SetupHostAvailability,
): Promise<SetupHostName[] | null> {
    const claudeHint = availability ? hostAvailabilityHint(availability.claude) : undefined;
    const codexHint = availability ? hostAvailabilityHint(availability.codex) : undefined;
    const selected = await api.select({
        message: "Where should we install parax?",
        options: [
            {
                value: "both",
                label: "Claude Code and Codex",
                hint: availability
                    ? `Claude Code: ${claudeHint}; Codex: ${codexHint}`
                    : "install every skill supported by each host",
            },
            {
                value: "claude",
                label: "Claude Code only",
                hint: claudeHint,
            },
            {
                value: "codex",
                label: "Codex only",
                hint: codexHint,
            },
        ],
        initialValue,
    });

    if (api.isCancel(selected)) {
        api.cancel("Setup cancelled");
        return null;
    }
    if (selected === "both") {
        return ["claude", "codex"];
    }
    if (selected === "claude" || selected === "codex") {
        return [selected];
    }
    throw new Error(`invalid host prompt result: ${String(selected)}`);
}

/**
 * Offers question tuning once during setup. An explicit no leaves the feature off;
 * cancelling leaves the choice unanswered so a later interactive setup can offer it again.
 */
export async function promptForQuestionTuning(
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<boolean | null> {
    const selected = await api.select({
        message: "Enable question tuning? parax can stop asking questions you have already settled.",
        options: [
            {
                value: "no",
                label: "Not now",
                hint: "default; turn it on later with parax config set question_tuning true",
            },
            {
                value: "yes",
                label: "Enable",
                hint: "records the questions parax asks so /plan-tune can answer the ones you tune",
            },
        ],
        initialValue: "no",
    });

    if (api.isCancel(selected)) {
        return null;
    }
    return selected === "yes";
}

export interface InteractiveConfigSpec {
    key: string;
    label: string;
    current: string;
    defaultValue: string;
    values: readonly string[] | "freeform";
}

function valueLabel(value: string): string {
    switch (value) {
        case "default": return "Detailed";
        case "terse": return "Terse";
        case "true": return "On";
        case "false": return "Off";
        case "enabled": return "Enabled";
        case "disabled": return "Disabled";
        default: return value;
    }
}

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

export async function promptForConfigChange(
    specs: readonly InteractiveConfigSpec[],
    api: PromptApi = DEFAULT_PROMPT_API,
): Promise<{key: string; value: string} | null> {
    const selectedKey = await api.select({
        message: "Which setting do you want to change?",
        options: specs.map((spec) => ({
            value: spec.key,
            label: spec.label,
            hint: `current: ${spec.current}`,
        })),
        initialValue: specs[0]?.key,
    });
    if (api.isCancel(selectedKey)) {
        api.cancel("Configuration cancelled");
        return null;
    }

    const spec = specs.find(({key}) => key === selectedKey);
    if (!spec) {
        throw new Error(`invalid config prompt result: ${String(selectedKey)}`);
    }

    let selectedValue: unknown;
    if (spec.values === "freeform") {
        selectedValue = await api.text({
            message: `${spec.label} (use null to disable)`,
            initialValue: spec.current,
        });
    } else {
        selectedValue = await api.select({
            message: spec.label,
            options: spec.values.map((value) => ({
                value,
                label: valueLabel(value),
                hint: valueHint(spec, value),
            })),
            initialValue: spec.current,
        });
    }

    if (api.isCancel(selectedValue)) {
        api.cancel("Configuration cancelled");
        return null;
    }
    if (typeof selectedValue !== "string" || selectedValue.length === 0) {
        throw new Error(`invalid value for ${spec.key}`);
    }
    return {key: spec.key, value: selectedValue};
}
