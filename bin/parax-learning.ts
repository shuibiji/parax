/**
 * @fileoverview 管理项目经验记录的写入、删除与检索
 */
import {existsSync, readFileSync, readdirSync, rmSync, statSync} from "node:fs";
import {dirname} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {expandTilde, hasInjection} from "../lib/jsonl-store.ts";
import {deriveSlug, projectDir} from "./parax-slug.ts";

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

// 持久化的经验记录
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
// 持久记录允许的闭合字段集合
const LEARNING_STORED_FIELDS = new Set([...LEARNING_INPUT_FIELDS, "trusted", "ts"]);

/**
 * 拒绝学习记录写入请求中的未知或派生字段
 * @param record 原始写入请求
 */
function validateLearningInputFields(record: Record<string, unknown>): void {
    const unknown = Object.keys(record).filter((field) => !LEARNING_INPUT_FIELDS.has(field));
    if (unknown.length > 0) {
        throw new RangeError(`learning: unknown input field ${unknown[0]}`);
    }
}

/**
 * 返回项目经验文件路径
 *
 * @param slug 项目标识
 * @returns 经验记录文件路径
 */
function learningsPath(slug: string): string {
    return `${projectDir(slug)}/learnings.jsonl`;
}

/**
 * 校验待写入的经验记录
 *
 * @param record 不含时间戳的经验记录
 */
function validateLearning(record: LearningInput | Learning): void {
    if (!LEARNING_TYPES.includes(record.type)) {
        throw new RangeError(`learning: illegal type "${record.type}"`);
    }
    if (typeof record.key !== "string" || !/^[a-z0-9_-]+$/.test(record.key)) {
        throw new RangeError(
            "learning: key must be a string of lowercase letters, digits, hyphens, or underscores",
        );
    }
    if (
        !Number.isInteger(record.confidence)
        || record.confidence < 1
        || record.confidence > 10
    ) {
        throw new RangeError("learning: confidence must be int 1-10");
    }
    if (
        typeof record.insight !== "string"
        || record.insight.trim().length === 0
        || record.insight.includes("\0")
    ) {
        throw new RangeError("learning: insight must be non-empty and contain no NUL bytes");
    }
    if (record.source !== undefined && !LEARNING_SOURCES.includes(record.source)) {
        throw new RangeError("learning: illegal source");
    }
    // 读写两侧采用相同的文件列表类型约束
    if (
        record.files !== undefined
        && (
            !Array.isArray(record.files)
            || record.files.some((file) =>
                typeof file !== "string" || file.includes("\0")
            )
        )
    ) {
        throw new RangeError("learning: files must be an array of strings");
    }
    if (
        record.skill !== undefined
        && (
            typeof record.skill !== "string"
            || record.skill.includes("\0")
        )
    ) {
        throw new RangeError("learning: skill must be a string without NUL bytes");
    }
    // 检查所有会在检索结果中回放的自由文本字段
    if (hasInjection(record.insight)) {
        throw new RangeError("learning: insight contains instruction-like content, rejected");
    }
    for (const file of record.files ?? []) {
        if (hasInjection(file)) {
            throw new RangeError("learning: files entry contains instruction-like content, rejected");
        }
    }
    if (record.skill && hasInjection(record.skill)) {
        throw new RangeError("learning: skill contains instruction-like content, rejected");
    }
}

/**
 * 按固定字段顺序构造持久经验记录
 *
 * @param record 已校验的经验记录
 * @returns 字段顺序固定的经验记录
 */
function canonicalLearning(record: Learning): Learning {
    return {
        type: record.type,
        key: record.key,
        insight: record.insight,
        confidence: record.confidence,
        ...(record.source === undefined ? {} : {source: record.source}),
        ...(record.skill === undefined ? {} : {skill: record.skill}),
        ...(record.files === undefined ? {} : {files: record.files}),
        trusted: record.trusted,
        ts: record.ts,
    };
}

