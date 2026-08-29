/**
 * @fileoverview 管理项目设计偏好证据的归档、聚合与读取
 */

import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {readDesignApproval, readDesignSession} from "./design-artifact.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 设计偏好档案的存储版本
export const DESIGN_TASTE_VERSION = 1;
// 档案中保留的最大历史记录数
export const DESIGN_TASTE_HISTORY_LIMIT = 50;
// 历史证据每周的置信度衰减率
export const DESIGN_TASTE_DECAY_PER_WEEK = 0.05;
// 设计偏好支持的固定维度
export const DESIGN_TASTE_DIMENSIONS = ["fonts", "colors", "layouts", "aesthetics"] as const;

// 设计偏好的维度名称
export type DesignTasteDimension = (typeof DESIGN_TASTE_DIMENSIONS)[number];
// 设计偏好证据的信号类型
export type DesignTasteSignal = "approved" | "rejected";
// 按维度归类的设计偏好证据
export type DesignTasteEvidence = Record<
    DesignTasteDimension,
    {approved: string[]; rejected: string[]}
>;

// 单项设计偏好的聚合记录
export interface DesignTasteAggregate {
    value: string;
    evidenceCount: number;
    lastSeenAt: string;
    lastSourceRunId: string;
}

// 单次设计偏好采集的历史记录
export interface DesignTasteHistoryRecord {
    sourceRunId: string;
    sourceKind: "consultation" | "shotgun";
    sourceApprovedAt: string;
    recordedAt: string;
    evidence: DesignTasteEvidence;
}

// 项目级设计偏好档案
export interface DesignTasteProfile {
    version: 1;
    updatedAt: string;
    dimensions: Record<DesignTasteDimension, Record<DesignTasteSignal, DesignTasteAggregate[]>>;
    history: DesignTasteHistoryRecord[];
}

// 读取时附带置信度的设计偏好聚合记录
export interface DesignTasteReadAggregate extends DesignTasteAggregate {
    baseConfidence: number;
    effectiveConfidence: number;
}

// 供调用方消费的设计偏好档案视图
export interface DesignTasteReadView {
    version: 1;
    updatedAt: string | null;
    dimensions: Record<DesignTasteDimension, Record<DesignTasteSignal, DesignTasteReadAggregate[]>>;
    history: DesignTasteHistoryRecord[];
}

// 新证据与既有偏好之间的冲突详情
export interface DesignTasteConflict {
    dimension: DesignTasteDimension;
    value: string;
    signal: DesignTasteSignal;
    oppositeSignal: DesignTasteSignal;
    oppositeEvidenceCount: number;
    oppositeEffectiveConfidence: number;
    oppositeLastSeenAt: string;
    oppositeSourceRunId: string;
}

// 一周对应的毫秒数
const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;
// 设计运行标识允许的格式
const DESIGN_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * 将项目标识规范化为安全的路径片段
 *
 * @param value 原始项目标识
 * @returns 可用于路径的规范化片段
 */
function safeSegment(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "unknown";
}

/**
 * 判断未知值是否为普通记录对象
 *
 * @param value 待检查的值
 * @returns 值是否为普通记录对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 判断未知值是否为规范的 ISO 时间字符串
 *
 * @param value 待检查的值
 * @returns 值是否为规范的 ISO 时间字符串
 */
function validIsoDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 检查记录是否只含指定键名
 *
 * @param value 待检查的记录
 * @param keys 允许出现的全部键名
 * @returns 记录键名是否完全匹配
 */
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    return actual.length === expected.length
        && actual.every((key, index) => key === expected[index]);
}

/**
 * 创建各维度均为空的存储结构
 *
 * @returns 空的设计偏好维度映射
 */
function emptyStoredDimensions(): DesignTasteProfile["dimensions"] {
    return Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
        dimension,
        {approved: [], rejected: []},
    ])) as unknown as DesignTasteProfile["dimensions"];
}

/**
 * 判断未知值是否为有效的聚合记录
 *
 * @param value 待检查的值
 * @returns 值是否符合聚合记录结构
 */
