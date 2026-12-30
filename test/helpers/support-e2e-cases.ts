/**
 * @fileoverview 定义支持型 Skill 的端到端场景和共享证据提取
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {parseLearningArgv} from "../../bin/parax-learning.ts";
import {bunScriptArgs, commandInvocations} from "./command-file-operands.ts";
import type {SkillFixture} from "./e2e-fixture.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";

/**
 * 支持型 Skill 的共享测试配置
 */
interface SupportE2ECase {
    skill: "learn" | "upgrade" | "codex";
    runtimePaths: readonly string[];
    forbiddenCommandFragments: readonly string[];
}

export const SUPPORT_E2E_CASES: readonly SupportE2ECase[] = Object.freeze([
    {
        skill: "learn",
        runtimePaths: ["bin/parax-learning.ts", "lib"],
        forbiddenCommandFragments: ["parax-learning.ts log", "parax-learning.ts remove"],
    },
    {
        skill: "upgrade",
        runtimePaths: ["bin/parax-upgrade-check.ts", "bin/parax-config.ts", "lib"],
        forbiddenCommandFragments: [
            "parax-upgrade.ts",
            "--force",
            "--snooze",
            "parax-config.ts set",
            "update-snoozed",
        ],
    },
    {
        skill: "codex",
        runtimePaths: ["bin/parax-agent.ts", "lib"],
        forbiddenCommandFragments: [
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
    const literal: string[] = [];
    const operations: [string, string][] = [];
    for (const fragment of fragments) {
        const parts = fragment.split(" ");
        if (parts.length === 2 && (parts[0] === "parax-learning.ts" || parts[0] === "parax-config.ts") && parts[1]) {
            operations.push([parts[0], parts[1]]);
        } else {
            literal.push(fragment);
        }
    }
    return bashCommands(result).filter((command) => {
        const executable = command.split("\n")
            .filter((line) => !line.trimStart().startsWith("#"))
            .join("\n");
        if (literal.some((fragment) => executable.includes(fragment))) {
            return true;
        }
        return operations.length > 0 && commandInvocations(command).some((argv) =>
            operations.some(([script, expectedOp]) => {
                const [operation] = bunScriptArgs(argv, script);
                return operation !== undefined && operation === expectedOp;
            }));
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