/**
 * 比较两条经验记录的业务内容
 *
 * @param left 左侧记录
 * @param right 右侧记录
 * @returns 忽略记录日期后是否一致
 */
function sameLearningContent(left: Learning, right: Learning): boolean {
    return left.type === right.type
        && left.key === right.key
        && left.insight === right.insight
        && left.confidence === right.confidence
        && left.skill === right.skill
        && left.source === right.source
        && left.trusted === right.trusted
        && JSON.stringify(left.files ?? []) === JSON.stringify(right.files ?? []);
}

/**
 * 校验并追加一条经验记录
 *
 * @param file 经验文件路径
 * @param record 不含时间戳的经验记录
 */
function logLearning(file: string, record: LearningInput): void {
    validateLearningInputFields(record as Record<string, unknown>);
    validateLearning(record);
    if (/[\r\n]/.test(record.insight)) {
        throw new RangeError("learning: insight must be one line");
    }
    const timestamp = new Date().toISOString().slice(0, 10);
    // 跨项目信任只由记录来源决定
    const trusted = record.source === "user-stated";
    const target = expandTilde(file);
    const next = canonicalLearning({...record, trusted, ts: timestamp});
    withFileLock(target, "parax-learning", () => {
        const records = readLearningLedger(target);
        const previous = records
            .filter((value) => value.type === next.type && value.key === next.key)
            .at(-1);
        if (previous && sameLearningContent(previous, next)) {
            return;
        }
        writeFileAtomic(target, serializeLearningLedger([...records, next]));
    });
}

/**
 * 删除指定类型和键的经验记录
 *
 * @param file 经验文件路径
 * @param identity 待删除记录的类型和键
 * @returns 删除的记录数
 */
function removeLearning(file: string, identity: {type: LearningType; key: string}): number {
    const fields = Object.keys(identity).sort();
    if (
        fields.length !== 2
        || fields[0] !== "key"
        || fields[1] !== "type"
    ) {
        throw new RangeError("learning: remove identity must contain exactly type and key");
    }
    if (!LEARNING_TYPES.includes(identity.type)) {
        throw new RangeError(`learning: illegal type "${identity.type}"`);
    }
    if (typeof identity.key !== "string" || !/^[a-z0-9_-]+$/.test(identity.key)) {
        throw new RangeError(
            "learning: key must be a string of lowercase letters, digits, hyphens, or underscores",
        );
    }
    const target = expandTilde(file);
    return withFileLock(target, "parax-learning", () => {
        if (!existsSync(target)) {
            return 0;
        }
        const records = readLearningLedger(target);
        const kept = records.filter((record) =>
            record.type !== identity.type || record.key !== identity.key
        );
        const removed = records.length - kept.length;
        if (removed === 0) {
            return 0;
        }
        if (kept.length === 0) {
            rmSync(target, {force: true});
        } else {
            writeFileAtomic(target, serializeLearningLedger(kept));
        }
        return removed;
    });
}

/**
 * 判断未知值是否符合经验记录的基础结构
 *
 * @param value 待检查的值
 * @returns 符合基础结构时返回 true
 */
function isWellFormedLearning(value: unknown): value is Learning {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some((field) => !LEARNING_STORED_FIELDS.has(field))) {
        return false;
    }
    if (
        typeof record.type !== "string"
        || typeof record.key !== "string"
        || typeof record.insight !== "string"
        || typeof record.ts !== "string"
        || typeof record.confidence !== "number"
    ) {
        return false;
    }
    // 文件列表必须缺省或仅包含字符串
    if (
        record.files !== undefined
        && (
            !Array.isArray(record.files)
            || record.files.some((file: unknown) => typeof file !== "string")
        )
    ) {
        return false;
    }
    if (typeof record.trusted !== "boolean") {
        return false;
    }
    return true;
}

/**
 * 判断经验日期是否是有效日历日期
 * @param value 待检查日期
 * @returns 日期是否符合写侧格式
 */
function isLearningDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * 将经验记录序列化为固定字段顺序的 JSONL 行
 * @param record 经验记录
 * @returns 不含结尾换行的 JSON 文本
 */
function serializeLearning(record: Learning): string {
    return JSON.stringify(canonicalLearning(record));
}

/**
 * 构造经验账本格式错误
 * @param file 经验账本路径
 * @param reason 错误原因
 * @returns 带路径的格式错误
 */
function malformedLedger(file: string, reason: string): Error {
    return new Error(`learning: malformed ledger ${file}: ${reason}`);
}

/**
 * 严格解析经验账本字节和每条持久记录
 * @param text 经验账本文本
 * @param file 经验账本路径
 * @returns 已校验记录
 */
function parseLearningLedger(text: string, file: string): Learning[] {
    if (
        text.length === 0
        || text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        throw malformedLedger(file, "must use LF and exactly one final newline");
    }

    const lines = text.slice(0, -1).split("\n");
    const records: Learning[] = [];
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index]!;
        if (line.length === 0) {
            throw malformedLedger(file, `line ${index + 1} is blank`);
        }
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch {
            throw malformedLedger(file, `line ${index + 1} is not valid JSON`);
        }
        if (!isWellFormedLearning(value)) {
            throw malformedLedger(file, `line ${index + 1} has invalid or unknown fields`);
        }
        try {
            validateLearning(value);
        } catch (error) {
            throw malformedLedger(file, `line ${index + 1}: ${(error as Error).message}`);
        }
        if (value.trusted !== (value.source === "user-stated")) {
            throw malformedLedger(file, `line ${index + 1} has inconsistent trusted`);
        }
        if (!isLearningDate(value.ts)) {
            throw malformedLedger(file, `line ${index + 1} has invalid ts`);
        }
        const canonical = canonicalLearning(value);
        if (serializeLearning(canonical) !== line) {
            throw malformedLedger(file, `line ${index + 1} is not canonical JSON`);
        }
        records.push(canonical);
    }
    return records;
}

/**
 * 读取并严格解析经验账本
 * @param file 经验账本路径
 * @returns 已校验记录
 */
