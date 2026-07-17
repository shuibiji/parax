#!/usr/bin/env bun
/**
 * @fileoverview 把 PR/MR 标题改写成以 v<NEW_VERSION> 开头。
 *
 * 用法:  bun bin/parax-pr-title-rewrite.ts <NEW_VERSION> <CURRENT_TITLE>
 * 输出:  改写后的标题(stdout)。
 *
 * 规则:PR 标题必须以 v<NEW_VERSION> 开头。三种情况:
 *   1. 已经以 "v<NEW_VERSION> " 开头 -> 不变。
 *   2. 以别的 "v<数字和点> " 前缀开头 -> 替换前缀。
 *   3. 没有版本前缀 -> 前置 "v<NEW_VERSION> "。
 *
 * 版本前缀正则匹配两段以上点分数字(覆盖 v1.2 / v1.2.3 / v1.2.3.4),
 * 3 段 4 段仓库都通用,但不会误剥 "version 5" 这类普通词。
 *
 * 契约:PR 标题是单行文本。尾随换行剥掉后处理,输出恒定以单个换行结尾
 * (调用方都走 $(...) 命令替换,拿到的就是这个形状);标题中间嵌换行不做
 * 逐行加工。NEW_VERSION 对整串校验,含换行/空白一律拒——那是调用方 bug。
 *
 * 退出码:0 成功;2 = 参数不足或 NEW_VERSION 畸形(调用方 bug)。
 */

/** 旧版本前缀:v + 两段以上点分数字 + 空格。一段的 "v5 " 不算,防误剥。 */
const OLD_PREFIX_RE = /^v[0-9]+(\.[0-9]+)+ /;

/** NEW_VERSION 合法形状:点分数字。带 shell 元字符或空白的是调用方 bug。 */
export const NEW_VERSION_RE = /^[0-9]+(\.[0-9]+)*$/;

/** 三种情况的改写(纯函数):已正确=原样;旧前缀=替换;无前缀=前置。 */
export function rewriteTitle(newVersion: string, title: string): string {
    if (title.startsWith(`v${newVersion} `)) {
        return title;
    }
    const rest = title.replace(OLD_PREFIX_RE, "");
    return `v${newVersion} ${rest}`;
}

function main(): void {
    const args = process.argv.slice(2);
    if (args.length < 2) {
        process.stderr.write("usage: parax-pr-title-rewrite.ts <NEW_VERSION> <CURRENT_TITLE>\n");
        process.exit(2);
    }
    const newVersion = args[0] as string;
    const title = (args[1] as string).replace(/\n+$/, "");
    if (!NEW_VERSION_RE.test(newVersion)) {
        process.stderr.write(`error: NEW_VERSION must be dot-separated digits, got: ${newVersion}\n`);
        process.exit(2);
    }
    console.log(rewriteTitle(newVersion, title));
}

if (import.meta.main) {
    main();
}
