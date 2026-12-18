/**
 * @fileoverview 探测受管进程、回收进程树并限时排空输出管道
 */
import {readdirSync, readFileSync} from "node:fs";
import type {ProcessLivenessProbe} from "./job-types";

/**
 * 读取 Linux 进程状态和组号，跳过带空格或括号的进程名
 * @param pid 进程号
 */
function linuxStat(pid: number) {
    try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const [state, , group] = stat.slice(stat.lastIndexOf(")") + 2).split(" ", 3);
        return {alive: state !== "Z" && state !== "X", group: Number(group)};
    } catch {
        return null;
    }
}

/**
 * 向进程或进程组发信号，区分无权限和目标已退出
 * @param target 正数为进程号，负数为进程组号
 * @param signal 信号名，零表示探活
 */
function send(target: number, signal: NodeJS.Signals | 0) {
    try {
        process.kill(target, signal);
        return true;
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ESRCH" || (signal === 0 && code === "EPERM")) {
            return code === "EPERM";
        }
        throw error;
    }
}

/**
 * 判断进程或同组成员是否仍在运行
 * @param pid 受管进程号
 * @param processGroupId 独立进程组号
 */
export const isProcessAlive: ProcessLivenessProbe = (pid, processGroupId) => {
    const linux = process.platform === "linux";
    if (pid > 0 && send(pid, 0) && (!linux || linuxStat(pid)?.alive !== false)) {
        return true;
    }
    if (!processGroupId || process.platform === "win32" || !send(-processGroupId, 0)) {
        return false;
    }
    // 组长已退，排除只剩僵尸的进程组
    return !linux || readdirSync("/proc").some((name) => {
        const stat = Number(name) ? linuxStat(Number(name)) : null;
        return stat?.group === processGroupId && stat.alive;
    });
};

/**
 * 在父进程退出前记下后代，便于回收后核对已另建进程组的成员
 * @param pid 受管进程号
 * @param known 本次调用已见的后代进程号
 */
export async function collectDescendants(pid: number, known: Set<number>) {
    if (process.platform === "linux") {
        const pending = [pid];
        for (const parent of pending) {
            const tasks = `/proc/${parent}/task`;
            try {
                for (const tid of readdirSync(tasks)) {
                    const children = readFileSync(`${tasks}/${tid}/children`, "utf8").trim();
                    if (children) {
                        pending.push(...children.split(" ").map(Number));
                    }
                }
            } catch {
                // 进程或线程已退出，保留此前观察到的后代
            }
        }
        for (const child of pending.slice(1)) {
            known.add(child);
        }
        return;
    }
    const command = process.platform === "win32"
        ? ["powershell.exe", "-NoProfile", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }']
        : ["ps", "-A", "-o", "pid=,ppid="];
    const child = Bun.spawn(command, {stdout: "pipe", stderr: "ignore"});
    const children = new Map<number, number[]>();
    for (const line of (await new Response(child.stdout).text()).trim().split("\n")) {
        const [id, parent] = line.trim().split(/\s+/).map(Number);
        if (id && parent) {
            const siblings = children.get(parent) ?? [];
            siblings.push(id);
            children.set(parent, siblings);
        }
    }
    const pending = [pid];
    for (const parent of pending) {
        for (const id of children.get(parent) ?? []) {
            known.add(id);
            pending.push(id);
        }
    }
}

/**
 * 按继承的受管标记找回组长退出前已脱组的进程
 * @param pid 本次调用的组长进程号
 * @param marker 受管任务环境变量的完整键值对
 * @param known 已记录的后代进程号
 */
async function collectDetached(pid: number, marker: string, known: Set<number>) {
    if (process.platform === "linux") {
        for (const id of readdirSync("/proc").map(Number)) {
            if (!(id > pid) || known.has(id)) {
                continue;
            }
            const stat = linuxStat(id);
            if (!stat?.alive || stat.group <= pid) {
                continue;
            }
            try {
                if (readFileSync(`/proc/${id}/environ`, "utf8").split("\0").includes(marker)) {
                    known.add(id);
                }
            } catch {
                // 进程刚退出或环境不可读时保留已有归属记录
            }
        }
        return;
    }
    const list = Bun.spawn(["ps", "-A", "-o", "pid=,pgid="], {stdout: "pipe", stderr: "ignore"});
    const ids = (await new Response(list.stdout).text()).trim().split("\n").map(line => line.trim().split(/\s+/).map(Number))
        .filter(([id, group]) => id! > pid && group! > pid).map(([id]) => id);
    if (ids.length) {
        const ps = Bun.spawn(["ps", "eww", "-p", ids.join(","), "-o", "pid=,command="], {stdout: "pipe", stderr: "ignore"});
        for (const line of (await new Response(ps.stdout).text()).trim().split("\n")) {
            const fields = line.trim().split(/\s+/);
            if (fields.includes(marker)) {
                known.add(Number(fields[0]));
            }
        }
    }
}

/**
 * 回收受管进程树，返回仍存活的后代供父控阻止并发重写
 * @param pid 受管进程号
 * @param processGroupId 独立进程组号
 * @param graceMs 允许进程自行退出的毫秒数
 * @param marker 受管任务环境变量的完整键值对
 */
export async function terminateProcessTree(pid: number, processGroupId?: number | null, graceMs = 5000, marker?: string) {
    const descendants = new Set<number>();
    if (process.platform === "win32") {
        // Windows 保留父进程号，组长先退出时仍可逐棵回收子树
        await collectDescendants(pid, descendants);
        for (const id of [pid, ...descendants]) {
            if (isProcessAlive(id)) {
                await Bun.spawn(["taskkill", "/PID", String(id), "/T", "/F"], {stdout: "ignore", stderr: "ignore"}).exited;
            }
        }
    } else if (isProcessAlive(pid, processGroupId)) {
        await collectDescendants(pid, descendants);
        const target = processGroupId ? -processGroupId : pid;
        send(target, "SIGTERM");
        const deadline = Date.now() + graceMs;
        while (isProcessAlive(pid, processGroupId)) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                send(target, "SIGKILL");
                await Bun.sleep(10);
                break;
            }
            await Bun.sleep(Math.min(50, remaining));
        }
    }
    if (marker && process.platform !== "win32") {
        await collectDetached(pid, marker, descendants);
    }
    return {escapedDescendants: [...descendants].filter((id) => isProcessAlive(id))};
}

/**
 * 立即泵读字节，进程退出后才开始计算排空时限
 * @param stream 标准输出或错误流
 * @param onChunk 每批字节的写入操作
 * @param timeoutMs 退出后最多等待的毫秒数
 * @param exited 受管进程的退出通知，省略时直接排空
 */
export async function drainStreamWithTimeout(stream: ReadableStream<Uint8Array>, onChunk: (chunk: Uint8Array) => void,
    timeoutMs = 2000, exited: Promise<unknown> = Promise.resolve()) {
    const reader = stream.getReader();
    const readLoop = (async () => {
        while (true) {
            const {done, value} = await reader.read();
            if (done) {
                return true;
            }
            onChunk(value);
        }
    })();
    if (!await Promise.race([readLoop, exited.then(() => Bun.sleep(timeoutMs))])) {
        await reader.cancel();
    }
}
