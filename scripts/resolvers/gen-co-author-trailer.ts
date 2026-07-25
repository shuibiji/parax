/**
 * @fileoverview 提交合著者签名行:按目标宿主给出对应模型的 Co-Authored-By。
 *
 * ship 的最终提交(版本 + CHANGELOG 那笔)带一行合著者署名,标明这次提交由哪个
 * AI 宿主协作产出。签名随构建目标变:给 claude 构建就署 Claude,给 codex 构建
 * 就署 Codex——同一份模板,宿主差异在构建期消化,不在运行期分支。
 *
 * 模板里写 {{CO_AUTHOR_TRAILER}},构建时换成这个函数的返回值。
 *
 * 消费方(1 个):ship(sections 与主文件的提交步骤)。
 */
import type {BuildContext} from "./index.ts";

export function genCoAuthorTrailer(ctx: BuildContext): string {
    if (ctx.hostName === "codex") {
        return "Co-Authored-By: OpenAI Codex <noreply@openai.com>";
    }
    return "Co-Authored-By: Claude <noreply@anthropic.com>";
}
