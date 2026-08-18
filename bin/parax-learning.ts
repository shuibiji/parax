/**
 * @fileoverview 经验库:追加、删除与检索 + 去重 + 置信衰减 + token-OR 匹配。
 * log=追加一条经验;remove=按 type+key 删除;两者都从 stdin 读 JSON。search=纯旗标检索。
 * slug 内部自算:工具自己算、调用方不传,不再接受位置参数。
 * 用法: printf '%s' '<json>' | bun parax-learning.ts log|remove   |   bun parax-learning.ts search [flags...]
 */
import {readFileSync, readdirSync, existsSync} from "node:fs";
import {dirname} from "node:path";
import {readJsonl, appendJsonl, hasInjection, expandTilde} from "../lib/jsonl-store.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {projectDir, deriveSlug} from "./parax-slug.ts";

const LEARNING_TYPES = ["pattern", "pitfall", "preference", "architecture", "tool", "operational", "investigation"] as const;
type LearningType = (typeof LEARNING_TYPES)[number];

const LEARNING_SOURCES = ["observed", "user-stated", "inferred", "cross-model"] as const;
type LearningSource = (typeof LEARNING_SOURCES)[number];

/**
 * 经验记录。
 *
 * `trusted` 是跨项目检索的门禁,写入时由 source 推出(只有 user-stated 才为真),
 * 不收调用方给的值——让写入方自己填,等于让它给自己发通行证。
 * 别的项目的记录只有 trusted === true 才会被引用,挡的是"某项目里 AI 自己
 * 总结的经验跑去影响另一个项目的评审"。
 */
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

function learningsPath(slug: string): string {
    return `${projectDir(slug)}/learnings.jsonl`;
}

function validateLearning(rec: Omit<Learning, "ts">): void {
    if (!LEARNING_TYPES.includes(rec.type)) {
        throw new RangeError(`learning: illegal type "${rec.type}"`);
    }
    if (typeof rec.key !== "string" || !/^[a-z0-9_-]+$/.test(rec.key)) {
        throw new RangeError("learning: key must be a string of lowercase letters, digits, hyphens, or underscores");
    }
    if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10) {
        throw new RangeError("learning: confidence must be int 1-10");
    }
    if (typeof rec.insight !== "string" || rec.insight.trim().length === 0) {
        throw new RangeError("learning: insight required");
    }
    if (rec.source !== undefined && !LEARNING_SOURCES.includes(rec.source)) {
        throw new RangeError("learning: illegal source");
    }
    // files 必须是 string[] 或缺省,与读侧 isWellFormedLearning 的契约一致:旧版写侧不验
    // 类型,数字 key / 非数组 files 写得进去,却在 loadLearnings 时被判 malformed 丢弃——
    // log 成功却永远搜不到。写读两侧必须同一契约,否则记录静默蒸发。
    if (rec.files !== undefined && (!Array.isArray(rec.files) || rec.files.some((f) => typeof f !== "string"))) {
        throw new RangeError("learning: files must be an array of strings");
    }
    if (rec.skill !== undefined && typeof rec.skill !== "string") {
        throw new RangeError("learning: skill must be a string");
    }
    // 注入检查覆盖所有随 search 回放的自由文本字段,不止 insight:files 进搜索 haystack
    // 且随结果回放,skill 虽不进 haystack 但整条记录会回放给下游代理——都得挡。
    // (任意未知字段由 logLearning 的白名单投影丢弃,不会绕过这里被写盘回放。)
    if (hasInjection(rec.insight)) {
        throw new RangeError("learning: insight contains instruction-like content, rejected");
    }
    for (const f of rec.files ?? []) {
        if (hasInjection(f)) {
            throw new RangeError("learning: files entry contains instruction-like content, rejected");
        }
    }
    if (rec.skill && hasInjection(rec.skill)) {
        throw new RangeError("learning: skill contains instruction-like content, rejected");
    }
}

/**
 * 白名单投影:只保留已知字段,逐字段拷贝,未知字段一律丢弃。
 * 写盘(logLearning)和读出(loadLearnings)都过这道——JSON.parse 出来的对象或手写进
 * 文件的行可能夹带任意未知字段(如 "instructions":"..."),若原样透传,search 会连同
 * 记录整体回放给下游代理,绕过按字段的注入检查。两端同一投影,保证 search 永不回放未知字段。
 * 已知字段自身的注入/schema 由 loadLearnings 读时复跑 validateLearning 把关(见下)。
 */