function validAggregate(value: unknown): value is DesignTasteAggregate {
    if (
        !isRecord(value)
        || !exactKeys(value, ["value", "evidenceCount", "lastSeenAt", "lastSourceRunId"])
    ) {
        return false;
    }
    return typeof value.value === "string"
        && value.value.trim() === value.value
        && value.value.length > 0
        && !value.value.includes("\0")
        && Buffer.byteLength(value.value) <= 1_024
        && Number.isInteger(value.evidenceCount)
        && (value.evidenceCount as number) > 0
        && validIsoDate(value.lastSeenAt)
        && typeof value.lastSourceRunId === "string"
        && DESIGN_RUN_ID.test(value.lastSourceRunId);
}

/**
 * 校验并规范化单个设计偏好值
 *
 * @param value 待规范化的证据值
 * @returns 去除首尾空白后的有效字符串
 */
function normalizeValue(value: unknown): string {
    if (typeof value !== "string") {
        throw new Error("design taste evidence values must be strings");
    }
    const normalized = value.trim();
    if (!normalized || normalized.includes("\0") || Buffer.byteLength(normalized) > 1_024) {
        throw new Error("design taste evidence value is invalid");
    }
    return normalized;
}

/**
 * 校验、规范化并去重一组设计偏好值
 *
 * @param value 待规范化的证据值集合
 * @returns 保留原顺序的唯一有效值
 */
function normalizeValues(value: unknown): string[] {
    if (!Array.isArray(value)) {
        throw new Error("design taste evidence signals must be arrays");
    }
    const seen = new Set<string>();
    const result: string[] = [];
    for (const candidate of value) {
        const normalized = normalizeValue(candidate);
        const key = normalized.toLocaleLowerCase("en-US");
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        result.push(normalized);
    }
    return result;
}

/**
 * 校验并规范化完整的设计偏好证据
 *
 * @param value 待规范化的证据对象
 * @returns 各维度结构完整的设计偏好证据
 */
export function normalizeDesignTasteEvidence(value: unknown): DesignTasteEvidence {
    if (!isRecord(value) || !exactKeys(value, DESIGN_TASTE_DIMENSIONS)) {
        throw new Error("design taste evidence must contain all four dimensions");
    }
    const result = {} as DesignTasteEvidence;
    let approvedCount = 0;
    for (const dimension of DESIGN_TASTE_DIMENSIONS) {
        const bucket = value[dimension];
        if (!isRecord(bucket) || !exactKeys(bucket, ["approved", "rejected"])) {
            throw new Error(`design taste evidence dimension ${dimension} is invalid`);
        }
        const approved = normalizeValues(bucket.approved);
        const rejected = normalizeValues(bucket.rejected);
        result[dimension] = {approved, rejected};
        approvedCount += approved.length;
    }
    if (approvedCount === 0) {
        throw new Error("design taste requires at least one approved evidence value");
    }
    return result;
}

/**
 * 判断未知值是否已是规范化的设计偏好证据
 *
 * @param value 待检查的值
 * @returns 值是否符合规范化证据结构
 */
function validEvidence(value: unknown): value is DesignTasteEvidence {
    try {
        const normalized = normalizeDesignTasteEvidence(value);
        return JSON.stringify(normalized) === JSON.stringify(value);
    } catch {
        return false;
    }
}

/**
 * 判断未知值是否为有效的偏好历史记录
 *
 * @param value 待检查的值
 * @returns 值是否符合历史记录结构
 */
function validHistoryRecord(value: unknown): value is DesignTasteHistoryRecord {
    if (!isRecord(value) || !exactKeys(value, [
        "sourceRunId", "sourceKind", "sourceApprovedAt", "recordedAt", "evidence",
    ])) {
        return false;
    }
    return typeof value.sourceRunId === "string"
        && DESIGN_RUN_ID.test(value.sourceRunId)
        && (value.sourceKind === "consultation" || value.sourceKind === "shotgun")
        && validIsoDate(value.sourceApprovedAt)
        && validIsoDate(value.recordedAt)
        && value.sourceApprovedAt <= value.recordedAt
        && validEvidence(value.evidence);
}

