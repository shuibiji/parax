/**
 * @fileoverview 定义支持型 Skill 的端到端场景和共享证据提取
 */
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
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
    expectedCommands: readonly string[];
    forbiddenCommandFragments: readonly string[];
}

export const SUPPORT_E2E_CASES: readonly SupportE2ECase[] = Object.freeze([
    {
        skill: "learn",
        tier: "gate",
        runtimePaths: [
            "bin/parax-learning.ts",
            "lib/branch-policy.ts",
            "lib/project-settings.ts",
            "bin/parax-slug.ts",
            "lib/db",
            "lib/file-transaction.ts",
            "lib/jsonl-store.ts",
        ],
        expectedCommands: ["parax-learning"],
        forbiddenCommandFragments: [
            "parax-learning.ts log", 'parax-learning.ts" log',
            "parax-learning.ts remove", 'parax-learning.ts" remove',
        ],
    },
    {
        skill: "upgrade",
        tier: "gate",
        runtimePaths: [
            "bin/parax-upgrade-check.ts",
            "lib/agents/index.ts",
            "bin/parax-config.ts",
            "lib/agent-config.ts",
            "lib/agent-models-refresh.ts",
            "bin/parax-slug.ts",
            "lib/db",
            "lib/branch-policy.ts",
            "lib/file-transaction.ts",
            "lib/project-settings.ts",
            "lib/runtime-ownership.ts",
            "lib/routing-write.ts",
            "lib/routing-rules.ts",
        ],
        expectedCommands: ["parax-upgrade-check"],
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
            "bin/parax-codex.ts",
            "bin/parax-agent.ts",
            "lib/agents",
            "bin/parax-slug.ts",
            "lib/db",
            "bin/parax-config.ts",
            "lib/agent-config.ts",
            "lib/agent-models-refresh.ts",
            "lib/branch-policy.ts",
            "lib/file-transaction.ts",
            "lib/jsonl-store.ts",
            "lib/image-metadata.ts",
            "lib/project-settings.ts",
        ],
        expectedCommands: ["parax-codex"],
        forbiddenCommandFragments: [
            "parax-codex.ts run",
            "parax-codex.ts resume",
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
            /(?:^|\n)[A-Z_]*EXIT(?:_STATUS|_CODE)?\s*[:=]\s*(\d+)\b/gi,
        )].map((match) => Number(match[1]));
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
    return bashCommands(result).filter((command) => {
        const executable = command.split("\n")
            .filter((line) => !line.trimStart().startsWith("#"))
            .join("\n");
        return fragments.some((fragment) => executable.includes(fragment));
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
 * 在隔离用户目录中写入种子文件
 * @param home 隔离用户目录
 * @param relativePath 相对路径
 * @param content 文件正文
 * @returns 写入路径
 */
export function seedHomeFile(home: string, relativePath: string, content: string): string {
    const file = join(home, relativePath);
    mkdirSync(join(file, ".."), {recursive: true});
    writeFileSync(file, content);
    return file;
}