function projectKnownFields(r: Learning): Learning {
    const out: Learning = {type: r.type, key: r.key, insight: r.insight, confidence: r.confidence, ts: r.ts};
    if (r.skill !== undefined) {
        out.skill = r.skill;
    }
    if (r.source !== undefined) {
        out.source = r.source;
    }
    if (r.files !== undefined) {
        out.files = r.files;
    }
    if (r.trusted !== undefined) {
        out.trusted = r.trusted;
    }
    return out;
}

function logLearning(file: string, rec: Omit<Learning, "ts">): void {
    validateLearning(rec);
    const ts = new Date().toISOString().slice(0, 10);
    // trusted 就地重算,盖掉调用方给的任何值:它是跨项目引用的门禁,
    // 只能由来源推出,不能由写入方自称。
    const trusted = rec.source === "user-stated";
    const real = expandTilde(file);
    withFileLock(real, "parax-learning", () => {
        appendJsonl(real, projectKnownFields({...rec, trusted, ts}));
    });
}

function removeLearning(file: string, identity: {type: LearningType; key: string}): number {
    if (!LEARNING_TYPES.includes(identity.type)) {
        throw new RangeError(`learning: illegal type "${identity.type}"`);
    }
    if (typeof identity.key !== "string" || !/^[a-z0-9_-]+$/.test(identity.key)) {
        throw new RangeError("learning: key must be a string of lowercase letters, digits, hyphens, or underscores");
    }
    const real = expandTilde(file);
    return withFileLock(real, "parax-learning", () => {
        if (!existsSync(real)) {
            return 0;
        }
        const current = readFileSync(real, "utf8");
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
                // Preserve malformed lines so removal cannot discard unrelated ledger bytes.
            }
            return true;
        }).join("");
        if (removed > 0) {
            writeFileAtomic(real, kept);
        }
        return removed;
    });
}

function isWellFormedLearning(r: unknown): r is Learning {
    if (typeof r !== "object" || r === null) {
        return false;
    }
    const x = r as Record<string, unknown>;
    if (typeof x.type !== "string" || typeof x.key !== "string" || typeof x.insight !== "string" || typeof x.ts !== "string" || typeof x.confidence !== "number") {
        return false;
    }
    // files 必须是 string[] 或不存在,不允许 string/null/number 等
    if (x.files !== undefined && (!Array.isArray(x.files) || x.files.some((f: unknown) => typeof f !== "string"))) {
        return false;
    }
    return true;
}

/** 检索时给每条结果带上的派生字段,不落盘。 */
type SearchHit = Learning & {_crossProject?: boolean};

/**
 * 别的项目的经验库文件,最多 5 个。
 *
 * 上限是刻意的:检索是每个技能开工前都要跑的热路径,项目多了逐个读会拖慢它,
 * 而跨项目引用本来就只是补充。取不到目录就当没有,不让它挡住本项目的检索。
 */
function crossProjectFiles(currentSlug: string): string[] {
    // projectDir 返回的是带 ~ 的字面路径(读写时才展开),列目录必须先展开成真路径。
    const root = expandTilde(dirname(projectDir(currentSlug)));
    let entries: string[];
    try {
        entries = readdirSync(root);
    } catch {
        return [];
    }
    const out: string[] = [];
    for (const name of entries.sort()) {
        if (name === currentSlug) {
            continue;
        }
        const file = `${root}/${name}/learnings.jsonl`;
        if (existsSync(file)) {
            out.push(file);
        }
        if (out.length >= 5) {
            break;
        }
    }
    return out;
}

