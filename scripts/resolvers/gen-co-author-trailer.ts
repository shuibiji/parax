/**
 * @fileoverview 构建发布提交使用的宿主合著者签名
 */

import type {BuildContext} from "./index.ts";
import {getHostConfig} from "../../hosts/index.ts";

/**
 * 生成发布阶段的宿主合著者签名
 *
 * 由 ship Skill 的提交步骤消费
 * @param ctx 构建上下文
 * @returns 当前宿主配置的合著者签名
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
