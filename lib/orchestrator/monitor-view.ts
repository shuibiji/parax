/**
 * @fileoverview 在后台只读采样本机编排和恢复记录，按终端按键刷新监视器
 */
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {emitKeypressEvents, type Key} from "node:readline";
import type {Readable, Writable} from "node:stream";
import {inspectClaudeRecovery} from "../recovery/claude-recovery";
import {inspectCodexRecovery} from "../recovery/codex-recovery";
import {projectStateDir, withParaxDbReadOnly} from "../db";
import {deriveSlug, paraxStateRoot} from "../config/settings";
import {workerBatch} from "./runtime-store";
import {ACTIVE_RUN_STATUS_SQL, DEFAULT_MAX_CONCURRENCY, JOB_STATUS, LOG_TAIL_BYTES, RUN_STATUS, runLogPath} from "./runtime-types";
import {listLiveViewerJobs, MONITOR_AUTO_ENV} from "./monitor-tmux";

interface MonitorJobRow {
    jobNo: number;
    jobId: string;
    batchId: string;
    skill: string;
    agent: string;
    branch: string | null;
    hasPane: boolean;
    status: string;
    elapsed: string;
    reviewStatus: string | null;
    reviewHost: string | null;
    reviewElapsed: string | null;
    detail: string;
    runId: string | null;
    stdoutTail: string;
    stderrTail: string;
}

interface MonitorRecoveryRow {
    host: "claude" | "codex";
    sessionId: string;
    status: string;
    failures: number;
    lastError: string | null;
    note: string;
}

interface MonitorSnapshot {
    activeSlots: number;
    maxConcurrency: number;
    jobs: MonitorJobRow[];
    recovery: MonitorRecoveryRow[];
    emptyNotice?: string;
}

export interface MonitorViewState {
    mode: "dock" | "mini" | "zoom";
    scroll: number;
    selectedJobId: string | null;
    cols: number;
    rows: number;
}

interface MonitorRequest {
    batchId?: string;
    selectedJobId?: string | null;
}

type JobData = Pick<MonitorJobRow, "jobNo" | "jobId" | "batchId" | "skill" | "agent" | "branch" | "status"
    | "detail" | "runId" | "reviewStatus" | "reviewHost"> & {
    created: string;
    finished: string | null;
    reviewStart: string | null;
    reviewEnd: string | null;
};

/**
 * 按分秒显示任务或复核耗时
 * @param start 创建时间
 * @param end 结束时间，进行中时为空
 * @param now 采样时间
 */
