#!/usr/bin/env bun
/**
 * @fileoverview 将 Pretext 模板写入独立 HTML 文件
 */

import {join} from "node:path";

import {writeStandalonePretextHtml} from "../lib/pretext-artifact.ts";

/**
 * 处理模板内联命令
 * @returns 进程退出码
 */
function main(): number {
    const [command, templatePath, targetPath, ...rest] = process.argv.slice(2);
    if (command !== "inline" || !templatePath || !targetPath || rest.length > 0) {
        throw new Error("usage: parax-design-html.ts inline <template.html> <target.html>");
    }
    const runtimeRoot = process.env["PARAX_ROOT"]?.trim() || join(import.meta.dir, "..");
    const result = writeStandalonePretextHtml({
        templatePath,
        targetPath,
        bundlePath: join(runtimeRoot, "assets", "pretext", "pretext.js"),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
}

if (import.meta.main) {
    try {
        process.exitCode = main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    }
}