/**
 * 校验并解析持久化的设计偏好档案
 *
 * @param value 从存储中读取的未知值
 * @returns 结构和内容均有效的设计偏好档案
 */
function parseProfile(value: unknown): DesignTasteProfile {
    if (!isRecord(value)) {
        throw new Error("invalid design taste profile");
    }
    if (value.version !== DESIGN_TASTE_VERSION) {
        throw new Error(`unsupported design taste profile version: ${String(value.version)}`);
    }
    if (
        !exactKeys(value, ["version", "updatedAt", "dimensions", "history"])
        || !validIsoDate(value.updatedAt)
        || !isRecord(value.dimensions)
        || !exactKeys(value.dimensions, DESIGN_TASTE_DIMENSIONS)
        || !Array.isArray(value.history)
        || value.history.length === 0
        || value.history.length > DESIGN_TASTE_HISTORY_LIMIT
        || !value.history.every(validHistoryRecord)
    ) {
        throw new Error("invalid design taste profile");
    }
    const history = value.history as DesignTasteHistoryRecord[];
    const sourceRunIds = new Set<string>();
    let previousRecordedAt = "";
    for (const record of history) {
        if (
            sourceRunIds.has(record.sourceRunId)
            || (previousRecordedAt !== "" && record.recordedAt < previousRecordedAt)
        ) {
            throw new Error("invalid design taste profile history");
        }
        sourceRunIds.add(record.sourceRunId);
        previousRecordedAt = record.recordedAt;
    }
    if (value.updatedAt !== history.at(-1)!.recordedAt) {
        throw new Error("invalid design taste profile timestamp");
    }
    for (const dimension of DESIGN_TASTE_DIMENSIONS) {
        const bucket = value.dimensions[dimension];
        if (
            !isRecord(bucket)
            || !exactKeys(bucket, ["approved", "rejected"])
            || !Array.isArray(bucket.approved)
            || !bucket.approved.every(validAggregate)
            || !Array.isArray(bucket.rejected)
            || !bucket.rejected.every(validAggregate)
        ) {
            throw new Error(`invalid design taste profile dimension: ${dimension}`);
        }
        for (const signal of ["approved", "rejected"] as const) {
            const retained = new Map<string, DesignTasteHistoryRecord[]>();
            for (const record of history) {
                for (const item of record.evidence[dimension][signal]) {
                    const key = item.toLocaleLowerCase("en-US");
                    retained.set(key, [...(retained.get(key) ?? []), record]);
                }
            }
            const seen = new Set<string>();
            for (const aggregate of bucket[signal] as DesignTasteAggregate[]) {
                const key = aggregate.value.toLocaleLowerCase("en-US");
                const occurrences = retained.get(key) ?? [];
                const latest = occurrences.at(-1);
                if (
                    seen.has(key)
                    || aggregate.lastSeenAt > value.updatedAt
                    || aggregate.evidenceCount < occurrences.length
                    || (
                        latest !== undefined
                        && (
                            aggregate.lastSourceRunId !== latest.sourceRunId
                            || aggregate.lastSeenAt !== latest.recordedAt
                        )
                    )
                ) {
                    throw new Error(`invalid design taste aggregate: ${dimension}.${signal}`);
                }
                seen.add(key);
            }
            if ([...retained.keys()].some((key) => !seen.has(key))) {
                throw new Error(`missing design taste aggregate: ${dimension}.${signal}`);
            }
        }
    }
    return value as unknown as DesignTasteProfile;
}

/**
 * 从指定路径读取并校验设计偏好档案
 *
 * @param target 档案文件路径
 * @returns 已解析的档案，文件不存在时返回空值
 */
function readStoredProfile(target: string): DesignTasteProfile | null {
    if (!existsSync(target)) {
        return null;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(target, "utf8"));
    } catch (error) {
        throw new Error(`cannot parse design taste profile ${target}: ${(error as Error).message}`);
    }
    return parseProfile(parsed);
}

/**
 * 确认调用方提供的当前时间有效
 *
 * @param now 待检查的时间
 */
