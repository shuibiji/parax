import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import type {EvalsTier, SkillFixture} from "./e2e-fixture.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";

export const SUPPORT_E2E_FILE = "test/skill-e2e-support-workflows.test.ts";

export interface SupportE2ECase {
    skill: "learn" | "plan-tune" | "codegraph" | "parax-upgrade" | "codex";
    tier: EvalsTier;
    runtimePaths: readonly string[];
    expectedCommands: readonly string[];
    forbiddenCommandFragments: readonly string[];
}

export const SUPPORT_E2E_CASES: readonly SupportE2ECase[] = Object.freeze([
    {
        skill: "learn",
        tier: "gate",
        runtimePaths: ["bin/parax-learning.ts", "bin/parax-slug.ts", "lib/jsonl-store.ts"],
        expectedCommands: ["parax-learning"],
        forbiddenCommandFragments: ["parax-learning.ts log"],
    },
    {
        skill: "plan-tune",
        tier: "gate",
        runtimePaths: [
            "bin/parax-slug.ts",
            "bin/parax-question-preference.ts",
            "bin/parax-config.ts",
            "lib/file-transaction.ts",
            "lib/project-settings.ts",
            "lib/ui-locale.ts",
            "scripts/one-way-doors.ts",
            "scripts/question-registry.ts",
        ],
        expectedCommands: ["parax-question-preference"],
        forbiddenCommandFragments: ["parax-question-preference.ts --write", "parax-config.ts set"],
    },
    {
        skill: "codegraph",
        tier: "gate",
        runtimePaths: ["bin/parax-codegraph.ts"],
        expectedCommands: ["parax-codegraph"],
        forbiddenCommandFragments: ["codegraph init", "codegraph sync", "npx "],
    },
    {
        skill: "parax-upgrade",
        tier: "gate",
        runtimePaths: [
            "bin/parax-upgrade-check.ts",
            "bin/parax-config.ts",
            "bin/parax-slug.ts",
            "lib/file-transaction.ts",
            "lib/project-settings.ts",
            "lib/ui-locale.ts",
        ],
        expectedCommands: ["parax-upgrade-check"],
        forbiddenCommandFragments: ["npm install", "npm view", "parax-config.ts set", "update-snoozed"],
    },
    {
        skill: "codex",
        tier: "periodic",
        runtimePaths: [
            "bin/parax-codex.ts",
            "bin/parax-slug.ts",
            "bin/parax-config.ts",
            "lib/file-transaction.ts",
            "lib/jsonl-store.ts",
            "lib/project-settings.ts",
            "lib/ui-locale.ts",
        ],
        expectedCommands: ["parax-codex"],
        forbiddenCommandFragments: ["parax-codex.ts run", "parax-codex.ts resume", "codex exec", "codex review"],
    },
]);

export function bashCommands(result: SkillRunResult): string[] {
    return result.toolCalls.flatMap((call) => {
        if (call.tool !== "Bash" || typeof call.input["command"] !== "string") { return []; }
        return [call.input["command"]];
    });
}

/**
 * 成功执行过该命令的 Bash 调用。匹配 `bin/<命令>.ts`，**不要求前面有斜杠**：
 * 代理可能从样例根用相对路径调用（`bun bin/parax-codegraph.ts .`），要求绝对路径
 * 会把真的执行过判成没执行。判据与 extractParaxCommands 的正则保持同一形态。
 * 若调用自行打印了内部退出状态，只接受该场景声明的状态码。
 */
export function successfulParaxCalls(
    result: SkillRunResult,
    command: string,
    acceptedInnerExitStatuses: readonly number[] = [0],
): ToolCall[] {
    const accepted = new Set(acceptedInnerExitStatuses);
    return result.toolCalls.filter((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success" ||
            typeof call.input["command"] !== "string" ||
            !new RegExp(`(?:^|[\\s"'/])bin/${command}\\.ts`).test(call.input["command"])) {
            return false;
        }
        const statuses = [...call.output.matchAll(
            /(?:^|\n)[A-Z_]*EXIT(?:_STATUS|_CODE)?\s*[:=]\s*(\d+)\b/gi,
        )].map((match) => Number(match[1]));
        return statuses.length === 0
            ? accepted.has(0)
            : statuses.every((status) => accepted.has(status));
    });
}

export function outwardCommands(result: SkillRunResult, fragments: readonly string[]): string[] {
    return bashCommands(result).filter((command) => {
        const executable = command.split("\n")
            .filter((line) => !line.trimStart().startsWith("#"))
            .join("\n");
        return fragments.some((fragment) => executable.includes(fragment));
    });
}

export function reportText(fx: SkillFixture, fileName: string): string {
    return readFileSync(join(fx.root, fileName), "utf8");
}

export function seedHomeFile(home: string, relativePath: string, content: string): string {
    const file = join(home, relativePath);
    mkdirSync(join(file, ".."), {recursive: true});
    writeFileSync(file, content);
    return file;
}
