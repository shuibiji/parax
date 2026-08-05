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
import {getHostConfig} from "../../hosts/index.ts";

/**
 * 署名从**宿主配置**取,不在这里硬写。
 *
 * 此前这里硬写了 if/else,而 `hosts/claude.ts:48` 与 `hosts/codex.ts:65` 各自也填了
 * `coAuthorTrailer` —— 两个真相源,恰好写得一样,谁都没消费那个字段。改了宿主配置,
 * 产物里的署名不会跟着变,而且没有任何报错:配置改了等于没改。
 *
 * 宿主配置没填这个字段时**直接报错**,不回退到 Claude 署名 —— 把 codex 构建静默
 * 署成 Claude,正是这条改动要根除的那个病。理由同 `hosts/index.ts:28`
 * 对未知宿主抛错:静默回退会把错的东西悄悄构建成默认产物。
 */
export function genCoAuthorTrailer(ctx: BuildContext): string {
    const host = ctx.hostName ?? "claude";
    const trailer = getHostConfig(host).coAuthorTrailer;
    if (!trailer) {
        throw new Error(
            `Host '${host}' has no coAuthorTrailer in its config. ` +
            "Add one to hosts/<name>.ts — silently signing its commits as another " +
            "host misattributes every commit that host produces.",
        );
    }
    return trailer;
}