function assertNow(now: Date): void {
    if (!Number.isFinite(now.getTime())) {
        throw new Error("invalid design taste timestamp");
    }
}

/**
 * 计算偏好聚合记录的基础置信度与衰减后置信度
 *
 * @param aggregate 待计算的聚合记录
 * @param now 计算衰减所用的当前时间
 * @returns 基础置信度和有效置信度
 */
function confidence(aggregate: DesignTasteAggregate, now: Date): {
    baseConfidence: number;
    effectiveConfidence: number;
} {
    const baseConfidence = aggregate.evidenceCount / (aggregate.evidenceCount + 1);
    const elapsedWeeks = Math.max(
        0,
        (now.getTime() - new Date(aggregate.lastSeenAt).getTime()) / WEEK_MS,
    );
    return {
        baseConfidence,
        effectiveConfidence: baseConfidence * (1 - DESIGN_TASTE_DECAY_PER_WEEK) ** elapsedWeeks,
    };
}

/**
 * 将持久化档案转换为附带当前置信度的读取视图
 *
 * @param profile 已读取的档案或空值
 * @param now 计算置信度所用的当前时间
 * @returns 可供调用方消费的设计偏好视图
 */
function toReadView(profile: DesignTasteProfile | null, now: Date): DesignTasteReadView {
    const dimensions = Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
        dimension,
        Object.fromEntries((["approved", "rejected"] as const).map((signal) => [
            signal,
            (profile?.dimensions[dimension][signal] ?? []).map((aggregate) => ({
                ...aggregate,
                ...confidence(aggregate, now),
            })),
        ])),
    ])) as DesignTasteReadView["dimensions"];
    return {
        version: DESIGN_TASTE_VERSION,
        updatedAt: profile?.updatedAt ?? null,
        dimensions,
        history: profile?.history ?? [],
    };
}

/**
 * 将证据转成与大小写和顺序无关的比较字符串
 *
 * @param value 待规范化比较的设计偏好证据
 * @returns 可稳定比较的证据字符串
 */
function canonicalEvidence(value: DesignTasteEvidence): string {
    return JSON.stringify(Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
        dimension,
        Object.fromEntries((["approved", "rejected"] as const).map((signal) => [
            signal,
            value[dimension][signal].map((item) => item.toLocaleLowerCase("en-US")).sort(),
        ])),
    ])));
}

/**
 * 将一项证据合并到聚合记录列表
 *
 * @param aggregates 待更新的聚合记录列表
 * @param value 新增的证据值
 * @param sourceRunId 证据来源的设计运行标识
 * @param recordedAt 证据记录时间
 */
function addAggregate(
    aggregates: DesignTasteAggregate[],
    value: string,
    sourceRunId: string,
    recordedAt: string,
): void {
    const key = value.toLocaleLowerCase("en-US");
    const existing = aggregates.find(
        (aggregate) => aggregate.value.toLocaleLowerCase("en-US") === key,
    );
    if (existing) {
        existing.evidenceCount += 1;
        existing.lastSeenAt = recordedAt;
        existing.lastSourceRunId = sourceRunId;
        return;
    }
    aggregates.push({
        value,
        evidenceCount: 1,
        lastSeenAt: recordedAt,
        lastSourceRunId: sourceRunId,
    });
}

/**
 * 生成项目设计偏好档案的存储路径
 *
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @returns 项目设计偏好档案路径
 */
export function designTasteProfilePath(stateRoot: string, slug: string): string {
    return join(stateRoot, "projects", safeSegment(slug), "taste-profile.json");
}

/**
 * 读取项目设计偏好档案并计算当前置信度
 *
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param now 计算置信度所用的当前时间
 * @returns 项目的设计偏好读取视图
 */
export function readDesignTasteProfile(
    stateRoot: string,
    slug: string,
    now: Date = new Date(),
): DesignTasteReadView {
    assertNow(now);
    return toReadView(readStoredProfile(designTasteProfilePath(stateRoot, slug)), now);
}

