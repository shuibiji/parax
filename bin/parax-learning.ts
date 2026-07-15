/**
 * @fileoverview 经验库:追加与检索 + 去重 + 置信衰减 + token-OR 匹配。
 * log=追加一条经验;search=检索,纯旗标参数(--query "内容词" --type T --limit N),
 * 不带 --query 时按有效置信度取前 N。
 * 用法: bun parax-learning.ts <log|search> <slug> [flags...]
 */
import {readFileSync} from "node:fs";
import {readJsonl, appendJsonl, hasInjection} from "../lib/jsonl-store.ts";
import {projectDir} from "./parax-slug.ts";

const LEARNING_TYPES = ["pattern", "pitfall", "preference", "architecture", "tool", "operational", "investigation"] as const;
type LearningType = (typeof LEARNING_TYPES)[number];

const LEARNING_SOURCES = ["observed", "user-stated", "inferred", "cross-model"] as const;
type LearningSource = (typeof LEARNING_SOURCES)[number];

/**
 * 经验记录。
 * 注: 缺少 `trusted` 字段。应在 log 时写入 trusted =
 * source === 'user-stated',跨项目检索以此为门禁(allowlist,不是 denylist),
 * 防止某项目 AI 生成的经验注入另一项目的评审。
 * parax 目前没有跨项目检索,暂不需要写入 trusted。加上跨项目检索时,
 * logLearning 必须补 trusted 推导,searchLearnings 必须补跨项目筛选。
 */
interface Learning {
    skill?: string;
    type: LearningType;
    key: string;
    insight: string;
    confidence: number;
    source?: LearningSource;
    files?: string[];
    ts: string;
}

function learningsPath(slug: string): string {
    return `${projectDir(slug)}/learnings.jsonl`;
}

function validateLearning(rec: Omit<Learning, "ts">): void {
    if (!LEARNING_TYPES.includes(rec.type)) {
        throw new RangeError(`learning: illegal type "${rec.type}"`);
    }
    if (!/^[a-z0-9_-]+$/.test(rec.key)) {
        throw new RangeError("learning: key must be kebab-case");
    }
    if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10) {
        throw new RangeError("learning: confidence must be int 1-10");
    }
    if (!rec.insight || rec.insight.trim().length === 0) {
        throw new RangeError("learning: insight required");
    }
    if (rec.source && !LEARNING_SOURCES.includes(rec.source)) {
        throw new RangeError("learning: illegal source");
    }
    if (hasInjection(rec.insight)) {
        throw new RangeError("learning: insight contains instruction-like content, rejected");
    }
}

function logLearning(file: string, rec: Omit<Learning, "ts">): void {
    validateLearning(rec);
    const ts = new Date().toISOString().slice(0, 10);
    appendJsonl(file, {...rec, ts});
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

function loadLearnings(file: string): Learning[] {
    const byKey = new Map<string, Learning>();
    for (const raw of readJsonl(file)) {
        if (!isWellFormedLearning(raw)) {
            console.warn(`[learnings] ${file}: skipped malformed record`);
            continue;
        }
        const k = `${raw.type}::${raw.key}`;
        const prev = byKey.get(k);
        if (!prev || raw.ts >= prev.ts) {
            byKey.set(k, raw);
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
    opts: { query?: string; type?: LearningType; limit?: number; now?: Date } = {},
): Array<Learning & { _effectiveConfidence: number }> {
    const now = opts.now ?? new Date();
    let list = loadLearnings(file);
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

function dispatch(cmd: string): number {
    const slug = process.argv[3] ?? "";
    if (!slug) {
        process.stderr.write("learning: slug required\n");
        return 1;
    }
    switch (cmd) {
        case "log": {
            const file = learningsPath(slug);
            // argv[4] first (direct arg), fall back to stdin
            let text = process.argv[4] ?? "";
            if (!text) {
                try {
                    text = readFileSync("/dev/stdin", "utf8").trim();
                } catch {
                    // stdin unavailable
                }
            }
            if (!text) {
                process.stderr.write("learning log: empty input, skipping\n");
                return 1;
            }
            let rec: Record<string, unknown>;
            try {
                rec = JSON.parse(text) as Record<string, unknown>;
            } catch {
                process.stderr.write("learning: invalid JSON\n");
                return 1;
            }
            try {
                logLearning(file, rec as Parameters<typeof logLearning>[1]);
            } catch (e) {
                process.stderr.write(`learning: ${(e as Error).message}\n`);
                return 1;
            }
            return 0;
        }
        case "search": {
            const file = learningsPath(slug);
            // 纯旗标参数,无位置参数:--query "内容词" / --type T / --limit N,
            // 认不出的 token 静默跳过。
            let limit = 10;
            let type: LearningType | undefined;
            let query = "";
            for (let i = 4; i < process.argv.length; i++) {
                if (process.argv[i] === "--limit" && i + 1 < process.argv.length) {
                    const p = parseInt(process.argv[i + 1]!, 10);
                    limit = Number.isNaN(p) ? 10 : p;
                    i++;
                } else if (process.argv[i] === "--type" && i + 1 < process.argv.length) {
                    const t = process.argv[i + 1]!;
                    if (!(LEARNING_TYPES as readonly string[]).includes(t)) {
                        process.stderr.write(`learning: illegal --type "${t}" (allowed: ${LEARNING_TYPES.join("|")})\n`);
                        return 1;
                    }
                    type = t as LearningType;
                    i++;
                } else if (process.argv[i] === "--query" && i + 1 < process.argv.length) {
                    query = process.argv[i + 1]!;
                    i++;
                }
            }
            process.stdout.write(JSON.stringify(searchLearnings(file, {query, limit, type})));
            return 0;
        }
        default: {
            process.stderr.write("learning: unknown subcommand (log | search)\n");
            return 1;
        }
    }
}

function main(): void {
    process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
    main();
}
