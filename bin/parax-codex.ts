/**
 * @fileoverview 保留 Codex 命令行入口和图片生成接口
 */
import {AGENT_RUN_STATUS} from "../lib/agents";
import {runCodexImagegen} from "../lib/agents/codex.ts";
import {agentMain} from "./parax-agent.ts";

export {AGENT_RUN_STATUS as CODEX_RUN_STATUS};
export {parseCodexImagegenOutput} from "../lib/agents/codex.ts";
export {CODEX_SUBCOMMANDS, parseCodexArgv} from "./parax-agent.ts";

/**
 * 将图片需求交给 Codex 并输出回执
 * @param prompt 图片需求
 * @param outputPath 最终图片路径
 * @param repoRoot 仓库根目录
 */
export function execCodexImagegenToStdout(prompt: string, outputPath: string, repoRoot: string): number {
    const wrappedPrompt = [
        "Use the current Codex host's built-in $imagegen skill for this request.",
        `Generate one new PNG image, then move or copy the selected result to this exact path: ${outputPath}`,
        "Replace the file at that path if it already exists; do not select an old image as the generated result.",
        `Your final completed response must contain exactly one line: PARAX_IMAGE_SAVED=${outputPath}`,
        "Do not emit that marker until the image file exists.",
        "",
        "Image brief:",
        prompt,
    ].join("\n");
    const result = runCodexImagegen(wrappedPrompt, outputPath, repoRoot);
    process.stdout.write(JSON.stringify(result));
    return result.status === AGENT_RUN_STATUS.OK ? 0 : 1;
}

if (import.meta.main) {
    process.exitCode = agentMain(process.argv.slice(2), true);
}