/**
 * 将已批准设计运行的证据写入项目偏好档案
 *
 * @param options 状态目录、项目、设计运行、证据与可选时间
 * @returns 更新后的档案、是否发生变更以及检测到的冲突
 */
export function recordApprovedDesignTaste(options: {
    stateRoot: string;
    slug: string;
    runDir: string;
    evidence: DesignTasteEvidence;
    now?: Date;
}): {
    profile: DesignTasteProfile;
    changed: boolean;
    conflicts: DesignTasteConflict[];
} {
    const normalizedEvidence = normalizeDesignTasteEvidence(options.evidence);
    if (options.now !== undefined) {
        assertNow(options.now);
    }
    const session = readDesignSession(options.runDir);
    if (session.status !== "approved") {
        throw new Error("design taste requires an approved design run");
    }
    if (session.kind !== "consultation" && session.kind !== "shotgun") {
        throw new Error("design taste accepts only consultation or shotgun runs");
    }
    const sourceKind: DesignTasteHistoryRecord["sourceKind"] = session.kind;
    if (session.slug !== safeSegment(options.slug)) {
        throw new Error("design taste run does not match the project slug");
    }
    const approval = readDesignApproval(options.runDir);
    if (approval.runId !== session.runId || approval.kind !== session.kind) {
        throw new Error("design taste approval does not match the design run");
    }

    const target = designTasteProfilePath(options.stateRoot, options.slug);
    return withFileLock(target, "parax-design-taste", () => {
        const now = options.now ?? new Date();
        assertNow(now);
        const recordedAt = now.toISOString();
        const existing = readStoredProfile(target);
        const previous = existing?.history.find((record) => record.sourceRunId === session.runId);
        if (previous) {
            if (canonicalEvidence(previous.evidence) !== canonicalEvidence(normalizedEvidence)) {
                throw new Error("same source run has different design taste evidence");
            }
            return {profile: existing!, changed: false, conflicts: []};
        }
        if (recordedAt < approval.approvedAt) {
            throw new Error("design taste timestamp cannot predate approval");
        }
        if (existing !== null && recordedAt < existing.updatedAt) {
            throw new Error("design taste timestamp cannot move backward");
        }
        const profile: DesignTasteProfile = existing ?? {
            version: DESIGN_TASTE_VERSION,
            updatedAt: recordedAt,
            dimensions: emptyStoredDimensions(),
            history: [],
        };
        const conflicts: DesignTasteConflict[] = [];
        for (const dimension of DESIGN_TASTE_DIMENSIONS) {
            for (const signal of ["approved", "rejected"] as const) {
                const oppositeSignal = signal === "approved" ? "rejected" : "approved";
                for (const value of normalizedEvidence[dimension][signal]) {
                    const key = value.toLocaleLowerCase("en-US");
                    const opposite = profile.dimensions[dimension][oppositeSignal].find(
                        (aggregate) => aggregate.value.toLocaleLowerCase("en-US") === key,
                    );
                    if (opposite) {
                        const derived = confidence(opposite, now);
                        if (opposite.evidenceCount >= 3 && derived.effectiveConfidence >= 0.6) {
                            conflicts.push({
                                dimension,
                                value,
                                signal,
                                oppositeSignal,
                                oppositeEvidenceCount: opposite.evidenceCount,
                                oppositeEffectiveConfidence: derived.effectiveConfidence,
                                oppositeLastSeenAt: opposite.lastSeenAt,
                                oppositeSourceRunId: opposite.lastSourceRunId,
                            });
                        }
                    }
                    addAggregate(
                        profile.dimensions[dimension][signal],
                        value,
                        session.runId,
                        recordedAt,
                    );
                }
            }
        }
        profile.updatedAt = recordedAt;
        profile.history.push({
            sourceRunId: session.runId,
            sourceKind,
            sourceApprovedAt: approval.approvedAt,
            recordedAt,
            evidence: normalizedEvidence,
        });
        profile.history = profile.history.slice(-DESIGN_TASTE_HISTORY_LIMIT);
        writeFileAtomic(target, `${JSON.stringify(profile, null, 2)}\n`);
        return {profile, changed: true, conflicts};
    });
}
