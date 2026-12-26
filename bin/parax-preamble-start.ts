#!/usr/bin/env bun
/**
 * @fileoverview 输出会话身份，并为交互会话读取路由偏好和升级通知
 */
import {spawnSync} from "node:child_process";
import {realpathSync} from "node:fs";
import {ALL_HOST_NAMES} from "../hosts";
import type {RoutingHost} from "../lib/platform/skill-routing-rules";
import {readSessionKind} from "../lib/platform/question-fallback.ts";
import {inspectRoutingInstructions} from "../lib/platform/skill-routing-files.ts";
import {assertAbsoluteStateRoot, deriveSlug, getConfigValue} from "../lib/config/settings.ts";
import {runUpgradeCheck} from "../lib/platform/upgrade-check.ts";

/**
 * 读取 Git 的标准输出，查询失败时留空
 * @param args Git 子命令及参数
 */
function git(...args: string[]): string {
    const result = spawnSync("git", args, {encoding: "utf8"});
    return result.status === 0 ? result.stdout.replace(/\n$/, "") : "";
}

/**
 * 按宿主和会话类型输出启动结果
 */
async function main(): Promise<number> {
    const [option, host, ...rest] = process.argv.slice(2);
    if (option !== "--host" || !host || !ALL_HOST_NAMES.includes(host) || rest.length) {
        console.error("Usage: parax-preamble-start.ts --host claude|codex|agy");
        return 1;
    }
    const kind = readSessionKind();
    try {
        assertAbsoluteStateRoot();
        console.log(`SLUG: ${deriveSlug(process.cwd(), false)}`);
    } catch (error) {
        console.error((error as Error).message);
        console.log("ERROR: unable to derive the ParaX project slug.");
        return 1;
    }
    console.log(`BRANCH: ${git("branch", "--show-current") || "unknown"}`);
    console.log(`SESSION_KIND: ${kind}`);
    if (kind === "spawned") {
        return 0;
    }
    try {
        const root = realpathSync(git("rev-parse", "--show-toplevel") || process.cwd());
        const result = inspectRoutingInstructions(host as RoutingHost, root);
        console.log(`HAS_ROUTING: ${result.effective ? "yes" : "no"}`);
        console.log(`ROUTING_STATUS: ${JSON.stringify(result)}`);
    } catch (error) {
        console.log("HAS_ROUTING: error");
        console.error((error as Error).message);
    }
    try {
        console.log(`ROUTING_DECLINED: ${getConfigValue("routing_declined")}`);
    } catch (error) {
        console.error((error as Error).message);
        console.log("ROUTING_DECLINED:");
    }
    try {
        await runUpgradeCheck(false, () => {});
    } catch {
        // 后台检查失败时继续当前工作
    }
    return 0;
}

if (import.meta.main) {
    process.exitCode = await main();
}
