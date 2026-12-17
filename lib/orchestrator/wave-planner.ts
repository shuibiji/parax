/**
 * @fileoverview 按前置任务和授权路径将分工排入连续波次
 */
import {posix} from "node:path";
import type {PlannedWave, WaveTaskInput} from "./parallel-types";

/**
 * 将授权路径统一为仓库内的相对路径
 * @param path 文件或目录路径
 */
function relativePath(path: string) {
    const normalized = posix.normalize(path).replace(/\/$/, "");
    if (!path || posix.isAbsolute(path) || normalized === ".." || normalized.startsWith("../")) {
        throw new Error(`Expected a repository-relative path: ${path}`);
    }
    return normalized;
}

/**
 * 按完整路径段判断两项授权是否重叠
 * @param a 已选路径
 * @param b 候选路径
 */
function overlaps(a: string, b: string) {
    return a === b || a === "." || b === "." || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/**
 * 按输入顺序逐波选取前置任务已排完且写路径互斥的任务
 * @param tasks 本轮任务分工
 */
export function planExecutionWaves(tasks: readonly WaveTaskInput[]): PlannedWave[] {
    const pending = new Map<string, WaveTaskInput>();
    for (const task of tasks) {
        if (pending.has(task.taskKey)) {
            throw new Error(`Duplicate task key: ${task.taskKey}`);
        }
        pending.set(task.taskKey, {...task, allowedPaths: task.allowedPaths.map(relativePath), dependsOn: [...task.dependsOn]});
    }
    for (const task of tasks) {
        for (const key of task.dependsOn) {
            if (!pending.has(key)) {
                throw new Error(`Unknown dependency for ${task.taskKey}: ${key}`);
            }
        }
    }

    const waves: PlannedWave[] = [];
    let jobNo = 1;
    while (pending.size) {
        const selected = [];
        const paths: string[] = [];
        for (const task of pending.values()) {
            if (task.dependsOn.some(key => pending.has(key)) || task.allowedPaths.some(b => paths.some(a => overlaps(a, b)))) {
                continue;
            }
            selected.push({...task, jobNo: jobNo++});
            paths.push(...task.allowedPaths);
        }
        if (!selected.length) {
            throw new Error(`Dependency cycle among tasks: ${[...pending.keys()].join(", ")}`);
        }
        // 整波选定后再移出，避免后继任务提前进入同一波
        for (const task of selected) {
            pending.delete(task.taskKey);
        }
        waves.push({wave: waves.length + 1, tasks: selected});
    }
    return waves;
}
