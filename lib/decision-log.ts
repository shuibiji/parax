/**
 * @fileoverview 管理项目决定日志的事件、有效快照和压缩
 */

import {appendFileSync, mkdirSync, readFileSync} from "node:fs";
import {dirname, join} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {appendJsonl, hasInjection, readJsonl} from "./jsonl-store.ts";
import {scanSensitive} from "./sensitive-scan.ts";

type DecisionKind = "decide" | "supersede" | "redact";
type DecisionScope = "repo" | "branch" | "issue";
type DecisionSource = "user" | "skill" | "agent";

export interface DecisionEvent {
    id: string;
    kind: DecisionKind;
    decision?: string;
    rationale?: string;
    alternatives_considered?: string;
    supersedes?: string;
    scope: DecisionScope;
    branch?: string;
    issue?: string;
    date: string;
    session?: string;
    source: DecisionSource;
    confidence?: number;
}

export interface ActiveDecision extends DecisionEvent {
    kind: "decide";
}

export interface DecisionPaths {
    log: string;
    snapshot: string;
    archive: string;
}

const SCOPES: readonly DecisionScope[] = ["repo", "branch", "issue"];
const SOURCES: readonly DecisionSource[] = ["user", "skill", "agent"];

/**
 * 生成项目决定日志的三个固定路径
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @returns 日志、快照和归档路径
 */
export function decisionPaths(stateRoot: string, slug: string): DecisionPaths {
    const directory = join(stateRoot, "projects", slug || "unknown");
    return {
        log: join(directory, "decisions.jsonl"),
        snapshot: join(directory, "decisions.active.json"),
        archive: join(directory, "decisions.archive.jsonl"),
    };
}

/**
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 将读出的决定文本限制为普通数据
 * @param text 决定日志中的原始文本
 * @returns 已打断指令边界的文本
 */
