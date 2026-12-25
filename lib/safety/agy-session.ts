/**
 * @fileoverview 定位 AGY 安全会话，核对启用记录并清理过期目录
 */
import {lstatSync, readFileSync, readdirSync, rmSync, utimesSync} from "node:fs";
import {dirname, join} from "node:path";
import {assertAbsoluteStateRoot, paraxStateRoot} from "../config/settings.ts";

/**
 * 用可直接追加到命令行的原生会话编号定位状态目录
 * @param id 原生会话编号
 */
export function agySessionDir(id: string): string {
    assertAbsoluteStateRoot();
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) {
        throw new Error("AGY conversation identity is invalid");
    }
    return join(paraxStateRoot(), "agy-hooks", "sessions", `session-${id}`);
}

/**
 * 核对启用记录并更新活跃会话的时间
 * @param dir 当前会话目录
 * @param mode 保护类型
 */
export function agyActive(dir: string, mode: "careful" | "freeze"): boolean {
    const path = join(dir, mode);
    const marker = lstatSync(path, {throwIfNoEntry: false});
    if (!marker) {
        return false;
    }
    if (!marker.isFile() || readFileSync(path, "utf8") !== "active\n") {
        throw new Error(`Invalid AGY ${mode} activation record`);
    }
    const now = new Date();
    utimesSync(dir, now, now);
    return true;
}

/**
 * 会话开始时清理超过七天未使用的其他会话
 * @param id 正在启动的会话编号
 */
export function cleanAgySessions(id: string): void {
    const current = agySessionDir(id);
    const root = dirname(current);
    if (!lstatSync(root, {throwIfNoEntry: false})) {
        return;
    }
    const cutoff = Date.now() - 7 * 86400000;
    for (const entry of readdirSync(root, {withFileTypes: true})) {
        const path = join(root, entry.name);
        if (!entry.isDirectory() || !entry.name.startsWith("session-")) {
            continue;
        }
        if (path === current) {
            const now = new Date();
            utimesSync(current, now, now);
            continue;
        }
        const stats = lstatSync(path, {throwIfNoEntry: false});
        if (stats && stats.mtimeMs < cutoff) {
            rmSync(path, {recursive: true, force: true});
        }
    }
}
