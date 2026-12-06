/**
 * @fileoverview 捕获真实提问并按选项核对决策简报
 */
import type {CanUseTool} from "@anthropic-ai/claude-agent-sdk";
import {passThroughNonAskUserQuestion} from "./agent-sdk-runner.ts";

/**
 * 描述决策简报中的一个格式要素
 */
export interface AuqFormatElement {
    field: string;
    // 匹配真实输出的正则
    re: RegExp;
    // 匹配契约占位符的正则
    specRe?: RegExp;
}

export const AUQ_FORMAT_ELEMENTS: readonly AuqFormatElement[] = [
    {field: "D<N> title", re: /(^|\n)\s*\**D\d+\b/, specRe: /D<N>\s*[—-]/},
    {field: "Project/branch/task:", re: /Project\s*\/\s*branch\s*\/\s*task\s*:/i},
    {field: "ELI10:", re: /ELI10\s*:/i},
    {field: "Stakes if we pick wrong:", re: /Stakes\s+if\s+we\s+pick\s+wrong\s*:/i},
    {field: "Recommendation:", re: /Recommendation\s*:/i},
    {field: "Completeness: or differ in kind", re: /Completeness\s*:|differ\s+in\s+kind/i},
    {field: "Pros / cons:", re: /Pros\s*\/\s*cons/i},
    {field: "✅", re: /✅/},
    {field: "❌", re: /❌/},
    {field: "(recommended)", re: /\(recommended\)/i},
    {field: "Net:", re: /(^|\n)\s*\**Net\s*\**\s*:/i},
];

/**
 * 汇总决策简报的格式评分
 */
export interface AuqFormatScore {
    present: number;
    total: number;
    missing: string[];
}

/**
 * 描述 AskUserQuestion 工具调用记录
 */
export interface AuqToolRecord {
    questions: Array<{
        question: string;
        header?: string;
        options: Array<{label: string; description?: string}>;
    }>;
}

/**
 * 展平 AskUserQuestion 工具调用记录
 * @param record 工具调用记录
 * @returns 可评分的纯文本
 */
export function flattenAuqToolRecord(record: AuqToolRecord): string {
    return record.questions.map((question) => [
        question.question,
        question.header ?? "",
        ...question.options.map((option) =>
            `${option.label}\n${option.description ?? ""}`),
    ].join("\n")).join("\n");
}

/**
 * 收下提问工具的实际输入并让代理停在决策点
 * @param asks 按调用顺序保存的题目
 */
export function interceptAuq(asks: AuqToolRecord[]): CanUseTool {
    return async (tool, input) => {
        if (tool !== "AskUserQuestion") {
            return passThroughNonAskUserQuestion(tool, input);
        }
        asks.push(input as unknown as AuqToolRecord);
        return {behavior: "deny", message: "The question was received. Wait for my answer and stop here."};
    };
}

/**
 * 核对题面字段及每个选项自己的利弊和分值
 * @param brief 工具输入中的一题或带选项的简报正文
 * @param stopKey 当前场景明确指定的停止选项键
 * @returns 格式评分
 */
export function scoreAuqFormat(brief: string | AuqToolRecord["questions"][number], stopKey?: string): AuqFormatScore {
    const question = typeof brief === "string" ? brief : brief.question;
    const text = typeof brief === "string" ? brief : flattenAuqToolRecord({questions: [brief]});
    const missing = new Set(AUQ_FORMAT_ELEMENTS.filter(({re}) => !re.test(text)).map(({field}) => field));
    const body = question.split(/Pros\s*\/\s*cons\s*:/i)[1]?.split(/^\s*\**Net\s*\**\s*:/im)[0] ?? "";
    const parts = body.split(/^[ \t]*\**([A-Z])\)[ \t]*/m);
    const blocks = new Map<string, string>();
    for (let i = 1; i < parts.length; i += 2) {
        blocks.set(parts[i]!, parts[i + 1]!);
    }
    const options = typeof brief === "string"
        ? [...blocks].map(([key, body]) => ({key, body, description: ""}))
        : brief.options.map(({label, description = ""}, index) => {
            const key = label.match(/^([A-Z])\)/)?.[1] ?? String.fromCharCode(65 + index);
            return {key, body: blocks.get(key) ?? "", description};
        });
    const scores = question.match(/Completeness\s*:[ \t]*([^\n]*)/i)?.[1] ?? "";
    const noScore = text.split("\n").some((line) =>
        line.trim() === "Note: options differ in kind, not coverage — no completeness score.");
    const scoreField = "Completeness: or differ in kind";
    if (options.length < 2) {
        missing.add("Pros / cons:");
    }
    for (const {key, body, description} of options) {
        const detail = /✅|❌/.test(body) ? body : description;
        const hardStop = key === stopKey && detail.split("\n").some((line) =>
            line.trim() === "✅ No cons — this is a hard-stop choice");
        if (!hardStop && (detail.match(/^[ \t]*(?:[-*] )?✅[ \t]*[^\s✅❌]/gm) ?? []).length < 2) {
            missing.add("✅");
        }
        if (!hardStop && !/^[ \t]*(?:[-*] )?❌[ \t]*[^\s✅❌]/m.test(detail)) {
            missing.add("❌");
        }
        const keyedScore = new RegExp(`\\b${key}\\s*=\\s*(?:10|[0-9])\\s*/\\s*10\\b`, "i");
        const localScore = /\bCompleteness\s*:\s*(?:10|[0-9])\s*\/\s*10\b/i;
        const hasScore = keyedScore.test(scores) || keyedScore.test(description) || localScore.test(body) || localScore.test(description);
        if (noScore ? hasScore || localScore.test(question) : !hasScore) {
            missing.add(scoreField);
        }
    }
    return {present: AUQ_FORMAT_ELEMENTS.length - missing.size, total: AUQ_FORMAT_ELEMENTS.length, missing: [...missing]};
}

/**
 * 描述推荐行的确定性判据
 */
export interface RecommendationGrade {
    // 是否存在推荐行
    present: boolean;
    // 是否使用 because 连接理由
    literalBecause: boolean;
    // because 后的理由正文
    reason: string;
}

/**
 * 检查推荐行是否包含契约要求的理由
 * @param text 决策简报正文
 * @returns 推荐行评分
 */
export function gradeRecommendation(text: string): RecommendationGrade {
    const line = text.match(/^[*_\s]*recommendation[*_\s]*:\s*(.+)$/im);
    if (!line) {
        return {present: false, literalBecause: false, reason: ""};
    }
    const because = line[1]!.match(/\bbecause\s+(\S.*)$/i);
    return {
        present: true,
        literalBecause: !!because,
        reason: (because?.[1] ?? "").trim(),
    };
}
