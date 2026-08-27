/**
 * @fileoverview 提取产物交接中的完整可见内容和成功读取证据
 */
import type {SkillRunResult} from "./session-runner.ts";

/**
 * 合并产物交接中所有可见正文
 * @param result Skill 运行结果
 * @returns 输出、工具输入和工具输出组成的正文
 */
export function fullArtifactHandoffSurface(result: SkillRunResult): string {
    const parts = [result.output];
    for (const call of result.toolCalls) {
        parts.push(JSON.stringify(call.input));
        parts.push(call.output);
    }
    return parts.join("\n");
}

/**
 * 判断指定产物是否被成功读取
 * @param result Skill 运行结果
 * @param path 产物路径
 * @returns 是否存在成功读取证据
 */
export function successfulArtifactHandoffRead(
    result: SkillRunResult,
    path: string,
): boolean {
    return result.toolCalls.some((call) =>
        call.tool === "Read" &&
        call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
}
