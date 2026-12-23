/**
 * @fileoverview 管理项目设计偏好的确认记录、置信度和读写
 */
import {isAbsolute, resolve} from "node:path";

import {designRow, saveDesign} from "./design-artifact.ts";
import {readPlanning, writePlanning} from "../artifacts/plan-artifact.ts";

// 设计偏好支持的固定维度
const DIMENSIONS = ["fonts", "colors", "layouts", "aesthetics"] as const;
// 一周对应的毫秒数
const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;

type Dimension = (typeof DIMENSIONS)[number];
type Action = "approved" | "rejected";

// 单项偏好的次数与置信度
interface Preference {
    value: string;
    confidence: number;
    approved_count: number;
    rejected_count: number;
    last_seen: string;
}

// 一次用户确认的偏好记录
interface SessionRecord {
    ts: string;
    action: Action;
    variant: string;
    reason?: string;
}

// 项目级设计偏好档案
interface DesignTasteProfile {
    version: 1;
    updated_at: string;
    dimensions: Record<Dimension, Record<Action, Preference[]>>;
    sessions: SessionRecord[];
}

/**
 * 判断值是否为记录对象
 * @param value 待检查的值
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 核对闭合字段
 * @param value 待检查的记录
 * @param keys 完整字段列表
 */
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/**
 * 检查规范的 ISO 时间
 * @param value 待检查的时间
 */
function validIsoDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

/**
 * 检查准确的图片路径
 * @param value 待检查的路径
 */
function validVariant(value: unknown): value is string {
    return typeof value === "string" && !value.includes("\0")
        && isAbsolute(value) && resolve(value) === value && value.endsWith(".png");
}

/**
 * 创建只读时使用的空档案
 * @param ts 当前时间
 */
function emptyProfile(ts: string): DesignTasteProfile {
    return {
        version: 1,
        updated_at: ts,
        dimensions: {
            fonts: {approved: [], rejected: []},
            colors: {approved: [], rejected: []},
            layouts: {approved: [], rejected: []},
            aesthetics: {approved: [], rejected: []},
        },
        sessions: [],
    };
}

/**
 * 校验一项偏好的固定字段
 * @param value 待检查的偏好
 */
function validPreference(value: unknown): value is Preference {
    return isRecord(value)
        && exactKeys(value, ["value", "confidence", "approved_count", "rejected_count", "last_seen"])
        && typeof value.value === "string" && value.value.trim().length > 0
        && typeof value.confidence === "number" && Number.isFinite(value.confidence)
        && value.confidence >= 0 && value.confidence <= 1
        && Number.isSafeInteger(value.approved_count) && (value.approved_count as number) >= 0
        && Number.isSafeInteger(value.rejected_count) && (value.rejected_count as number) >= 0
        && validIsoDate(value.last_seen);
}

/**
 * 校验一次偏好记录的固定字段
 * @param value 待检查的记录
 */
function validSession(value: unknown): value is SessionRecord {
    return isRecord(value)
        && exactKeys(value, Object.hasOwn(value, "reason") ? ["ts", "action", "variant", "reason"] : ["ts", "action", "variant"])
        && validIsoDate(value.ts) && (value.action === "approved" || value.action === "rejected")
        && validVariant(value.variant) && (!Object.hasOwn(value, "reason") || typeof value.reason === "string");
}

/**
 * 严格解析设计偏好档案
 * @param value 从 JSON 读取的值
 */
function parseProfile(value: unknown): DesignTasteProfile {
    if (!isRecord(value) || !exactKeys(value, ["version", "updated_at", "dimensions", "sessions"])
        || value.version !== 1 || !validIsoDate(value.updated_at)
        || !isRecord(value.dimensions) || !exactKeys(value.dimensions, DIMENSIONS)
        || !Array.isArray(value.sessions) || value.sessions.length > 50 || !value.sessions.every(validSession)) {
        throw new Error("invalid design taste profile");
    }
    for (const dimension of DIMENSIONS) {
        const bucket = value.dimensions[dimension];
        if (!isRecord(bucket) || !exactKeys(bucket, ["approved", "rejected"])
            || !Array.isArray(bucket.approved) || !bucket.approved.every(validPreference)
            || !Array.isArray(bucket.rejected) || !bucket.rejected.every(validPreference)) {
            throw new Error(`invalid design taste dimension: ${dimension}`);
        }
    }
    return value as unknown as DesignTasteProfile;
}

/**
 * 从确认理由中提取实际提供的维度
 * @param reason 用户确认的可选理由
 */