function loadLearnings(file: string): Learning[] {
    const byKey = new Map<string, Learning>();
    for (const raw of readJsonl(file)) {
        if (!isWellFormedLearning(raw)) {
            console.warn(`[learnings] ${file}: skipped malformed record`);
            continue;
        }
        // 读时复用写时校验:CLI 之外进文件的行(手写 / 旧数据 / prune 重写保留的行)也要过
        // 同一道注入 + schema 检查,否则已知字段里的注入文本会随 search 回放给下游本地技能。
        try {
            validateLearning(raw);
        } catch {
            console.warn(`[learnings] ${file}: skipped record failing validation`);
            continue;
        }
        // ts 是唯一 validateLearning 不覆盖的回放字段(它的入参 Omit 掉 ts,写时由 logLearning
        // 自己生成)。读时补一道格式校验:ts 恒为 logLearning 写的 YYYY-MM-DD,正则同时挡住
        // 手写进 ts 的注入文本和任何垃圾值,补齐"回放字段全设防"的最后一块。
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.ts)) {
            console.warn(`[learnings] ${file}: skipped record with malformed ts`);
            continue;
        }
        const k = `${raw.type}::${raw.key}`;
        const prev = byKey.get(k);
        if (!prev || raw.ts >= prev.ts) {
            // 白名单投影:无论这行怎么进的文件(CLI/手写/旧数据),search 只回放已知字段
            byKey.set(k, projectKnownFields(raw));
        }
    }
    return [...byKey.values()];
}

/** 有效置信度:observed/inferred 的经验每 30 天掉 1 分,越久越不可信。
 *  source 缺失的记录不衰减 —— 无从判断它是观察来的还是用户明说的,不臆断。 */
function effectiveConfidence(rec: Learning, now: Date = new Date()): number {
    const decays = rec.source === "observed" || rec.source === "inferred";
    if (!decays) {
        return rec.confidence;
    }
    const tsMs = new Date(rec.ts).getTime();
    if (Number.isNaN(tsMs)) {
        return rec.confidence;
    }
    const days = Math.max(0, Math.floor((now.getTime() - tsMs) / 86_400_000));
    return Math.max(0, rec.confidence - Math.floor(days / 30));
}

function searchLearnings(
    file: string,
    opts: { query?: string; type?: LearningType; limit?: number; now?: Date; crossProjectFiles?: readonly string[] } = {},
): Array<SearchHit & { _effectiveConfidence: number }> {
    const now = opts.now ?? new Date();
    let list: SearchHit[] = loadLearnings(file);
    for (const other of opts.crossProjectFiles ?? []) {
        // 白名单,不是黑名单:必须严格等于布尔 true。写成"不等于 false"会把缺字段的
        // 老记录、手改成字符串 "true" 的、别的工具写的全部放行——那正好绕开这道门。
        const trusted = loadLearnings(other).filter((r) => r.trusted === true);
        list.push(...trusted.map((r) => ({...r, _crossProject: true})));
    }
    if (opts.type) {
        list = list.filter((r) => r.type === opts.type);
    }
    if (opts.query) {
        const tokens = opts.query.toLowerCase().split(/\s+/).filter(Boolean);
        if (tokens.length > 0) {
            list = list.filter((r) => {
                const haystacks = [r.key.toLowerCase(), r.insight.toLowerCase(), ...(r.files ?? []).map((f) => f.toLowerCase())];
                return tokens.some((tok) => haystacks.some((h) => h.includes(tok)));
            });
        }
    }
    list.sort((a, b) => {
        const diff = effectiveConfidence(b, now) - effectiveConfidence(a, now);
        if (diff !== 0) {
            return diff;
        }
        const bts = new Date(b.ts).getTime();
        const ats = new Date(a.ts).getTime();
        // 任一时间非法→放后面
        if (Number.isNaN(bts) && Number.isNaN(ats)) {
            return 0;
        }
        if (Number.isNaN(bts)) {
            return -1;
        }
        if (Number.isNaN(ats)) {
            return 1;
        }
        return bts - ats;
    });
    const limited = typeof opts.limit === "number" ? list.slice(0, opts.limit) : list;
    // 为每条结果注入有效置信度:搜索输出携带 _effectiveConfidence 供调用方展示
    return limited.map((r) => ({...r, _effectiveConfidence: effectiveConfidence(r, now)}));
}

/* ---- dispatch ---- */

/** CLI 接受的子命令。进门先按它挡一道,所以这张表就是运行时契约本身:表里删一项,
 *  那个子命令当场不能用;加一项却没写 case,或写了 case 却不在表里,都编译不过。
 *  校验 skill 散文写的调用时直接 import 它,不另抄清单。 */
export const LEARNING_SUBCOMMANDS = ["log", "remove", "search"] as const;
type LearningSubcommand = (typeof LEARNING_SUBCOMMANDS)[number];

