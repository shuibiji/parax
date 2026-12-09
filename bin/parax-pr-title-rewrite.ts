#!/usr/bin/env bun
/**
 * @fileoverview 将拉取请求标题改写为当前版本前缀
 */

import {parseVersionValue, VERSION_PATTERN} from "../lib/version-artifact.ts";

// 匹配已有的多段数字版本前缀
const OLD_PREFIX_RE = /^v[0-9]+(\.[0-9]+)+ /;
// 校验三段数字版本
export const NEW_VERSION_RE = VERSION_PATTERN;

/**
 * 将标题改写为指定版本前缀
 * @param newVersion 新版本号
 * @param title 当前标题
 * @returns 带新版本前缀的标题
 */
export function rewriteTitle(newVersion: string, title: string): string {
    if (title.startsWith(`v${newVersion} `)) {
        return title;
    }
    const rest = title.replace(OLD_PREFIX_RE, "");
    return `v${newVersion} ${rest}`;
}

/**
 * 校验参数并输出改写后的标题
 */
function main(): void {
    const args = process.argv.slice(2);
    if (args.length < 2) {
        process.stderr.write("usage: parax-pr-title-rewrite.ts <NEW_VERSION> <CURRENT_TITLE>\n");
        process.exit(2);
    }
    const newVersion = args[0] as string;
    const title = (args[1] as string).replace(/\n+$/, "");
    if (!parseVersionValue(newVersion)) {
        process.stderr.write(`error: NEW_VERSION must be MAJOR.MINOR.PATCH, got: ${newVersion}\n`);
        process.exit(2);
    }
    console.log(rewriteTitle(newVersion, title));
}

if (import.meta.main) {
    main();
}