function elapsed(start: string, end: string | null, now: number): string {
    const seconds = Math.floor(((end ? Date.parse(end) : now) - Date.parse(start)) / 1000);
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * 读取日志尾部并去除终端控制序列
 * @param path 当前调用的日志路径
 */
async function logTail(path: string): Promise<string> {
    const file = Bun.file(path);
    const end = file.size;
    if (!end) {
        return "";
    }
    return Bun.stripANSI(await file.slice(Math.max(0, end - LOG_TAIL_BYTES), end).text());
}

// macOS 和 Windows 查询 Claude 进程时需要调用系统工具
let claudeCache: {root: string; until: number; records: ReturnType<typeof inspectClaudeRecovery>["records"]} | undefined;

/**
 * 汇总两个宿主的恢复记录
 * @param env 宿主状态目录环境
 * @param root 状态根目录
 */
function recoveryRows(env: Readonly<NodeJS.ProcessEnv>, root: string): MonitorRecoveryRow[] {
    const now = Date.now();
    if (!claudeCache || claudeCache.root !== root || now >= claudeCache.until) {
        const slow = process.platform === "darwin" || process.platform === "win32";
        claudeCache = {root, until: now + (slow ? 5000 : 0), records: inspectClaudeRecovery(env).records};
    }
    const rows: MonitorRecoveryRow[] = [];
    for (const [host, records] of [["claude", claudeCache.records], ["codex", inspectCodexRecovery(env).records]] as const) {
        for (const {sessionId, status, failures, lastError} of records) {
            const note = `failures: ${failures}  lastError: ${lastError ?? "-"}`;
            rows.push({host, sessionId, status, failures, lastError, note: Bun.stripANSI(note)});
        }
    }
    return rows;
}

/**
 * 在同一只读事务中取得全机槽位和项目任务，离开事务后读取选中任务的日志
 * @param slug 当前项目代号
 * @param request 批次和选中任务
 * @param env 本机状态目录环境
 */
export async function buildMonitorSnapshot(
    slug: string, request: MonitorRequest = {}, env: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<MonitorSnapshot> {
    const root = paraxStateRoot(env);
    const {parallelBatch: linkedBatch, ...data} = withParaxDbReadOnly(root, (db, version) => {
        if (version < 4) {
            return null;
        }
        return db.transaction(() => {
            const slots = db.query<{activeSlots: number; maxConcurrency: number}, []>(`SELECT
                (SELECT count(*) FROM parax_job_runs WHERE ${ACTIVE_RUN_STATUS_SQL}) AS activeSlots,
                coalesce((SELECT max_concurrency FROM parax_user_configs WHERE user_id =
                    (SELECT state_value FROM parax_local_state WHERE state_key = 'current_user_id')), ${DEFAULT_MAX_CONCURRENCY}) AS maxConcurrency`).get()!;
            // 自动父控在并行调用返回前只持有集成进程号
            let parallelBatch: string | null = null;
            if (request.batchId && env[MONITOR_AUTO_ENV] === "1") {
                const parent = db.query<{project_id: string; batch: string | null; pid: number | null}, [string, string]>(`SELECT
                    j.project_id, j.result_summary_json->>'parallelBatch' AS batch, j.result_summary_json->>'workerPid' AS pid
                    FROM parax_jobs j JOIN parax_projects p ON p.id = j.project_id
                    WHERE p.slug = ? AND j.batch_id = ? AND j.job_no = 1 AND j.workflow_mode = 'auto'`).get(slug, request.batchId);
                parallelBatch = parent?.batch ?? null;
                if (!parallelBatch && parent?.pid) {
                    parallelBatch = workerBatch(db, parent.project_id, parent.pid) ?? null;
                }
            }
            const jobs = db.query<JobData, [string, string | null, string | null]>(`SELECT j.id AS jobId, j.job_no AS jobNo,
                j.batch_id AS batchId, j.skill_name AS skill, j.agent_code AS agent, j.worktree_branch AS branch,
                j.status, j.assignment AS detail, j.created_at AS created,
                CASE WHEN j.status IN ('completed','failed','cancelled') THEN j.updated_at END AS finished,
                (SELECT id FROM parax_job_runs WHERE job_id = j.id ORDER BY run_no DESC LIMIT 1) AS runId,
                r.status AS reviewStatus, r.agent_code AS reviewHost, r.created_at AS reviewStart, r.finished_at AS reviewEnd
                FROM parax_jobs j JOIN parax_projects p ON p.id = j.project_id
                LEFT JOIN parax_job_runs r ON r.id = (SELECT id FROM parax_job_runs
                    WHERE job_id = j.id AND run_kind = 'review' ORDER BY run_no DESC LIMIT 1)
                WHERE p.slug = ?1 AND (?2 IS NULL OR j.batch_id IN (?2, ?3))
                ORDER BY CASE WHEN j.status IN ('blocked','failed') THEN 0
                    WHEN j.status IN ('gate_pending','merge_pending') THEN 1
                    WHEN j.status IN ('running','reviewing') THEN 2 WHEN j.status = 'queued' THEN 3 ELSE 4 END,
                    j.batch_id, j.job_no`).all(slug, request.batchId ?? null, parallelBatch);
            return {...slots, jobs, parallelBatch};
        }).deferred();
    }, "snapshot") ?? {activeSlots: 0, maxConcurrency: DEFAULT_MAX_CONCURRENCY, jobs: [], parallelBatch: null};
    const live = await listLiveViewerJobs(linkedBatch ? undefined : request.batchId);
    const now = Date.now();
    const jobs = data.jobs.map(({created, finished, reviewStart, reviewEnd, ...row}) => ({
        ...row, hasPane: live.has(row.jobId), detail: Bun.stripANSI(row.detail), elapsed: elapsed(created, finished, now),
        reviewElapsed: reviewStart ? elapsed(reviewStart, reviewEnd, now) : null, stdoutTail: "", stderrTail: "",
    }));
    const selected = jobs.find(job => job.jobId === request.selectedJobId) ?? jobs[0];
    if (selected?.runId) {
        const logs = join(projectStateDir(root, slug), "logs");
        selected.stdoutTail = await logTail(runLogPath(logs, selected.runId, "stdout"));
        selected.stderrTail = await logTail(runLogPath(logs, selected.runId, "stderr"));
    }
    return {...data, jobs, recovery: recoveryRows(env, root), emptyNotice: "No jobs found."};
}

if (!Bun.isMainThread && Bun.main === import.meta.path) {
    const slug = deriveSlug(process.cwd(), false);
    addEventListener("message", async ({data}) => {
        try {
            postMessage(await buildMonitorSnapshot(slug, data));
        } catch (error) {
            postMessage(error);
        }
    });
}

// 监视器共用的终端配色与文字样式
const ANSI = {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[38;5;244m",
    text: "\x1b[38;5;252m",
    white: "\x1b[38;5;255m",
    cyan: "\x1b[38;5;80m",
    blue: "\x1b[38;5;75m",
    green: "\x1b[38;5;78m",
    amber: "\x1b[38;5;214m",
    red: "\x1b[38;5;203m",
    line: "\x1b[38;5;238m",
    bgBar: "\x1b[48;5;235m",
    bgSel: "\x1b[48;5;237m",
    bgRedPill: "\x1b[48;5;52m\x1b[38;5;217m\x1b[1m",
    bgAmberPill: "\x1b[48;5;58m\x1b[38;5;222m\x1b[1m",
};

const DOCK_ROWS = 6;
const graphemes = new Intl.Segmenter(undefined, {granularity: "grapheme"});

/**
 * 按终端显示列数截取单行文本，保留完整字符和省略号
 * @param s 原始文本
 * @param width 可用宽度
 */
function clip(s: string, width: number): string {
    if (width <= 0) {
        return "";
    }
    const text = s.replace(/\r\n|[\r\n\t]/g, " ");
    if (Bun.stringWidth(text) <= width) {
        return text;
    }
    const plain = Bun.stripANSI(text);
    let used = 0;
    for (const {segment, index} of graphemes.segment(plain)) {
        used += Bun.stringWidth(segment);
        if (used >= width) {
            return plain.slice(0, index) + "…";
        }
    }
    return plain;
}

/**
 * 裁剪超宽文本并在右侧补齐列宽
 * @param s 待对齐的文本
 * @param width 目标列宽
 */
function padRight(s: string, width: number): string {
    const text = clip(s, width);
    return text + " ".repeat(width - Bun.stringWidth(text));
}

/**
 * 按任务或调用状态选取文字颜色
 * @param status 当前状态
 */
function statusColor(status: string): string {
    if (status === JOB_STATUS.RUNNING || status === JOB_STATUS.REVIEWING || status === RUN_STATUS.STARTING) {
        return ANSI.blue;
    }
    if (status === JOB_STATUS.BLOCKED || status === JOB_STATUS.FAILED || status === RUN_STATUS.INTERRUPTED
        || status === RUN_STATUS.AUTH_FAILED || status === RUN_STATUS.QUOTA_EXCEEDED
        || status === RUN_STATUS.NETWORK_ERROR || status === RUN_STATUS.UNAVAILABLE) {
        return ANSI.red;
    }
    if (status === JOB_STATUS.GATE_PENDING || status === JOB_STATUS.MERGE_PENDING
        || status === RUN_STATUS.RATE_LIMITED || status === RUN_STATUS.NO_CONTENT || status === RUN_STATUS.TIMEOUT) {
        return ANSI.amber;
    }
    if (status === JOB_STATUS.COMPLETED || status === RUN_STATUS.OK) {
        return ANSI.green;
    }
    return ANSI.dim;
}

/**
 * 选取宿主名称的颜色
 * @param agent 宿主代号
 */
function agentColor(agent: string): string {
    let color = ANSI.blue;
    if (agent === "agy") {
        color = ANSI.green;
    } else if (agent === "claude") {
        color = ANSI.amber;
    }
    return color;
}

/**
 * 显示全机槽位的占用比例和数量
 * @param active 已占用槽位数
 * @param max 并发上限
 */
function slotMeter(active: number, max: number): string {
    const cells = Math.min(Math.max(max, 1), 8);
    const filled = Math.min(cells, Math.round((active / Math.max(max, 1)) * cells));
    const on = `${ANSI.blue}${"▪".repeat(filled)}${ANSI.reset}`;
    const off = `${ANSI.line}${"▪".repeat(cells - filled)}${ANSI.reset}`;
    return `${on}${off} ${ANSI.white}${ANSI.bold}${active}/${max}${ANSI.reset}`;
}

/**
 * 汇总需要关注的任务和恢复记录数量
 * @param snap 当前监控快照
 */
function summaryBadges(snap: MonitorSnapshot): string[] {
    /**
     * 统计指定状态的任务数
     * @param status 任务状态
     */
    const count = (status: string) => snap.jobs.filter(j => j.status === status).length;
    const blocked = count(JOB_STATUS.BLOCKED);
    const gate = count(JOB_STATUS.GATE_PENDING);
    const merge = count(JOB_STATUS.MERGE_PENDING);
    const failed = count(JOB_STATUS.FAILED);
    const parts: string[] = [];
    if (blocked) {
        parts.push(`${ANSI.bgRedPill} ${blocked} blocked ${ANSI.reset}`);
    }
    if (gate) {
        parts.push(`${ANSI.bgAmberPill} ${gate} gate_pending ${ANSI.reset}`);
    }
    if (merge) {
        parts.push(`${ANSI.bgAmberPill} ${merge} merge_pending ${ANSI.reset}`);
    }
    if (failed) {
        parts.push(`${ANSI.bgRedPill} ${failed} failed ${ANSI.reset}`);
    }
    if (snap.recovery.length) {
        parts.push(`${ANSI.dim}recovery: ${snap.recovery.length}${ANSI.reset}`);
    }
    return parts;
}

/**
 * 按复核状态计数，启动中的调用计入运行中
 * @param snap 当前监控快照
 */
function reviewSummary(snap: MonitorSnapshot): string {
    const counts = new Map<string, number>();
    for (const {reviewStatus} of snap.jobs) {
        if (reviewStatus) {
            const status = reviewStatus === RUN_STATUS.STARTING ? RUN_STATUS.RUNNING : reviewStatus;
            counts.set(status, (counts.get(status) ?? 0) + 1);
        }
    }
    const parts = Array.from(counts, ([status, n]) => `${statusColor(status)}${n} ${status}${ANSI.reset}`);
    return `${ANSI.dim}review:${ANSI.reset} ${parts.length ? parts.join(`${ANSI.dim} · ${ANSI.reset}`) : `${ANSI.dim}0${ANSI.reset}`}`;
}

/**
 * 窄屏依次省去次要列，剩余空间留给任务详情
 * @param leftW 任务列表可用宽度
 */
function computeWidths(leftW: number) {
    const widths = {NO: 4, PANE: 4, SKILL: 11, AGENT: 6, BRANCH: 16, STATUS: 13, TIME: 5, REVIEW: 11};
    // 每列前占一格，首列前用来标记选中项
    let spare = leftW - Object.values(widths).reduce((sum, w) => sum + w + 1, 0);
    for (const name of ["BRANCH", "REVIEW", "TIME", "PANE", "AGENT", "SKILL"] as const) {
        if (spare >= 0) {
            break;
        }
        spare += widths[name] + 1;
        widths[name] = 0;
    }
    return {...widths, DETAIL: spare > "DETAIL".length ? spare - 1 : 0};
}

/**
 * 用相同的列宽排版表头和任务行
 * @param j 当前任务，空值表示表头
 * @param selected 是否选中
 * @param widths 各列宽度
 */
function renderJobRow(j: MonitorJobRow | null, selected: boolean, widths: ReturnType<typeof computeWidths>): string {
    const bg = selected ? ANSI.bgSel : "";
    const bar = selected ? `${ANSI.blue}▌${ANSI.reset}` : " ";
    const cells: Record<keyof typeof widths, [string, string]> | null = j && {
        NO: [ANSI.dim, `#${j.jobNo}`],
        PANE: [j.hasPane ? ANSI.cyan : ANSI.dim, j.hasPane ? "live" : "-"],
        SKILL: [ANSI.text, j.skill],
        AGENT: [agentColor(j.agent), j.agent],
        BRANCH: [ANSI.white, j.branch ?? "-"],
        STATUS: [statusColor(j.status), j.status],
        TIME: [ANSI.dim, j.elapsed],
        REVIEW: [statusColor(j.reviewStatus ?? "-"), j.reviewStatus ?? "-"],
        DETAIL: [ANSI.dim, j.detail],
    };
    const cols: string[] = [];
    for (const name of Object.keys(widths) as (keyof typeof widths)[]) {
        if (widths[name]) {
            const [color, text] = cells?.[name] ?? [ANSI.dim, name];
            cols.push(`${color}${padRight(text, widths[name])}${ANSI.reset}`);
        }
    }
    return `${bg}${bar}${cols.join(" ")}${ANSI.reset}`;
}

/**
 * 在标题栏显示槽位、任务概况和视图图标
 * @param snap 当前监控快照
 * @param state 终端视图状态
 * @param rangeLabel 当前可见的任务范围
 */
function renderHeader(snap: MonitorSnapshot, state: MonitorViewState, rangeLabel: string): string {
    const title = `${ANSI.cyan}${ANSI.bold}parax monitor${ANSI.reset}`;
    const range = rangeLabel ? `${ANSI.blue}[${rangeLabel}]${ANSI.reset}` : "";
    const slots = `${ANSI.text}slots ${slotMeter(snap.activeSlots, snap.maxConcurrency)}`;
    const jobs = `${ANSI.dim}jobs ${snap.jobs.length}${ANSI.reset}`;
    let left = ` ${[title, slots, jobs, range].filter(Boolean).join("  ")}`;
    let icons = `${ANSI.cyan}▾ ⤢${ANSI.reset}`;
    if (state.mode === "mini") {
        icons = `${ANSI.cyan}▸ ⤢${ANSI.reset}`;
    } else if (state.mode === "zoom") {
        icons = `${ANSI.cyan}⤡${ANSI.reset}`;
    }
    const review = reviewSummary(snap);
    const badges = summaryBadges(snap);
    let right = `${[...badges, review, icons].join("  ")} `;
    // 空间不足时优先保留可见范围和复核计数
    if (Bun.stringWidth(left + right) >= state.cols) {
        right = `${review}  ${icons} `;
        if (Bun.stringWidth(left + right) >= state.cols) {
            left = ` ${range || title}`;
        }
    }
    const gap = Math.max(1, state.cols - Bun.stringWidth(left + right));
    return `${ANSI.bgBar}${clip(left + " ".repeat(gap) + right, state.cols)}${ANSI.reset}`;
}

/**
 * 去掉末尾换行产生的空行，保留日志内部的换行
 * @param tail 单条日志流的尾部文本
 */
function logLines(tail: string): string[] {
    const text = tail.replace(/[\r\n]+$/, "");
    return text ? text.split(/\r?\n/) : [];
}

/**
 * 显示选中任务的复核信息和日志尾部
 * @param job 当前选中的任务
 * @param width 详情区宽度
 * @param height 详情区行数
 */
function renderDetailLines(job: MonitorJobRow | undefined, width: number, height: number): string[] {
    const lines: string[] = [];
    if (!job) {
        lines.push(`${ANSI.dim}${clip("No job selected.", width)}${ANSI.reset}`);
    } else {
        lines.push(`${ANSI.blue}${clip(`#${job.jobNo} · ${job.skill} · ${job.agent} · ${job.status}`, width)}${ANSI.reset}`);
        const revText = job.reviewStatus
            ? `${job.reviewStatus} (${job.reviewHost ?? "review"} silent, ${job.reviewElapsed ?? "-"})`
            : "-";
        lines.push(`${ANSI.text}${clip(`${job.branch ?? "-"} · ${job.detail}`, width)}${ANSI.reset}`);
        const stderr = logLines(job.stderrTail);
        const stdout = logLines(job.stdoutTail);
        // 每条有内容的流至少留一行，没有日志时留一行提示
        const headerRows = height - (stderr.length && stdout.length ? 2 : 1);
        if (headerRows >= 3) {
            lines.push(`${ANSI.dim}${clip(`review: ${revText}`, width)}${ANSI.reset}`);
        }
        if (headerRows >= 4) {
            lines.push(`${ANSI.line}${"─".repeat(width)}${ANSI.reset}`);
        }
        if (!stderr.length && !stdout.length) {
            lines.push(`${ANSI.dim}${clip("(no run log yet)", width)}${ANSI.reset}`);
        } else {
            const avail = height - lines.length;
            const errRows = Math.min(stderr.length, Math.max(1, avail - stdout.length));
            for (const line of stderr.slice(-errRows)) {
                lines.push(`${ANSI.dim}${clip(`[stderr] ${line}`, width)}${ANSI.reset}`);
            }
            for (const line of stdout.slice(-(avail - errRows))) {
                lines.push(`${ANSI.dim}${clip(`[stdout] ${line}`, width)}${ANSI.reset}`);
            }
        }
    }
    while (lines.length < height) {
        lines.push("");
    }
    return lines.slice(0, height).map(line => padRight(line, width));
}

/**
 * 按可用行数显示宿主恢复记录
 * @param recs 两个宿主的恢复记录
 * @param width 恢复区宽度
 * @param height 恢复区行数
 */
function renderRecoveryLines(recs: MonitorRecoveryRow[], width: number, height: number): string[] {
    const lines: string[] = [
        `${ANSI.blue}${clip(`recovery status (${recs.length})`, width)}${ANSI.reset}`,
    ];
    for (const r of recs) {
        const line = `${r.host}  ${r.sessionId}  [${r.status}]  ${r.note}`;
        lines.push(`${ANSI.text}${clip(line, width)}${ANSI.reset}`);
    }
    while (lines.length < height) {
        lines.push("");
    }
    return lines.slice(0, height).map(line => padRight(line, width));
}

/**
 * 根据终端视图渲染一帧只读监控画面
 * @param snap 当前监控快照
 * @param state 视图模式、选中任务、滚动位置和终端尺寸
 */
export function renderMonitorFrame(snap: MonitorSnapshot, state: MonitorViewState): string {
    const {cols} = state;
    const total = snap.jobs.length;
    const selected = snap.jobs.find(j => j.jobId === state.selectedJobId) ?? snap.jobs[0];

    if (state.mode === "mini") {
        return renderHeader(snap, state, "");
    }

    if (state.mode === "zoom") {
        const botHeight = Math.max(5, Math.min(8, Math.floor((state.rows - 3) * 0.3)));
        const listHeight = Math.max(3, state.rows - 3 - botHeight);
        const widths = computeWidths(cols - 2);
        const visStart = Math.min(Math.max(0, state.scroll), Math.max(0, total - 1));
        const bodyRows: string[] = [];
        let end = visStart;
        while (end < total && bodyRows.length < listHeight) {
            const j = snap.jobs[end++]!;
            bodyRows.push(padRight(renderJobRow(j, selected?.jobId === j.jobId, widths), cols));
            if (j.reviewStatus && bodyRows.length < listHeight) {
                const child = `   ${ANSI.dim}└ run review  ${j.reviewHost ?? "-"}  silent  ${j.reviewElapsed ?? "-"}  ${ANSI.reset}${statusColor(j.reviewStatus)}${j.reviewStatus}${ANSI.reset}${ANSI.dim}  0 panes${ANSI.reset}`;
                bodyRows.push(padRight(child, cols));
            }
        }
        if (!total && snap.emptyNotice) {
            bodyRows.push(padRight(` ${ANSI.dim}${clip(snap.emptyNotice, cols - 2)}${ANSI.reset}`, cols));
        }
        while (bodyRows.length < listHeight) {
            bodyRows.push("");
        }
        const range = total ? `${visStart + 1}-${end}/${total}` : "";
        const rule = `${ANSI.line}${"─".repeat(cols)}${ANSI.reset}`;
        const out = [renderHeader(snap, state, range), padRight(renderJobRow(null, false, widths), cols), rule, ...bodyRows, rule];
        if (snap.recovery.length > 0) {
            const leftW = Math.floor(cols * 0.56);
            const rightW = Math.max(0, cols - leftW - 3);
            const dLines = renderDetailLines(selected, leftW, botHeight - 1);
            const rLines = renderRecoveryLines(snap.recovery, rightW, botHeight - 1);
            for (let i = 0; i < dLines.length; i++) {
                out.push(clip(`${dLines[i]} ${ANSI.line}│${ANSI.reset} ${rLines[i]}`, cols));
            }
        } else {
            out.push(...renderDetailLines(selected, cols, botHeight - 1));
        }
        return out.join("\n");
    }

    // 默认 dock：固定 1 行标题 + 6 行 Jobs + 右侧详情尾日志
    const leftW = Math.floor(cols * 0.66);
    const rightW = Math.max(0, cols - leftW - 3);
    const maxScroll = Math.max(0, total - DOCK_ROWS);
    const scroll = Math.min(Math.max(0, state.scroll), maxScroll);
    const vis = snap.jobs.slice(scroll, scroll + DOCK_ROWS);
    const rangeLabel = total > DOCK_ROWS ? `${scroll + 1}-${Math.min(scroll + DOCK_ROWS, total)}/${total}` : "";
    const out: string[] = [renderHeader(snap, state, rangeLabel)];
    const widths = computeWidths(leftW);

    const leftLines: string[] = [
        renderJobRow(null, false, widths),
        ...vis.map(j => renderJobRow(j, selected?.jobId === j.jobId, widths)),
    ];
    if (!total && snap.emptyNotice) {
        leftLines.push(` ${ANSI.dim}${clip(snap.emptyNotice, leftW - 2)}${ANSI.reset}`);
    }
    while (leftLines.length < 1 + DOCK_ROWS) {
        leftLines.push("");
    }
    const rightLines = renderDetailLines(selected, rightW, 1 + DOCK_ROWS);
    for (let i = 0; i < leftLines.length; i++) {
        out.push(clip(`${padRight(leftLines[i]!, leftW)} ${ANSI.line}│${ANSI.reset} ${rightLines[i]}`, cols));
    }
    return out.join("\n");
}

/**
 * 仅切换当前活动窗格，恢复时确认它仍处于放大状态
 * @param restore 是否撤回本次监视器发起的放大
 */
function togglePane(restore: boolean): boolean {
    const pane = process.env.TMUX_PANE;
    if (process.platform === "win32" || !process.env.TMUX || !pane) {
        return false;
    }
    const flags = execFileSync("tmux", ["display-message", "-p", "-t", pane, "#{window_zoomed_flag} #{pane_active}"],
        {encoding: "utf8"}).trim();
    if (flags !== (restore ? "1 1" : "0 1")) {
        return false;
    }
    execFileSync("tmux", ["resize-pane", "-Z", "-t", pane]);
    return true;
}

/**
 * 让选中任务保持可见，铺满时另外计入每条复核占用的子行
 * @param jobs 排好序的项目任务
 * @param state 终端视图
 * @param index 选中任务在列表中的位置
 */
function visibleStart(jobs: MonitorJobRow[], state: MonitorViewState, index: number): number {
    const start = Math.min(state.scroll, index);
    if (state.mode !== "zoom") {
        return Math.max(0, index - DOCK_ROWS + 1, Math.min(start, jobs.length - DOCK_ROWS));
    }
    const bottom = Math.max(5, Math.min(8, Math.floor((state.rows - 3) * 0.3)));
    let remaining = Math.max(3, state.rows - 3 - bottom) - 1;
    for (let i = index - 1; i >= start; i--) {
        remaining -= jobs[i]!.reviewStatus ? 2 : 1;
        if (remaining < 0) {
            return i + 1;
        }
    }
    return start;
}

/**
 * 在当前终端运行监视器，数据库等待和恢复检查由同一个后台线程处理
 * @param batchId 限定批次，省略时查看当前项目所有批次
 * @param input 终端按键输入
 * @param output 终端画面输出
 */
export async function runMonitor(
    batchId?: string,
    input: Readable & {isRaw: boolean; setRawMode(raw: boolean): void} = process.stdin,
    output: Writable & {columns: number; rows: number} = process.stdout,
): Promise<void> {
    const worker = new Worker(import.meta.path, {env: process.env as Record<string, string>});
    const state: MonitorViewState = {mode: "dock", scroll: 0, selectedJobId: null, cols: output.columns, rows: output.rows};
    const {promise, resolve, reject} = Promise.withResolvers<void>();
    let snapshot: MonitorSnapshot;
    let pending: MonitorRequest | undefined;
    let beforeZoom: "dock" | "mini" = "dock";
    let ownZoom = false;

    /**
     * 上次请求返回后才允许下一次采样
     */
    function sample() {
        if (!pending) {
            pending = {batchId, selectedJobId: state.selectedJobId};
            worker.postMessage(pending);
        }
    }

    /**
     * 按任务标识跟随排序变化，移动时以当前选中行为起点
     * @param move 方向键移动的行数
     */
    function draw(move = 0) {
        if (!snapshot) {
            return;
        }
        const {jobs} = snapshot;
        const current = jobs.findIndex(job => job.jobId === state.selectedJobId);
        const index = Math.max(0, Math.min(jobs.length - 1, current + move));
        state.selectedJobId = jobs[index]?.jobId ?? null;
        state.cols = output.columns;
        state.rows = output.rows;
        const scroll = visibleStart(jobs, state, index);
        if (state.mode !== "zoom" || move) {
            state.scroll = scroll;
        }
        output.write(`\x1b[H\x1b[2J${renderMonitorFrame(snapshot, {...state, scroll})}`);
    }

    /**
     * 处理浏览按键和正常退出
     * @param text 按键文本
     * @param key 终端解析出的键名和序列
     */
    function onKey(text: string, key: Key) {
        if (text === "\x03") {
            resolve();
            return;
        }
        if (key.name === "up" || key.name === "down") {
            draw(key.name === "up" ? -1 : 1);
            return;
        }
        try {
            if (text === "m" && state.mode !== "zoom") {
                state.mode = state.mode === "mini" ? "dock" : "mini";
            } else if (text === "B" && state.mode !== "zoom") {
                beforeZoom = state.mode;
                ownZoom = togglePane(false);
                state.mode = "zoom";
            } else if (state.mode === "zoom" && (text === "B" || key.name === "escape")) {
                state.mode = beforeZoom;
                if (ownZoom) {
                    ownZoom = false;
                    togglePane(true);
                }
            } else {
                return;
            }
            draw();
        } catch (error) {
            reject(error);
        }
    }

    worker.onmessage = ({data}) => {
        if (data instanceof Error) {
            reject(data);
            return;
        }
        const next: MonitorSnapshot = data;
        // 采样期间切回原任务时，未读取的占位值要让位于同次调用已有的日志
        if (pending?.selectedJobId !== state.selectedJobId) {
            const sampled = next.jobs.find(job => job.jobId === pending?.selectedJobId) ?? next.jobs[0];
            const current = next.jobs.find(job => job.jobId === state.selectedJobId);
            const previous = snapshot.jobs.find(job => job.jobId === state.selectedJobId);
            if (current?.runId && current !== sampled && current.runId === previous?.runId) {
                current.stdoutTail = previous.stdoutTail;
                current.stderrTail = previous.stderrTail;
            }
        }
        pending = undefined;
        snapshot = next;
        draw();
    };
    worker.onerror = event => reject(new Error(event.message));
    const raw = input.isRaw;
    const timer = setInterval(sample, 1000);
    try {
        emitKeypressEvents(input);
        input.setRawMode(true);
        input.on("keypress", onKey);
        input.on("end", resolve);
        output.on("resize", draw);
        process.on("SIGINT", resolve);
        process.on("SIGTERM", resolve);
        output.write("\x1b[?1049h\x1b[?25l");
        sample();
        await promise;
    } finally {
        clearInterval(timer);
        worker.terminate();
        process.off("SIGINT", resolve);
        process.off("SIGTERM", resolve);
        output.off("resize", draw);
        input.off("keypress", onKey);
        input.off("end", resolve);
        input.setRawMode(raw);
        input.pause();
        output.write("\x1b[?25h\x1b[?1049l");
        if (ownZoom) {
            togglePane(true);
        }
    }
}
