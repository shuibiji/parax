/**
 * @fileoverview 管理项目经验记录的写入、删除与检索
 */
import {newId, utcNow, withProjectRead, withProjectWrite, type LearningRow} from "../db";
import {hasInjection} from "../safety/prompt-injection.ts";
import {paraxStateRoot} from "../config/settings.ts";

// 经验类型和来源与数据库记录一致
export type LearningType = LearningRow["category"];
type LearningSource = NonNullable<LearningRow["source"]>;

// 命令接受的经验类型和来源
interface LearningValues {
    types: readonly LearningType[];
    sources: readonly LearningSource[];
}

// 写入器产生的完整经验记录
interface Learning {
    type: LearningType;
    key: string;
    insight: string;
    confidence: number;
    source?: LearningSource;
    skill?: string;
    files?: string[];
    trusted: boolean;
    ts: string;
}

// 写入请求不包含工具派生字段
export type LearningInput = Omit<Learning, "trusted" | "ts">;

// 写入请求允许的闭合字段集合
const LEARNING_INPUT_FIELDS = new Set([
    "type",
    "key",
    "insight",
    "confidence",
    "source",
    "skill",
    "files",
]);

/**
 * 校验待写入的经验记录
 *
 * @param record 不含时间戳的经验记录
 * @param values 允许的类型和来源
 */
function validateLearning(record: LearningInput, values: LearningValues): void {
    const unknown = Object.keys(record).find((field) => !LEARNING_INPUT_FIELDS.has(field));
    if (unknown !== undefined) {
        throw new RangeError(`learning: unknown input field ${unknown}`);
    }
    if (!values.types.includes(record.type)) {
        throw new RangeError(`learning: illegal type "${record.type}"`);
    }
    if (typeof record.key !== "string" || !/^[a-zA-Z0-9_-]+$/.test(record.key)) {
        throw new RangeError(
            "learning: key must be a string of letters, digits, hyphens, or underscores",
        );
    }
    if (
        !Number.isInteger(record.confidence)
        || record.confidence < 1
        || record.confidence > 10
    ) {
        throw new RangeError("learning: confidence must be int 1-10");
    }
    if (typeof record.insight !== "string" || !record.insight.trim()) {
        throw new RangeError("learning: insight must be non-empty");
    }
    if (/[\r\n]/.test(record.insight)) {
        throw new RangeError("learning: insight must be one line");
    }
    if (hasInjection(record.insight)) {
        throw new RangeError("learning: insight contains instruction-like content, rejected");
    }
    if (record.source !== undefined && !values.sources.includes(record.source)) {
        throw new RangeError("learning: illegal source");
    }
    if (record.files !== undefined && (!Array.isArray(record.files) || record.files.some((file) => typeof file !== "string"))) {
        throw new RangeError("learning: files must be an array of strings");
    }
    if (record.skill !== undefined && typeof record.skill !== "string") {
        throw new RangeError("learning: skill must be a string");
    }
}

// 追加新版和清理历史时都要撤下该项目同一主题的旧索引
const DELETE_TOPIC_FTS = `DELETE FROM parax_search_fts WHERE project_id = ?1 AND source_table = 'parax_learnings'
    AND source_id IN (SELECT id FROM parax_learnings WHERE project_id = ?1 AND category = ?2 AND topic_key = ?3)`;

/**
 * 写入一条经验和对应的全文索引
 * @param slug 项目代号
 * @param record 不含派生字段的经验记录
 * @param values 允许的类型和来源
 * @param gitRemote 首次登记项目时使用的远端地址
 */
