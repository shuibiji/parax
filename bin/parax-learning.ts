/**
 * @fileoverview 管理项目经验记录的写入、删除与检索
 */
import {readFileSync} from "node:fs";
import {newId, refreshFts, utcNow, type LearningRow} from "../lib/db";
import {hasInjection} from "../lib/decision-log";
import {readPlanning, writePlanning} from "../lib/plan-artifact";
import {paraxStateRoot} from "../lib/project-settings";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug";

// 支持的经验类型
const LEARNING_TYPES = [
    "pattern",
    "pitfall",
    "preference",
    "architecture",
    "tool",
    "operational",
    "investigation",
] as const;
// 经验类型
type LearningType = (typeof LEARNING_TYPES)[number];

// 支持的经验来源
const LEARNING_SOURCES = ["observed", "user-stated", "inferred", "cross-model"] as const;
// 经验来源
type LearningSource = (typeof LEARNING_SOURCES)[number];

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
type LearningInput = Omit<Learning, "trusted" | "ts">;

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
 */
function validateLearning(record: LearningInput): void {
    const unknown = Object.keys(record).find((field) => !LEARNING_INPUT_FIELDS.has(field));
    if (unknown !== undefined) {
        throw new RangeError(`learning: unknown input field ${unknown}`);
    }
    if (!LEARNING_TYPES.includes(record.type)) {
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
    if (record.source !== undefined && !LEARNING_SOURCES.includes(record.source)) {
        throw new RangeError("learning: illegal source");
    }
    if (record.files !== undefined && (!Array.isArray(record.files) || record.files.some((file) => typeof file !== "string"))) {
        throw new RangeError("learning: files must be an array of strings");
    }
    if (record.skill !== undefined && typeof record.skill !== "string") {
        throw new RangeError("learning: skill must be a string");
    }
}

/**
 * 写入一条经验和对应的全文索引
 * @param slug 项目代号
 * @param record 不含派生字段的经验记录
 */
function logLearning(slug: string, record: LearningInput): void {
    validateLearning(record);
    writePlanning(paraxStateRoot(), slug, (db, projectId, user, machine) => {
        const id = newId();
        db.run(`INSERT INTO parax_learnings (id, created_by, created_at, updated_by, updated_at, machine_id,
            project_id, category, topic_key, insight, confidence, source, skill_name, files_json, is_trusted)
            VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
        [id, user, utcNow(), machine, projectId, record.type, record.key, record.insight, record.confidence,
            record.source ?? null, record.skill ?? null, record.files ? JSON.stringify(record.files) : null,
            Number(record.source === "user-stated")]);
        db.run(`DELETE FROM parax_search_fts WHERE source_table = 'parax_learnings'
            AND source_id IN (SELECT id FROM parax_learnings WHERE project_id = ? AND category = ? AND topic_key = ?)`,
        [projectId, record.type, record.key]);
        refreshFts(db, {source_table: "parax_learnings", source_id: id, title: record.key, content: record.insight,
            tags: [record.type, record.skill, ...record.files ?? []].join(" ")});
    });
}

/**
 * 按类型和键一次撤下全部历史经验及索引
 * @param slug 项目代号
 * @param identity 待删除记录的类型和键
 */
function removeLearning(slug: string, identity: {type: string; key: string}): number {
    const fields = Object.keys(identity).sort();
    if (fields.length !== 2 || fields[0] !== "key" || fields[1] !== "type") {
        throw new RangeError("learning: remove identity must contain exactly type and key");
    }
    if (typeof identity.type !== "string" || !identity.type || typeof identity.key !== "string" || !identity.key) {
        throw new RangeError("learning: remove type and key must be non-empty strings");
    }
    const root = paraxStateRoot();
    if (!readPlanning(root, slug, () => true)) {
        return 0;
    }
    return writePlanning(root, slug, (db, projectId, user) => {
        db.run(`DELETE FROM parax_search_fts WHERE source_table = 'parax_learnings'
            AND source_id IN (SELECT id FROM parax_learnings
                WHERE project_id = ? AND category = ? AND topic_key = ? AND deleted_at IS NULL)`,
        [projectId, identity.type, identity.key]);
        // 避免把全文索引的写入计入 changes，失败时由外层事务回滚
        return db.run(`UPDATE OR FAIL parax_learnings SET updated_by = ?1, updated_at = ?2, deleted_by = ?1, deleted_at = ?2
            WHERE project_id = ?3 AND category = ?4 AND topic_key = ?5 AND deleted_at IS NULL`,
        [user, utcNow(), projectId, identity.type, identity.key]).changes;
    });
}

/**
 * 每组取时间最新的一条经验，同一时刻取最后写入的一条
 * @param slug 项目代号
 */
function visibleLearnings(slug: string) {
    const rows = readPlanning(paraxStateRoot(), slug, (db, projectId) =>
        db.query<LearningRow & {total: number}, [string]>(`SELECT * FROM (
            SELECT *, count(*) OVER () AS total, row_number() OVER (
                PARTITION BY category, topic_key ORDER BY created_at DESC, rowid DESC) AS position
            FROM parax_learnings WHERE project_id = ? AND deleted_at IS NULL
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
 * 汇总未删经验行数和可见经验的置信度、类型与来源
 * @param slug 项目代号
 */
function learningStats(slug: string) {
    const {records, rawCount} = visibleLearnings(slug);
    const byType: Record<string, number> = Object.assign(Object.create(null),
        Object.fromEntries(LEARNING_TYPES.map((type) => [type, 0])));
    const bySource: Record<string, number> = Object.assign(Object.create(null),
        Object.fromEntries([...LEARNING_SOURCES, "unknown"].map((source) => [source, 0])));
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

// CLI 支持的经验管理子命令
export const LEARNING_SUBCOMMANDS = ["log", "remove", "search", "stats"] as const;
// 经验管理子命令类型
type LearningSubcommand = (typeof LEARNING_SUBCOMMANDS)[number];

// 已解析的经验管理参数
type LearningArgs =
    | {cmd: "log" | "remove" | "stats"}
    | {
        cmd: "search";
        limit: number;
        type?: LearningType;
        query: string;
    };

// 经验管理参数解析结果
type LearningArgvParseResult =
    | {ok: true; value: LearningArgs}
    | {ok: false; error: string};

/**
 * 解析经验管理 CLI 参数
 *
 * @param argv 命令参数
 * @returns 成功时返回结构化参数，失败时返回错误信息
 */
export function parseLearningArgv(
    argv: readonly string[],
): LearningArgvParseResult {
    const [rawCmd = "", ...args] = argv;
    if (!(LEARNING_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
        return {ok: false, error: `learning: unknown subcommand (${LEARNING_SUBCOMMANDS.join(" | ")})`};
    }
    const cmd = rawCmd as LearningSubcommand;
    if (cmd === "log" || cmd === "remove") {
        if (args.length > 0) {
            return {
                ok: false,
                error: `learning ${cmd}: unexpected positional argument "${args[0]}" — slug is auto-derived, JSON must come from stdin (printf '%s' '<json>' | ... ${cmd})`,
            };
        }
        return {ok: true, value: {cmd}};
    }
    if (cmd === "stats") {
        if (args.length > 0) {
            return {
                ok: false,
                error: `learning stats: unexpected positional argument "${args[0]}" — slug is auto-derived`,
            };
        }
        return {ok: true, value: {cmd}};
    }
    let limit = 10;
    let type: LearningType | undefined;
    let query = "";
    /**
     * 读取指定旗标后的参数值
     *
     * @param index 旗标在参数数组中的索引
     * @param flag 用于报错的旗标名
     * @returns 参数值或解析错误
     */
    const takeValue = (
        index: number,
        flag: string,
    ): LearningArgvParseResult | string => {
        const value = args[index + 1];
        if (value === undefined || (flag !== "--query" && value.startsWith("--"))) {
            return {ok: false, error: `learning search: ${flag} requires a value`};
        }
        return value;
    };
    for (let index = 0; index < args.length; index++) {
        const token = args[index]!;
        if (token === "--limit" || token === "--type" || token === "--query") {
            const taken = takeValue(index, token);
            if (typeof taken !== "string") {
                return taken;
            }
            index++;
            if (token === "--limit") {
                if (!/^[1-9]\d*$/.test(taken)) {
                    return {ok: false, error: `learning search: illegal --limit "${taken}" (expect a positive integer)`};
                }
                limit = parseInt(taken, 10);
            } else if (token === "--type") {
                if (!(LEARNING_TYPES as readonly string[]).includes(taken)) {
                    return {ok: false, error: `learning: illegal --type "${taken}" (allowed: ${LEARNING_TYPES.join("|")})`};
                }
                type = taken as LearningType;
            } else {
                query = taken;
            }
        } else if (token.startsWith("--")) {
            return {ok: false, error: `learning search: unknown option "${token}"`};
        } else {
            return {
                ok: false,
                error: `learning search: unexpected positional argument "${token}" — slug is auto-derived; only flags allowed`,
            };
        }
    }
    return {
        ok: true,
        value: {
            cmd,
            query,
            limit,
            ...(type === undefined ? {} : {type}),
        },
    };
}

/**
 * 从标准输入读取新增记录或删除身份
 * @param cmd 当前写入命令
 */
function readStdinJsonObject(cmd: "log" | "remove"): Record<string, unknown> {
    const text = readFileSync(0, "utf8").trim();
    if (!text) {
        throw new Error(`learning ${cmd}: empty input — JSON must come from stdin`);
    }
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("learning: invalid JSON");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`learning: ${cmd === "log" ? "record" : "identity"} must be a JSON object`);
    }
    return value as Record<string, unknown>;
}

/**
 * 分派经验管理子命令
 *
 * @param argv 命令参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const parsed = parseLearningArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`${parsed.error}\n`);
        return 1;
    }
    const args = parsed.value;
    try {
        assertAbsoluteStateRoot();
        const slug = deriveSlug();
        switch (args.cmd) {
            case "log":
                logLearning(slug, readStdinJsonObject("log") as LearningInput);
                break;
            case "remove": {
                const identity = readStdinJsonObject("remove") as {type: string; key: string};
                process.stdout.write(`REMOVED: ${removeLearning(slug, identity)}\n`);
                break;
            }
            case "stats":
                process.stdout.write(JSON.stringify(learningStats(slug)));
                break;
            case "search":
                process.stdout.write(JSON.stringify(searchLearnings(slug, args)));
                break;
        }
        return 0;
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        return 1;
    }
}

/**
 * 运行经验管理 CLI 并设置退出状态
 */
function main(): void {
    process.exit(dispatch(process.argv.slice(2)));
}

if (import.meta.main) {
    main();
}
