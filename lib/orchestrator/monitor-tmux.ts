/**
 * @fileoverview 通过 tmux 窗格标记复用批次监视器和任务日志窗口
 */
import {execFile} from "node:child_process";
import {join} from "node:path";
import {promisify} from "node:util";
import {PARAX_ENV, readUserConfig} from "../config/settings";

export const MONITOR_NESTED_ENV = "PARAX_MONITOR_NESTED";
export const MONITOR_AUTO_ENV = "PARAX_MONITOR_AUTO";

const exec = promisify(execFile);
const entry = join(import.meta.dir, "../../bin/parax-monitor.ts");
type Env = Readonly<NodeJS.ProcessEnv>;
// 本进程已开窗或复用的批次，关闭自动开窗后仍需收窗
const managedBatches = new Set<string>();

/**
 * 异步调用 tmux，失败时返回空值，保留编排结果
 * @param env 编排环境
 * @param args 传给 tmux 的参数
 */
async function tmux(env: Env, ...args: string[]) {
    try {
        return (await exec("tmux", args, {env})).stdout.trimEnd();
    } catch {
        return null;
    }
}

/**
 * 查询当前会话的窗格归属，收窗时也包括退出后留屏的窗格
 * @param env 编排环境
 * @param options 是否先读自动开窗设置，以及是否只查活窗格
 */
async function panes(env: Env, options: {checkConfig: boolean; liveOnly: boolean}) {
    if (process.platform === "win32" || !env.TMUX) {
        return null;
    }
    try {
        if (options.checkConfig && readUserConfig(env)?.monitor_enabled !== 1) {
            return null;
        }
    } catch {
        return null;
    }
    const filter = options.liveOnly ? ["-f", "#{==:#{pane_dead},0}"] : [];
    const rows = await tmux(env, "list-panes", "-s", "-F", "#{pane_id}\t#{@parax_batch}\t#{@parax_job}\t#{@parax_role}", ...filter);
    return rows?.split("\n").map(row => row.split("\t"));
}

/**
 * 复用活窗格，分屏时保持焦点和已有的放大状态
 * @param batchId 批次编号
 * @param args 监视器入口参数
 * @param jobId 日志所属任务，批次监视器留空
 */
async function openPane(batchId: string, args: string[], jobId?: string): Promise<void> {
    const env = process.env;
    const live = await panes(env, {checkConfig: true, liveOnly: true});
    const role = jobId ? "viewer" : "monitor";
    if (!live) {
        return;
    }
    const existing = live.find(([, batch, job, kind]) => kind === role && batch === batchId && (!jobId || job === jobId));
    if (existing) {
        managedBatches.add(batchId);
        // 续主步使用新的日志文件，只替换原窗格中的跟读进程
        if (jobId) {
            await tmux(env, "respawn-pane", "-k", "-t", existing[0]!, process.execPath, entry, ...args);
        }
        return;
    }
    const size = await tmux(env, "display-message", "-p", "#{window_zoomed_flag} #{pane_width} #{pane_height}");
    const [zoom, width = 0, height = 0] = size?.split(" ").map(Number) ?? [];
    if (zoom !== 0 || width < 80 || height < 20) {
        return;
    }
    const context = [PARAX_ENV.STATE_ROOT, PARAX_ENV.PROJECT_SLUG].flatMap(key => env[key] ? ["-e", `${key}=${env[key]}`] : []);
    if (!jobId) {
        context.push("-e", `${MONITOR_AUTO_ENV}=1`);
    }
    const pane = await tmux(env, "split-window", "-d", "-P", "-F", "#{pane_id}", "-c", process.cwd(), ...context,
        process.execPath, entry, ...args);
    if (!pane) {
        return;
    }
    for (const [key, value] of Object.entries({"@parax_batch": batchId, "@parax_job": jobId, "@parax_role": role})) {
        if (value && await tmux(env, "set-option", "-p", "-t", pane, key, value) === null) {
            await tmux(env, "kill-pane", "-t", pane);
            return;
        }
    }
    managedBatches.add(batchId);
}

/**
 * 为顶层批次自动打开监视器
 * @param batchId 当前批次编号
 */
export async function openMonitorIfEnabled(batchId: string): Promise<void> {
    if (process.env[MONITOR_NESTED_ENV] !== "1") {
        await openPane(batchId, ["--batch", batchId]);
    }
}

/**
 * 用主步已经打开的两个日志文件启动只读窗口
 * @param job 已认领的任务
 * @param owner 受管进程的日志路径
 */
export function openLogViewer(job: {id: string; batch_id: string}, owner: {stdoutPath: string; stderrPath: string}): Promise<void> {
    return openPane(job.batch_id, ["--viewer", owner.stdoutPath, owner.stderrPath, job.id], job.id);
}

/**
 * 列出有活动日志窗口的任务
 * @param env 采样时的会话环境
 * @param batchId 指定批次，省略时查看当前会话
 */
export async function listLiveViewerJobs(env: Env, batchId?: string) {
    const jobs = new Set<string>();
    for (const [, batch, job, role] of await panes(env, {checkConfig: false, liveOnly: true}) ?? []) {
        if (role === "viewer" && job && (!batchId || batch === batchId)) {
            jobs.add(job);
        }
    }
    return jobs;
}

/**
 * 只关闭已完成或已取消批次的自动窗格
 * @param batchId 当前批次编号
 * @param action 批次最终动作
 */
export async function closeBatchPanesIfSettled(batchId: string, action: string | undefined) {
    if (action !== "completed" && action !== "cancelled") {
        return;
    }
    const checkConfig = !managedBatches.has(batchId);
    const windows = await panes(process.env, {checkConfig, liveOnly: false});
    managedBatches.delete(batchId);
    for (const [pane, batch, , role] of windows ?? []) {
        if (batch === batchId && (role === "monitor" || role === "viewer")) {
            await tmux(process.env, "kill-pane", "-t", pane!);
        }
    }
}
