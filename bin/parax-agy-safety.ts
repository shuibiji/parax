#!/usr/bin/env bun
/**
 * @fileoverview 处理 AGY Careful 启用请求并核对原生回执
 */
import {agyActive, agySessionDir} from "../lib/safety/agy-session.ts";

/**
 * 区分普通启用请求和 Hook 改写后的本次确认
 * @param argv 控制命令参数
 */
function main(argv: string[]): void {
    const [action, flag, conversationId] = argv;
    if (action !== "careful-enable" || !(argv.length === 1 || (argv.length === 3 && flag === "--confirmed-session"))) {
        throw new Error("usage: parax-agy-safety.ts careful-enable");
    }
    if (conversationId === undefined) {
        console.log(JSON.stringify({requested: true}));
        return;
    }
    if (!agyActive(agySessionDir(conversationId), "careful")) {
        throw new Error("AGY Careful activation not confirmed");
    }
    console.log(JSON.stringify({mode: "careful", active: true, conversationId}));
}

if (import.meta.main) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        console.error(`parax-agy-safety: ${(error as Error).message}`);
        process.exitCode = 1;
    }
}
