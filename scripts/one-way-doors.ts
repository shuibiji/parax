/**
 * @fileoverview 判断提问是否属于不可自动回答的单向决策
 */

import {getQuestion} from "./question-registry.ts";

// 未登记提问中可能代表不可逆操作的关键词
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
    /\boverwrite\b/i,
    /\bpush\s+--force\b/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bcheckout\s+--\b/i,
    /\brestore\s+\.\b/i,
    /\bclean\s+-f\b/i,
    /\bbranch\s+-D\b/i,
    /\bkubectl\s+delete\b/i,
    /\bterraform\s+destroy\b/i,
    /\brollback\b/i,
    /\brevoke\s+[\w\s]*\b(api key|token|credential|access key|password)\b/i,
    /\breset\s+[\w\s]*\b(api key|token|password|credential)\b/i,
    /\brotate\s+[\w\s]*\b(api key|token|secret|credential|access key|password)\b/i,
    /\barchitectur(e|al)\s+(change|fork|shift|decision)\b/i,
    /\bdata\s+model\s+change\b/i,
    /\bschema\s+migration\b/i,
    /\bbreaking\s+change\b/i,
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
 * 根据登记表和关键词判断提问门类型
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
