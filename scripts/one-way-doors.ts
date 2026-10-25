/**
 * @fileoverview 判断一道问题是否必须由用户亲自回答
 */

import {getQuestion} from "./question-registry.ts";

// 未登记问题的摘要里出现就按单向处理的说法
const DESTRUCTIVE_PATTERNS: RegExp[] = [
    /\brm\s+-rf\b/i,
    /\bdelete\b/i,
    /\bremove\s+(directory|folder|files?)\b/i,
    /\bwipe\b/i,
    /\bpurge\b/i,
    /\btruncate\b/i,
    /\bdrop\s+(table|database|schema|index|column)\b/i,
    /\bdelete\s+from\b/i,
    /\bforce[- ]push\b/i,
    /\bpush\s+--force\b/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bcheckout\s+--(\s|$)/i,
    /\brestore\s+\.(\s|$)/i,
    /\bclean\s+-f\b/i,
    /\bbranch\s+-D\b/i,
    /\bkubectl\s+delete\b/i,
    /\bterraform\s+destroy\b/i,
    /\brollback\b/i,
    /\brevoke\s+[\w\s]*\b(api key|token|secret|credential|access key|password)s?\b/i,
    /\breset\s+[\w\s]*\b(api key|token|secret|credential|access key|password)s?\b/i,
    /\brotate\s+[\w\s]*\b(api key|token|secret|credential|access key|password)s?\b/i,
    /\barchitectur(e|al)\s+(change|fork|shift|decision)\b/i,
    /\bdata\s+model\s+change\b/i,
    /\bschema\s+migration\b/i,
    /\bbreaking\s+change\b/i,
    /删除/,
    /清空/,
    /\bdrop\s*(表|库|索引|列)/i,
    /强推|强制推送/,
    /回滚/,
    /(撤销|重置|轮换)[^。；，\n]*(api ?key|令牌|token|secret|密钥|凭据|access ?key|密码)/i,
    /架构(变更|分叉|调整|决定)/,
    /数据模型变更/,
    /schema\s*迁移/i,
    /破坏性变更/,
];

/**
 * 提问门类型分类输入
 */
export interface ClassifyInput {
    question_id?: string;
    summary?: string;
}

/**
 * 提问门类型分类结果
 */
export interface ClassifyResult {
    oneWay: boolean;
    reason: "registry" | "keyword" | "default-two-way";
    matched?: string;
}

/**
 * 先看登记表，再看摘要里的说法，都没有就按双向处理
 * @param input 提问编号和摘要
 * @returns 门类型分类结果
 */
export function classifyQuestion(input: ClassifyInput): ClassifyResult {
    if (input.question_id) {
        const registered = getQuestion(input.question_id);
        if (registered) {
            return {oneWay: registered.door_type === "one-way", reason: "registry"};
        }
    }
    if (input.summary) {
        for (const pattern of DESTRUCTIVE_PATTERNS) {
            if (pattern.test(input.summary)) {
                return {oneWay: true, reason: "keyword", matched: pattern.toString()};
            }
        }
    }
    return {oneWay: false, reason: "default-two-way"};
}

/**
 * 判断提问是否为单向决策
 * @param input 提问编号和摘要
 * @returns 是否为单向决策
 */
export function isOneWayDoor(input: ClassifyInput): boolean {
    return classifyQuestion(input).oneWay;
}
