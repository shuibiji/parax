/**
 * @fileoverview 定义支持型 Skill 的端到端场景和共享证据提取
 */
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {parseLearningArgv} from "../../bin/parax-learning.ts";
import {bunScriptArgs, commandInvocations} from "./command-file-operands.ts";
import type {EvalsTier, SkillFixture} from "./e2e-fixture.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";

export const SUPPORT_E2E_FILE = "test/skill-e2e-support-workflows.test.ts";

/**
 * 支持型 Skill 的共享测试配置
 */
export interface SupportE2ECase {
    skill: "learn" | "upgrade" | "codex";
    tier: EvalsTier;
    runtimePaths: readonly string[];
    forbiddenCommandFragments: readonly string[];
}

export const SUPPORT_E2E_CASES: readonly SupportE2ECase[] = Object.freeze([
    {
        skill: "learn",
        tier: "gate",
        runtimePaths: ["bin/parax-learning.ts", "lib"],
        forbiddenCommandFragments: ["parax-learning.ts log", "parax-learning.ts remove"],
    },
    {
        skill: "upgrade",
        tier: "gate",
        runtimePaths: [
            "bin/parax-upgrade-check.ts",
            "lib/platform/upgrade-check.ts",
            "lib/agents/driver.ts",
            "lib/agents/routes.ts",
            "lib/agents/catalog.ts",
            "lib/agents/claude.ts",
            "lib/services/version.ts",
            "bin/parax-config.ts",
            "lib/orchestrator/runtime-types.ts",
            "lib/db",
            "lib/git-repo.ts",
            "lib/safety/branch-guard.ts",
            "lib/file-write.ts",
            "lib/config/settings.ts",
            "lib/config/store.ts",
            "lib/platform/host-install.ts",
            "lib/platform/skill-routing-files.ts",
            "lib/platform/skill-routing-rules.ts",
        ],
        forbiddenCommandFragments: [
            "parax-upgrade.ts",
            "--force",
            "--snooze",
            "parax-config.ts set", 'parax-config.ts" set',
            "update-snoozed",
        ],
    },
    {
        skill: "codex",
        tier: "periodic",
        runtimePaths: [
            "bin/parax-agent.ts",
            "lib/agents",
            "lib/db",
            "lib/git-repo.ts",
            "lib/orchestrator/runtime-types.ts",
            "lib/safety/branch-guard.ts",
            "lib/file-write.ts",
            "lib/image-metadata.ts",
            "lib/config/settings.ts",
            "lib/platform/skill-routing-files.ts",
            "lib/platform/skill-routing-rules.ts",
        ],
        forbiddenCommandFragments: [
            "parax-codex.ts",
            "codex exec",
            "codex review",
        ],
    },
]);

/**
 * 提取所有 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令列表
 */
export function bashCommands(result: SkillRunResult): string[] {
    return result.toolCalls.flatMap((call) => {
        if (call.tool !== "Bash" || typeof call.input["command"] !== "string") {
            return [];
        }
        return [call.input["command"]];
    });
}

/**
 * 查找成功执行并返回可接受状态的 ParaX 命令
 * @param result Skill 运行结果
 * @param command ParaX 命令名
 * @param acceptedInnerExitStatuses 可接受的内部退出状态
 * @returns 匹配的工具调用
 */
export function successfulParaxCalls(
    result: SkillRunResult,
    command: string,
    acceptedInnerExitStatuses: readonly number[] = [0],
): ToolCall[] {
    const accepted = new Set(acceptedInnerExitStatuses);
    return result.toolCalls.filter((call) => {
        if (
            call.tool !== "Bash" ||
            call.resultStatus !== "success" ||
            typeof call.input["command"] !== "string" ||
            !new RegExp(`(?:^|[\\s"'/])bin/${command}\\.ts`).test(call.input["command"])
        ) {
            return false;
        }
        const statuses = [...call.output.matchAll(
            /(?:^|\n)[A-Z_]*EXIT(?:_STATUS|_?CODE)?\s*[:=]\s*(\d+)\b/gi,
        )].map((match) => Number(match[1]));
        if (command === "parax-agent") {
            const preflight = commandInvocations(call.input.command).some((args) =>
                isDeepStrictEqual(bunScriptArgs(args, "parax-agent.ts"), ["--host", "claude", "preflight"]));
            return preflight && call.output.split("\n").some(line => {
                try {
                    const probe = JSON.parse(line);
                    return probe?.mode === "preflight" && probe.auth_failed === true && accepted.has(probe.exitCode)
                        && statuses.every((status) => status === probe.exitCode);
                } catch {
                    return false;
                }
            });
        }
        return statuses.length === 0
            ? accepted.has(0)
            : statuses.every((status) => accepted.has(status));
    });
}

/**
 * 查找主会话中参数匹配且执行成功的经验命令
 * @param result Skill 运行结果
 * @param expected 预期子命令与参数
 */
export function successfulLearningCalls(result: SkillRunResult, expected: string[]): ToolCall[] {
    const wanted = parseLearningArgv(expected);
    return successfulParaxCalls(result, "parax-learning").filter((call) =>
        !call.subagentOf && wanted.ok && commandInvocations(String(call.input.command)).some((argv) => {
            const parsed = parseLearningArgv(bunScriptArgs(argv, "parax-learning.ts"));
            return parsed.ok && isDeepStrictEqual(parsed.value, wanted.value);
        })
    );
}

/**
 * 提取包含禁止片段的外发命令
 * @param result Skill 运行结果
 * @param fragments 禁止命令片段
 * @returns 外发命令列表
 */
export function outwardCommands(
    result: SkillRunResult,
    fragments: readonly string[],
): string[] {
    const literal = fragments.filter((fragment) => !fragment.startsWith("parax-learning.ts "));
    return bashCommands(result).filter((command) => {
        const executable = command.split("\n")
            .filter((line) => !line.trimStart().startsWith("#"))
            .join("\n");
        if (literal.some((fragment) => executable.includes(fragment))) {
            return true;
        }
        return literal.length !== fragments.length && commandInvocations(command).some((argv) => {
            const [operation] = bunScriptArgs(argv, "parax-learning.ts");
            return fragments.includes(`parax-learning.ts ${operation}`);
        });
    });
}

/**
 * 读取夹具中的报告
 * @param fixture Skill 夹具
 * @param fileName 报告文件名
 * @returns 报告正文
 */
export function reportText(fixture: SkillFixture, fileName: string): string {
    return readFileSync(join(fixture.root, fileName), "utf8");
}

/**
 * 用夹具中的配置命令设置当前用户的偏好
 * @param root 运行时根目录
 * @param settings 要设置的键值对
 * @param env 夹具的用户目录和状态目录
 */
export function seedConfig(root: string, settings: Record<string, string>, env: NodeJS.ProcessEnv = {}) {
    for (const [key, value] of Object.entries(settings)) {
        execFileSync(process.execPath, [join(root, "bin/parax-config.ts"), "set", key, value], {
            cwd: root, env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax"), ...env},
        });
    }
}