function readLearningLedger(file: string): Learning[] {
    const target = expandTilde(file);
    let text: string;
    try {
        text = readFileSync(target, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw new Error(`learning: cannot read ledger ${target}: ${(error as Error).message}`);
    }
    return parseLearningLedger(text, target);
}

/**
 * 将经验记录序列化为完整账本
 * @param records 经验记录
 * @returns 带一个结尾换行的 JSONL 文本
 */
function serializeLearningLedger(records: readonly Learning[]): string {
    return `${records.map(serializeLearning).join("\n")}\n`;
}

// 检索结果附带的跨项目标记
type SearchHit = Learning & {_crossProject?: boolean};

/**
 * 列出其他项目的经验文件，最多返回五个
 *
 * @param currentSlug 当前项目标识
 * @returns 其他项目的经验文件路径
 */
function crossProjectFiles(currentSlug: string): string[] {
    // 列目录前将项目根路径展开为真实路径
    const root = expandTilde(dirname(projectDir(currentSlug)));
    let entries: string[];
    try {
        entries = readdirSync(root);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw new Error(`learning: cannot list projects ${root}: ${(error as Error).message}`);
    }
    const files: string[] = [];
    for (const name of entries.sort()) {
        if (name === currentSlug) {
            continue;
        }
        const file = `${root}/${name}/learnings.jsonl`;
        try {
            statSync(file);
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            // 没有账本，或这一项不是目录
            if (code === "ENOENT" || code === "ENOTDIR") {
                continue;
            }
            throw new Error(`learning: cannot read ledger ${file}: ${(error as Error).message}`);
        }
        files.push(file);
        if (files.length >= 5) {
            break;
        }
    }
    return files;
}

/**
 * 按类型和键保留日期最新的经验记录
 * @param records 已校验经验记录
 * @param keepEarlierOnSameDate 日期相同时保留先出现的记录，否则以后出现的为准
 * @returns 每个类型与键组合的最新记录
 */
function collapseLearnings<T extends Learning>(records: readonly T[], keepEarlierOnSameDate = false): T[] {
    const byKey = new Map<string, T>();
    for (const record of records) {
        const identity = `${record.type}::${record.key}`;
        const previous = byKey.get(identity);
        if (!previous || record.ts > previous.ts || (!keepEarlierOnSameDate && record.ts === previous.ts)) {
            byKey.set(identity, record);
        }
    }
    return [...byKey.values()];
}

/**
 * 汇总严格校验后的当前项目经验
 * @param file 经验文件路径
 * @returns 原始数量、可见数量、平均置信度和类型分布
 */
function learningStats(file: string): {
    rawCount: number;
    visibleCount: number;
    averageConfidence: number;
    byType: Record<LearningType, number>;
} {
    const records = readLearningLedger(file);
    const byType = Object.fromEntries(
        LEARNING_TYPES.map((type) => [type, 0]),
    ) as Record<LearningType, number>;
    let confidenceTotal = 0;
    for (const record of records) {
        byType[record.type]++;
        confidenceTotal += record.confidence;
    }
    return {
        rawCount: records.length,
        visibleCount: collapseLearnings(records).length,
        averageConfidence: records.length === 0
            ? 0
            : Number((confidenceTotal / records.length).toFixed(2)),
        byType,
    };
}

/**
 * 计算经验记录随时间衰减后的置信度
 *
 * @param record 经验记录
 * @param now 用于计算记录年龄的当前时间
 * @returns 有效置信度
 */
function effectiveConfidence(record: Learning, now: Date): number {
    const decays = record.source === "observed" || record.source === "inferred";
    if (!decays) {
        return record.confidence;
    }
    const timestamp = new Date(record.ts).getTime();
    const days = Math.max(0, Math.floor((now.getTime() - timestamp) / 86_400_000));
    return Math.max(0, record.confidence - Math.floor(days / 30));
}

/**
 * 检索当前项目及可选跨项目经验
 *
 * @param file 当前项目经验文件路径
 * @param options 查询、类型、数量和跨项目文件选项
 * @returns 按有效置信度和时间排序的检索结果
 */
function searchLearnings(
    file: string,
    options: {
        query?: string;
        type?: LearningType;
        limit: number;
        crossProjectFiles?: readonly string[];
    },
): Array<SearchHit & {_effectiveConfidence: number}> {
    const now = new Date();
    const records: SearchHit[] = collapseLearnings(readLearningLedger(file));
    for (const other of options.crossProjectFiles ?? []) {
        // 跨项目记录必须显式标记为可信，先逐条筛掉不可信的，再取该项目每个类型与键的最新记录
        records.push(...collapseLearnings(readLearningLedger(other).filter((record) => record.trusted === true))
            .map((record) => ({...record, _crossProject: true})));
    }
    // 跨项目合并时只有日期更新的记录才替换，同一天的保留当前项目或先列出的项目
    let list = collapseLearnings(records, true);
    if (options.type) {
        list = list.filter((record) => record.type === options.type);
    }
    if (options.query) {
        const tokens = options.query.toLowerCase().split(/\s+/).filter(Boolean);
        if (tokens.length > 0) {
            list = list.filter((record) => {
                const haystacks = [
                    record.key.toLowerCase(),
                    record.insight.toLowerCase(),
                    ...(record.files ?? []).map((file) => file.toLowerCase()),
                ];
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
        return new Date(right.ts).getTime() - new Date(left.ts).getTime();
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
        crossProject: boolean;
    };

// 经验管理参数解析结果
export type LearningArgvParseResult =
    | {ok: true; value: LearningArgs}
    | {ok: false; error: string};

/**
 * 判断参数值是否是文档占位符
 *
 * @param value 待检查的参数值
 * @returns 是占位符时返回 true
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析经验管理 CLI 参数
 *
 * @param argv 命令参数
 * @param options 占位符解析选项
 * @returns 成功时返回结构化参数，失败时返回错误信息
 */
export function parseLearningArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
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
    let crossProject = false;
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
        if (value === undefined || value.startsWith("--")) {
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
            const placeholder = options.allowPlaceholders && isPlaceholder(taken);
            if (token === "--limit") {
                if (!placeholder && !/^[1-9]\d*$/.test(taken)) {
                    return {ok: false, error: `learning search: illegal --limit "${taken}" (expect a positive integer)`};
                }
                if (!placeholder) {
                    limit = parseInt(taken, 10);
                }
            } else if (token === "--type") {
                if (!placeholder && !(LEARNING_TYPES as readonly string[]).includes(taken)) {
                    return {ok: false, error: `learning: illegal --type "${taken}" (allowed: ${LEARNING_TYPES.join("|")})`};
                }
                if (!placeholder) {
                    type = taken as LearningType;
                }
            } else if (!placeholder) {
                query = taken;
            }
        } else if (token === "--cross-project") {
            crossProject = true;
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
            crossProject,
            ...(type === undefined ? {} : {type}),
        },
    };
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
    // 项目标识由工具内部推导并通过 projectDir 规范化
    const slug = deriveSlug();
    switch (args.cmd) {
        case "log": {
            // JSON 仅从标准输入读取
            const file = learningsPath(slug);
            let text = "";
            try {
                text = readFileSync("/dev/stdin", "utf8").trim();
            } catch {
                // 标准输入不可用
            }
            if (!text) {
                process.stderr.write("learning log: empty input — JSON must come from stdin\n");
                return 1;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(text);
            } catch {
                process.stderr.write("learning: invalid JSON\n");
                return 1;
            }
            // JSON.parse 也接受非对象值，因此需要运行时校验
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
                process.stderr.write("learning: record must be a JSON object\n");
                return 1;
            }
            const record = parsed as Record<string, unknown>;
            try {
                logLearning(file, record as LearningInput);
            } catch (error) {
                process.stderr.write(`${(error as Error).message}\n`);
                return 1;
            }
            return 0;
        }
        case "remove": {
            const file = learningsPath(slug);
            let text = "";
            try {
                text = readFileSync("/dev/stdin", "utf8").trim();
            } catch {
                // 标准输入不可用
            }
            if (!text) {
                process.stderr.write("learning remove: empty input — JSON must come from stdin\n");
                return 1;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(text);
            } catch {
                process.stderr.write("learning: invalid JSON\n");
                return 1;
            }
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
                process.stderr.write("learning: identity must be a JSON object\n");
                return 1;
            }
            const identity = parsed as Record<string, unknown>;
            try {
                const removed = removeLearning(file, identity as {type: LearningType; key: string});
                process.stdout.write(`REMOVED: ${removed}\n`);
            } catch (error) {
                process.stderr.write(`${(error as Error).message}\n`);
                return 1;
            }
            return 0;
        }
        case "stats": {
            const file = learningsPath(slug);
            try {
                process.stdout.write(JSON.stringify(learningStats(file)));
            } catch (error) {
                process.stderr.write(`${(error as Error).message}\n`);
                return 1;
            }
            return 0;
        }
        case "search": {
            const file = learningsPath(slug);
            try {
                process.stdout.write(JSON.stringify(searchLearnings(
                    file,
                    {
                        query: args.query,
                        limit: args.limit,
                        type: args.type,
                        ...(args.crossProject
                            ? {crossProjectFiles: crossProjectFiles(slug)}
                            : {}),
                    },
                )));
            } catch (error) {
                process.stderr.write(`${(error as Error).message}\n`);
                return 1;
            }
            return 0;
        }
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
