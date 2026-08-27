/**
 * @fileoverview 管理项目经验记录的写入、删除与检索
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {dirname} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {appendJsonl, expandTilde, hasInjection, readJsonl} from "../lib/jsonl-store.ts";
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
    skill?: string;
    type: LearningType;
    key: string;
    insight: string;
    confidence: number;
    source?: LearningSource;
    files?: string[];
    trusted?: boolean;
    ts: string;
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
function validateLearning(record: Omit<Learning, "ts">): void {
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
    if (typeof record.insight !== "string" || record.insight.trim().length === 0) {
        throw new RangeError("learning: insight required");
    }
    if (record.source !== undefined && !LEARNING_SOURCES.includes(record.source)) {
        throw new RangeError("learning: illegal source");
    }
    // 读写两侧采用相同的文件列表类型约束
    if (
        record.files !== undefined
        && (
            !Array.isArray(record.files)
            || record.files.some((file) => typeof file !== "string")
        )
    ) {
        throw new RangeError("learning: files must be an array of strings");
    }
    if (record.skill !== undefined && typeof record.skill !== "string") {
        throw new RangeError("learning: skill must be a string");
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
 * 将经验记录投影到允许持久化和回放的字段
 *
 * @param record 原始经验记录
 * @returns 仅包含已知字段的经验记录
 */
function projectKnownFields(record: Learning): Learning {
    const projected: Learning = {
        type: record.type,
        key: record.key,
        insight: record.insight,
        confidence: record.confidence,
        ts: record.ts,
    };
    if (record.skill !== undefined) {
        projected.skill = record.skill;
    }
    if (record.source !== undefined) {
        projected.source = record.source;
    }
    if (record.files !== undefined) {
        projected.files = record.files;
    }
    if (record.trusted !== undefined) {
        projected.trusted = record.trusted;
    }
    return projected;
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
function logLearning(file: string, record: Omit<Learning, "ts">): void {
    validateLearning(record);
    const timestamp = new Date().toISOString().slice(0, 10);
    // 跨项目信任只由记录来源决定
    const trusted = record.source === "user-stated";
    const target = expandTilde(file);
    const next = projectKnownFields({...record, trusted, ts: timestamp});
    withFileLock(target, "parax-learning", () => {
        const previous = readJsonl(target)
            .filter((value): value is Learning => isWellFormedLearning(value))
            .filter((value) => value.type === next.type && value.key === next.key)
            .at(-1);
        if (previous && sameLearningContent(projectKnownFields(previous), next)) {
            return;
        }
        appendJsonl(target, next);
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
        const current = readFileSync(target, "utf8");
        let removed = 0;
        const kept = current.split(/(?<=\n)/).filter((line) => {
            try {
                const value = JSON.parse(line) as unknown;
                if (typeof value !== "object" || value === null || Array.isArray(value)) {
                    return true;
                }
                const record = value as Record<string, unknown>;
                if (record.type === identity.type && record.key === identity.key) {
                    removed++;
                    return false;
                }
            } catch {
                // 保留格式错误的行，避免删除操作丢弃无关账本内容
            }
            return true;
        }).join("");
        if (removed > 0) {
            writeFileAtomic(target, kept);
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
    if (typeof value !== "object" || value === null) {
        return false;
    }
    const record = value as Record<string, unknown>;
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
    return true;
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
    } catch {
        return [];
    }
    const files: string[] = [];
    for (const name of entries.sort()) {
        if (name === currentSlug) {
            continue;
        }
        const file = `${root}/${name}/learnings.jsonl`;
        if (existsSync(file)) {
            files.push(file);
        }
        if (files.length >= 5) {
            break;
        }
    }
    return files;
}

/**
 * 读取、校验并按类型与键去重经验记录
 *
 * @param file 经验文件路径
 * @returns 每个类型与键组合的最新有效记录
 */
function loadLearnings(file: string): Learning[] {
    const byKey = new Map<string, Learning>();
    for (const raw of readJsonl(file)) {
        if (!isWellFormedLearning(raw)) {
            console.warn(`[learnings] ${file}: skipped malformed record`);
            continue;
        }
        // 对外部写入的记录复用写侧校验
        try {
            validateLearning(raw);
        } catch {
            console.warn(`[learnings] ${file}: skipped record failing validation`);
            continue;
        }
        // 时间戳必须符合写侧生成的日期格式
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.ts)) {
            console.warn(`[learnings] ${file}: skipped record with malformed ts`);
            continue;
        }
        const identity = `${raw.type}::${raw.key}`;
        const previous = byKey.get(identity);
        if (!previous || raw.ts >= previous.ts) {
            // 仅保留允许回放的已知字段
            byKey.set(identity, projectKnownFields(raw));
        }
    }
    return [...byKey.values()];
}

/**
 * 计算经验记录随时间衰减后的置信度
 *
 * @param record 经验记录
 * @param now 用于计算记录年龄的当前时间
 * @returns 有效置信度
 */
function effectiveConfidence(record: Learning, now: Date = new Date()): number {
    const decays = record.source === "observed" || record.source === "inferred";
    if (!decays) {
        return record.confidence;
    }
    const timestamp = new Date(record.ts).getTime();
    if (Number.isNaN(timestamp)) {
        return record.confidence;
    }
    const days = Math.max(0, Math.floor((now.getTime() - timestamp) / 86_400_000));
    return Math.max(0, record.confidence - Math.floor(days / 30));
}

/**
 * 检索当前项目及可选跨项目经验
 *
 * @param file 当前项目经验文件路径
 * @param options 查询、类型、数量、时间和跨项目文件选项
 * @returns 按有效置信度和时间排序的检索结果
 */
function searchLearnings(
    file: string,
    options: {
        query?: string;
        type?: LearningType;
        limit?: number;
        now?: Date;
        crossProjectFiles?: readonly string[];
    } = {},
): Array<SearchHit & {_effectiveConfidence: number}> {
    const now = options.now ?? new Date();
    let list: SearchHit[] = loadLearnings(file);
    for (const other of options.crossProjectFiles ?? []) {
        // 跨项目记录必须显式标记为可信
        const trusted = loadLearnings(other).filter((record) => record.trusted === true);
        list.push(...trusted.map((record) => ({...record, _crossProject: true})));
    }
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
        const rightTimestamp = new Date(right.ts).getTime();
        const leftTimestamp = new Date(left.ts).getTime();
        // 无效时间排在有效时间之后
        if (Number.isNaN(rightTimestamp) && Number.isNaN(leftTimestamp)) {
            return 0;
        }
        if (Number.isNaN(rightTimestamp)) {
            return -1;
        }
        if (Number.isNaN(leftTimestamp)) {
            return 1;
        }
        return rightTimestamp - leftTimestamp;
    });
    const limited = typeof options.limit === "number"
        ? list.slice(0, options.limit)
        : list;
    // 为每条结果附加有效置信度
    return limited.map((record) => ({
        ...record,
        _effectiveConfidence: effectiveConfidence(record, now),
    }));
}

// CLI 支持的经验管理子命令
export const LEARNING_SUBCOMMANDS = ["log", "remove", "search"] as const;
// 经验管理子命令类型
type LearningSubcommand = (typeof LEARNING_SUBCOMMANDS)[number];

// 已解析的经验管理参数
type LearningArgs =
    | {cmd: "log" | "remove"}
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
                logLearning(file, record as Parameters<typeof logLearning>[1]);
            } catch (error) {
                process.stderr.write(`learning: ${(error as Error).message}\n`);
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
        case "search": {
            const file = learningsPath(slug);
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