function extractSignals(reason?: string): Partial<Record<Dimension, string[]>> {
    const signals: Partial<Record<Dimension, string[]>> = {};
    for (const clause of (reason ?? "").split(";")) {
        const match = /^(fonts|colors|layouts|aesthetics):([\s\S]*)$/i.exec(clause.trim());
        if (!match) {
            continue;
        }
        const values = signals[match[1]!.toLowerCase() as Dimension] ??= [];
        for (const value of match[2]!.split(",").map((item) => item.trim())) {
            if (value && !values.some((item) => item.toLowerCase() === value.toLowerCase())) {
                values.push(value);
            }
        }
    }
    return signals;
}

/**
 * 按完整档案中的原始置信度查找相反偏好
 * @param profile 项目偏好档案
 * @param action 本次选择
 * @param signals 从确认理由中提取的维度
 */
function tasteConflicts(profile: DesignTasteProfile, action: Action, signals: Partial<Record<Dimension, string[]>>): string[] {
    const conflicts: string[] = [];
    const oppositeAction = action === "approved" ? "rejected" : "approved";
    for (const dimension of DIMENSIONS) {
        for (const value of signals[dimension] ?? []) {
            const opposite = profile.dimensions[dimension][oppositeAction].find((pref) => pref.value.toLowerCase() === value.toLowerCase());
            if (opposite && opposite.approved_count + opposite.rejected_count >= 3 && opposite.confidence >= 0.6) {
                conflicts.push(`${dimension}: "${opposite.value}" was ${oppositeAction} with stored confidence ${opposite.confidence.toFixed(2)}.`);
            }
        }
    }
    return conflicts;
}

/**
 * 读取尚未衰减和排序的项目偏好
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 */
function storedTaste(stateRoot: string, slug: string) {
    const row = readPlanning(stateRoot, slug, (db, project) => designRow(db, project, "taste", null));
    return row ? parseProfile(JSON.parse(row.meta_json)) : null;
}

/**
 * 写入批准偏好前只读核对用户确认的理由
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param reason 用户确认的理由
 */
export function checkDesignTasteApproval(stateRoot: string, slug: string, reason: string): string[] {
    const profile = storedTaste(stateRoot, slug);
    return profile ? tasteConflicts(profile, "approved", extractSignals(reason)) : [];
}

/**
 * 读取衰减后的每维前三项偏好
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param now 计算衰减使用的时间
 */
export function readDesignTasteProfile(stateRoot: string, slug: string, now = new Date()): DesignTasteProfile {
    const profile = storedTaste(stateRoot, slug) ?? emptyProfile(now.toISOString());
    for (const dimension of DIMENSIONS) {
        for (const action of ["approved", "rejected"] as const) {
            const count = `${action}_count` as const;
            profile.dimensions[dimension][action] = profile.dimensions[dimension][action]
                .map((pref) => ({...pref, confidence: pref.confidence * 0.95 ** Math.max(0, (now.getTime() - Date.parse(pref.last_seen)) / WEEK_MS)}))
                .sort((a, b) => b.confidence * b[count] - a.confidence * a[count])
                .slice(0, 3);
        }
    }
    return profile;
}

/**
 * 保存本次确认的偏好并返回冲突提示
 * @param options 状态目录、项目、确认动作、准确图片、理由和可选时间
 */
export function recordDesignTaste(options: {
    stateRoot: string;
    slug: string;
    action: Action;
    variant: string;
    reason?: string;
    now?: Date;
}): {profile: DesignTasteProfile; conflicts: string[]} {
    const {action, variant, reason} = options;
    if ((action !== "approved" && action !== "rejected") || !validVariant(variant)
        || (reason !== undefined && typeof reason !== "string")) {
        throw new Error("design taste requires an action, an exact PNG path, and an optional reason");
    }
    const ts = (options.now ?? new Date()).toISOString();
    return writePlanning(options.stateRoot, options.slug, (db, project, user) => {
        const row = designRow(db, project, "taste", null);
        const profile = row ? parseProfile(JSON.parse(row.meta_json)) : emptyProfile(ts);
        const signals = extractSignals(reason);
        const conflicts = tasteConflicts(profile, action, signals)
            .map(message => `${message} Both preferences are retained; confirm the current choice.`);
        for (const dimension of DIMENSIONS) {
            for (const value of signals[dimension] ?? []) {
                const bucket = profile.dimensions[dimension][action];
                let pref = bucket.find((item) => item.value.toLowerCase() === value.toLowerCase());
                if (!pref) {
                    pref = {value, confidence: 0, approved_count: 0, rejected_count: 0, last_seen: ts};
                    bucket.push(pref);
                }
                pref[`${action}_count`] += 1;
                pref.last_seen = ts;
                pref.confidence = pref[`${action}_count`] / (pref.approved_count + pref.rejected_count + 1);
            }
        }
        profile.updated_at = ts;
        profile.sessions.push({ts, action, variant, ...(reason === undefined ? {} : {reason})});
        profile.sessions = profile.sessions.slice(-50);
        saveDesign(db, project, user, {kind: "taste", runKey: null, meta: profile});
        return {profile, conflicts};
    });
}