export function datamark(text: string): string {
    const zeroWidthSpace = "\u200b";
    return text
        .replace(/[\x00-\x1f\x7f\x85]|\p{Zl}|\p{Zp}/gu, " ")
        .replace(/`{3,}/g, "'''")
        .replace(/-{3,}/g, "—")
        .replace(/<\|/g, `<${zeroWidthSpace}|`)
        .replace(/\|>/g, `|${zeroWidthSpace}>`)
        .replace(/<(\/?)(system|user|assistant|tool)>/gi, `<${zeroWidthSpace}$1$2>`)
        .replace(/\b(human|assistant|system|user)(\s*):/gi, `$1${zeroWidthSpace}$2:`);
}

/**
 * 校验决定语义输入并生成事件
 * @param value 原始语义输入
 * @param defaults 当前仓库补充字段
 * @returns 完整决定事件
 */
export function createDecision(
    value: unknown,
    defaults: {branch?: string},
): DecisionEvent {
    if (!isObject(value)) {
        throw new Error("input must be a JSON object");
    }
    const input = value as Partial<DecisionEvent>;
    if (typeof input.decision !== "string" || input.decision.trim().length === 0) {
        throw new Error("decision is required");
    }
    const scope = input.scope ?? "repo";
    if (!SCOPES.includes(scope)) {
        throw new Error("scope must be repo, branch, or issue");
    }
    const source = input.source ?? "agent";
    if (!SOURCES.includes(source)) {
        throw new Error("source must be user, skill, or agent");
    }
    let confidence: number | undefined;
    if (input.confidence !== undefined) {
        if (!Number.isInteger(input.confidence) || Number(input.confidence) < 1 || Number(input.confidence) > 10) {
            throw new Error("confidence must be an integer from 1 to 10");
        }
        confidence = Number(input.confidence);
    }
    const branch = input.branch || (scope === "branch" ? defaults.branch : undefined);
    const freeText = [
        input.decision,
        input.rationale,
        input.alternatives_considered,
        branch,
        input.issue,
    ]
        .filter((item): item is string => typeof item === "string")
        .join("\n");
    if (hasInjection(freeText)) {
        throw new Error("instruction-like content rejected");
    }
    const scan = scanSensitive(freeText);
    if (scan.counts.HIGH > 0 || scan.counts.MEDIUM > 0) {
        throw new Error(
            `sensitive content rejected: HIGH=${scan.counts.HIGH}, MEDIUM=${scan.counts.MEDIUM}`,
        );
    }
    return {
        id: crypto.randomUUID(),
        kind: "decide",
        decision: input.decision.trim(),
        rationale: input.rationale,
        alternatives_considered: input.alternatives_considered,
        scope,
        branch,
        issue: input.issue || undefined,
        date: new Date().toISOString(),
        session: input.session,
        source,
        confidence,
    };
}

/**
 * 生成引用已有决定的事件
 * @param kind 引用事件类型
 * @param targetId 被替代或删除的决定标识
 * @returns 引用事件
 */
export function createReference(
    kind: "supersede" | "redact",
    targetId: string,
): DecisionEvent {
    if (targetId.trim().length === 0) {
        throw new Error("target decision id is required");
    }
    return {
        id: crypto.randomUUID(),
        kind,
        supersedes: targetId,
        scope: "repo",
        date: new Date().toISOString(),
        source: "agent",
    };
}

/**
 * 宽容读取事件日志中的可解析记录
 * @param paths 决定日志路径
 * @returns 可解析事件
 */
export function readEvents(paths: DecisionPaths): DecisionEvent[] {
    return readJsonl(paths.log) as DecisionEvent[];
}

/**
 * 根据引用事件计算当前有效决定
 * @param events 全部有效事件
 * @returns 按日期排列的有效决定
 */
export function computeActive(events: readonly DecisionEvent[]): ActiveDecision[] {
    const retired = new Set(
        events
            .filter((event) => event.kind === "supersede" || event.kind === "redact")
            .map((event) => event.supersedes!)
            .filter(Boolean),
    );
    return events
        .filter((event): event is ActiveDecision =>
            event.kind === "decide" && !retired.has(event.id)
        )
        .sort((left, right) => left.date.localeCompare(right.date));
}

/**
 * 原子写入有效决定快照
 * @param paths 决定日志路径
 * @param active 有效决定
 */
function writeSnapshot(paths: DecisionPaths, active: readonly ActiveDecision[]): void {
    writeFileAtomic(paths.snapshot, `${JSON.stringify(active)}\n`, 0o600);
}

/**
 * 重建并写入有效决定快照
 * @param paths 决定日志路径
 * @returns 有效决定
 */
export function rebuildSnapshot(paths: DecisionPaths): ActiveDecision[] {
    const active = computeActive(readEvents(paths));
    writeSnapshot(paths, active);
    return active;
}

/**
 * 读取快照并在缺失或损坏时重建
 * @param paths 决定日志路径
 * @returns 有效决定
 */
export function readActive(paths: DecisionPaths): ActiveDecision[] {
    let emptySnapshot = false;
    let snapshotError: Error | undefined;
    try {
        const value = JSON.parse(readFileSync(paths.snapshot, "utf8"));
        if (!Array.isArray(value)) {
            snapshotError = new Error("snapshot must be an array");
        } else if (value.length > 0) {
            return value as ActiveDecision[];
        } else {
            emptySnapshot = true;
        }
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            snapshotError = error as Error;
        }
    }
    const events = readEvents(paths);
    const active = computeActive(events);
    if (snapshotError) {
        console.error(`Decision snapshot read failed at ${paths.snapshot}: ${snapshotError.message}`);
    }
    if (events.length > 0 && (!emptySnapshot || active.length > 0)) {
        try {
            writeSnapshot(paths, active);
        } catch (error) {
            console.error(`Decision snapshot refresh failed: ${(error as Error).message}`);
        }
    }
    return active;
}

/**
 * 按当前分支和问题过滤有效决定
 * @param active 有效决定
 * @param context 当前作用域
 * @returns 当前上下文适用的决定
 */
export function filterByScope(
    active: readonly ActiveDecision[],
    context: {branch?: string; issue?: string},
): ActiveDecision[] {
    return active.filter((decision) => {
        if (decision.scope === "repo") {
            return true;
        }
        if (decision.scope === "branch") {
            return Boolean(context.branch) && decision.branch === context.branch;
        }
        return Boolean(context.issue) && decision.issue === context.issue;
    });
}

/**
 * 追加一个事件并刷新有效快照
 * @param paths 决定日志路径
 * @param event 待追加事件
 */
export function appendEvent(paths: DecisionPaths, event: DecisionEvent): void {
    withFileLock(paths.log, "decision log write", () => {
        appendJsonl(paths.log, event);
        rebuildSnapshot(paths);
    });
}

/**
 * 原子追加替代决定和引用事件
 * @param paths 决定日志路径
 * @param replacement 新决定
 * @param targetId 被替代的决定标识
 */
export function supersedeDecision(
    paths: DecisionPaths,
    replacement: DecisionEvent,
    targetId: string,
): void {
    const reference = createReference("supersede", targetId);
    withFileLock(paths.log, "decision log supersede", () => {
        appendJsonl(paths.log, replacement);
        appendJsonl(paths.log, reference);
        rebuildSnapshot(paths);
    });
}

interface CompactResult {
    activeCount: number;
    archivedCount: number;
    expungedCount: number;
}

/**
 * 将有效决定留在事件日志并归档被替代决定
 * @param paths 决定日志路径
 * @returns 压缩统计
 */
export function compactDecisions(paths: DecisionPaths): CompactResult {
    return withFileLock(paths.log, "decision log compact", () => {
        const events = readEvents(paths);
        const active = computeActive(events);
        const activeIds = new Set(active.map((decision) => decision.id));
        const redactedIds = new Set(
            events
                .filter((event) => event.kind === "redact")
                .map((event) => event.supersedes!)
                .filter(Boolean),
        );
        const archived = events.filter((event) =>
            event.kind === "decide"
            && !activeIds.has(event.id)
            && !redactedIds.has(event.id)
        );
        if (archived.length > 0) {
            mkdirSync(dirname(paths.archive), {recursive: true});
            appendFileSync(
                paths.archive,
                `${archived.map((event) => JSON.stringify(event)).join("\n")}\n`,
                "utf8",
            );
        }
        const content = active.length > 0
            ? `${active.map((event) => JSON.stringify(event)).join("\n")}\n`
            : "";
        writeFileAtomic(paths.log, content, 0o600);
        writeSnapshot(paths, active);
        return {
            activeCount: active.length,
            archivedCount: archived.length,
            expungedCount: events.filter((event) => event.kind === "decide" && redactedIds.has(event.id)).length,
        };
    });
}