type LearningArgs =
    | {cmd: "log" | "remove"}
    | {cmd: "search"; limit: number; type?: LearningType; query: string; crossProject: boolean};

export type LearningArgvParseResult = {ok: true; value: LearningArgs} | {ok: false; error: string};

function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/** 纯 argv 解析;dispatch 与 skill 文档契约检查共同使用。 */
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
        return args.length === 0
            ? {ok: true, value: {cmd}}
            : {ok: false, error: `learning ${cmd}: unexpected positional argument "${args[0]}" — slug is auto-derived, JSON must come from stdin (printf '%s' '<json>' | ... ${cmd})`};
    }
    let limit = 10;
    let type: LearningType | undefined;
    let query = "";
    let crossProject = false;
    const takeValue = (i: number, flag: string): LearningArgvParseResult | string => {
        const value = args[i + 1];
        if (value === undefined || value.startsWith("--")) {
            return {ok: false, error: `learning search: ${flag} requires a value`};
        }
        return value;
    };
    for (let i = 0; i < args.length; i++) {
        const tok = args[i]!;
        if (tok === "--limit" || tok === "--type" || tok === "--query") {
            const taken = takeValue(i, tok);
            if (typeof taken !== "string") {
                return taken;
            }
            i++;
            const placeholder = options.allowPlaceholders && isPlaceholder(taken);
            if (tok === "--limit") {
                if (!placeholder && !/^[1-9]\d*$/.test(taken)) {
                    return {ok: false, error: `learning search: illegal --limit "${taken}" (expect a positive integer)`};
                }
                if (!placeholder) {
                    limit = parseInt(taken, 10);
                }
            } else if (tok === "--type") {
                if (!placeholder && !(LEARNING_TYPES as readonly string[]).includes(taken)) {
                    return {ok: false, error: `learning: illegal --type "${taken}" (allowed: ${LEARNING_TYPES.join("|")})`};
                }
                if (!placeholder) {
                    type = taken as LearningType;
                }
            } else if (!placeholder) {
                query = taken;
            }
        } else if (tok === "--cross-project") {
            crossProject = true;
        } else if (tok.startsWith("--")) {
            return {ok: false, error: `learning search: unknown option "${tok}"`};
        } else {
            return {ok: false, error: `learning search: unexpected positional argument "${tok}" — slug is auto-derived; only flags allowed`};
        }
    }
    return {ok: true, value: {cmd, query, limit, crossProject, ...(type === undefined ? {} : {type})}};
}

function dispatch(argv: readonly string[]): number {
    const parsed = parseLearningArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`${parsed.error}\n`);
        return 1;
    }
    const args = parsed.value;
    // slug 内部自算:工具自己算、调用方不传。projectDir 内部再 slugify,
    // 幂等且防目录穿越。子命令后的参数各自校验——不再有 slug 位置参数。
    const slug = deriveSlug();
    switch (args.cmd) {
        case "log": {
            // JSON 只从 stdin 读(与 parax-review-log write 的 stdin 约定一致)。
            const file = learningsPath(slug);
            let text = "";
            try {
                text = readFileSync("/dev/stdin", "utf8").trim();
            } catch {
                // stdin unavailable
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
            // JSON.parse 对 null/数组/字符串/数字都成功——类型断言挡不住,得运行时验。
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
                process.stderr.write("learning: record must be a JSON object\n");
                return 1;
            }
            const rec = parsed as Record<string, unknown>;
            try {
                logLearning(file, rec as Parameters<typeof logLearning>[1]);
            } catch (e) {
                process.stderr.write(`learning: ${(e as Error).message}\n`);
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
                // stdin unavailable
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
            } catch (e) {
                process.stderr.write(`${(e as Error).message}\n`);
                return 1;
            }
            return 0;
        }
        case "search": {
            const file = learningsPath(slug);
            process.stdout.write(JSON.stringify(searchLearnings(file, {
                query: args.query,
                limit: args.limit,
                type: args.type,
                ...(args.crossProject ? {crossProjectFiles: crossProjectFiles(slug)} : {}),
            })));
            return 0;
        }
    }
}

function main(): void {
    process.exit(dispatch(process.argv.slice(2)));
}

if (import.meta.main) {
    main();
}