export function logLearning(slug: string, record: LearningInput, values: LearningValues, gitRemote?: string): void {
    validateLearning(record, values);
    withProjectWrite(paraxStateRoot(), slug, (db, projectId, user) => {
        db.run(`INSERT INTO parax_learnings (id, created_by, created_at, updated_by, updated_at,
            project_id, category, topic_key, insight, confidence, source, skill_name, files_json, is_trusted)
            VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
        [newId(), user, utcNow(), projectId, record.type, record.key, record.insight, record.confidence,
            record.source ?? null, record.skill ?? null, record.files ? JSON.stringify(record.files) : null,
            Number(record.source === "user-stated")]);
        const topic = [projectId, record.type, record.key];
        db.run(DELETE_TOPIC_FTS, topic);
        db.run(`INSERT INTO parax_search_fts (project_id, source_table, source_id, title, content, tags)
            SELECT project_id, 'parax_learnings', id, topic_key, insight,
                concat_ws(' ', category, skill_name, (SELECT group_concat(value, ' ') FROM json_each(files_json)))
            FROM parax_learnings WHERE project_id = ? AND category = ? AND topic_key = ?
            ORDER BY created_at DESC, rowid DESC LIMIT 1`, topic);
    }, gitRemote);
}

/**
 * 按类型和键一次撤下全部历史经验及索引
 * @param slug 项目代号
 * @param identity 待删除记录的类型和键
 */
export function removeLearning(slug: string, identity: {type: string; key: string}): number {
    const fields = Object.keys(identity).sort();
    if (fields.length !== 2 || fields[0] !== "key" || fields[1] !== "type") {
        throw new RangeError("learning: remove identity must contain exactly type and key");
    }
    if (typeof identity.type !== "string" || !identity.type || typeof identity.key !== "string" || !identity.key) {
        throw new RangeError("learning: remove type and key must be non-empty strings");
    }
    const root = paraxStateRoot();
    if (!withProjectRead(root, slug, () => true)) {
        return 0;
    }
    return withProjectWrite(root, slug, (db, projectId) => {
        const topic = [projectId, identity.type, identity.key];
        db.run(DELETE_TOPIC_FTS, topic);
        return db.run("DELETE FROM parax_learnings WHERE project_id = ? AND category = ? AND topic_key = ?", topic).changes;
    });
}

/**
 * 每组取时间最新的一条经验，同一时刻取最后写入的一条
 * @param slug 项目代号
 */
function visibleLearnings(slug: string) {
    const rows = withProjectRead(paraxStateRoot(), slug, (db, projectId) =>
        db.query<LearningRow & {total: number}, [string]>(`SELECT * FROM (
            SELECT *, count(*) OVER () AS total, row_number() OVER (
                PARTITION BY category, topic_key ORDER BY created_at DESC, rowid DESC) AS position
            FROM parax_learnings WHERE project_id = ?
        ) WHERE position = 1`).all(projectId)) ?? [];
    const records = rows.map((row): Learning => ({
        type: row.category, key: row.topic_key, insight: row.insight, confidence: row.confidence,
        source: row.source ?? undefined, skill: row.skill_name ?? undefined,
        files: row.files_json === null ? undefined : JSON.parse(row.files_json),
        trusted: Boolean(row.is_trusted), ts: row.created_at,
    }));
    return {records, rawCount: rows[0]?.total ?? 0};
}

/**
 * 汇总经验行数和可见经验的置信度、类型与来源
 * @param slug 项目代号
 * @param values 统计所用的类型和来源
 */
export function learningStats(slug: string, values: LearningValues) {
    const {records, rawCount} = visibleLearnings(slug);
    const byType: Record<string, number> = Object.assign(Object.create(null),
        Object.fromEntries(values.types.map((type) => [type, 0])));
    const bySource: Record<string, number> = Object.assign(Object.create(null),
        Object.fromEntries([...values.sources, "unknown"].map((source) => [source, 0])));
    let confidenceTotal = 0;
    for (const record of records) {
        byType[record.type] = (byType[record.type] ?? 0) + 1;
        const source = record.source ?? "unknown";
        bySource[source] = (bySource[source] ?? 0) + 1;
        confidenceTotal += record.confidence;
    }
    return {
        rawCount,
        visibleCount: records.length,
        averageConfidence: records.length === 0
            ? 0
            : Number((confidenceTotal / records.length).toFixed(1)),
        byType,
        bySource,
    };
}

/**
 * 计算经验记录随时间衰减后的置信度
 * @param record 经验记录
 * @param now 当前时间
 * @returns 用于排序和展示的有效置信度
 */
function effectiveConfidence(record: Learning, now: Date): number {
    const confidence = record.confidence;
    const decays = record.source === "observed" || record.source === "inferred";
    if (!decays) {
        return confidence;
    }
    const timestamp = new Date(record.ts).getTime();
    const days = Math.max(0, Math.floor((now.getTime() - timestamp) / 86_400_000));
    return Math.max(0, confidence - Math.floor(days / 30));
}

/**
 * 检索当前项目的经验
 *
 * @param slug 项目代号
 * @param options 查询文本、经验类型和结果数量
 * @returns 按有效置信度和时间排序的检索结果
 */
export function searchLearnings(
    slug: string,
    options: {
        query?: string;
        type?: LearningType;
        limit: number;
    },
): Array<Learning & {_effectiveConfidence: number}> {
    const now = new Date();
    let {records: list} = visibleLearnings(slug);
    if (options.type) {
        list = list.filter((record) => record.type === options.type);
    }
    if (options.query) {
        const tokens = options.query.toLowerCase().split(/\s+/).filter(Boolean);
        if (tokens.length > 0) {
            list = list.filter((record) => {
                const files = Array.isArray(record.files) ? record.files : [];
                const haystacks = [record.key, record.insight, ...files]
                    .filter((value) => typeof value === "string").map((value) => value.toLowerCase());
                return tokens.some((token) => (
                    haystacks.some((haystack) => haystack.includes(token))
                ));
            });
        }
    }
    list.sort((left, right) => {
        const confidenceDifference = effectiveConfidence(right, now)
            - effectiveConfidence(left, now);
        if (confidenceDifference !== 0) {
            return confidenceDifference;
        }
        return right.ts.localeCompare(left.ts);
    });
    // 为每条结果附加有效置信度
    return list.slice(0, options.limit).map((record) => ({
        ...record,
        _effectiveConfidence: effectiveConfidence(record, now),
    }));
}
