/**
 * @fileoverview 捕获并评分 AskUserQuestion 决策简报
 */
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsModel} from "./e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./session-runner.ts";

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
 * 评分决策简报格式
 * @param text 决策简报正文
 * @returns 格式评分
 */
export function scoreAuqFormat(text: string): AuqFormatScore {
    const missing = AUQ_FORMAT_ELEMENTS
        .filter((element) => !element.re.test(text))
        .map((element) => element.field);
    return {
        present: AUQ_FORMAT_ELEMENTS.length - missing.length,
        total: AUQ_FORMAT_ELEMENTS.length,
        missing,
    };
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

/**
 * 驱动 Skill 生成第一个决策简报并保存原文
 * @param opts Skill 路径、场景和运行限制
 * @returns 捕获正文和运行结果
 */
export async function captureFirstAuq(opts: {
    // 样例根目录和 PARAX_ROOT
    root: string;
    // 被测 Skill 的绝对路径
    skillPath: string;
    scenario: string;
    testName: string;
    model?: string;
    allowedTools?: string[];
    availableTools?: string[];
    disallowedTools?: string[];
    maxTurns?: number;
    timeout?: number;
}): Promise<{text: string; result: SkillRunResult}> {
    const outFile = join(opts.root, "ask-capture.md");
    const prompt = [
        "You are running a format-capture test.",
        `The ONLY skill file you may read is this absolute path: ${opts.skillPath}`,
        "Do NOT search for, Glob, find, or read any other SKILL.md anywhere.",
        "",
        `Read ${opts.skillPath} and follow its workflow for this scenario:`,
        "",
        opts.scenario,
        "",
        "Skip the preamble. Use the specified stage and evidence in the interactive decision below.",
        "When you reach the FIRST point where the skill would call AskUserQuestion,",
        `write the verbatim full decision-brief text of that question to ${outFile}`,
        "— the D-number title, the grounding line, ELI10, the stakes line, the",
        "recommendation, the completeness line, every option with its ✅/❌ bullets,",
        "and the Net line.",
        "Do NOT call any tool to ask the user. Do NOT paraphrase. After writing the file, STOP.",
    ].join("\n");

    const result = await runSkill({
        prompt,
        workingDirectory: opts.root,
        runtimeRoot: opts.root,
        availableTools: opts.availableTools ?? opts.allowedTools ?? ["Read", "Write"],
        allowedTools: opts.allowedTools ?? ["Read", "Write"],
        disallowedTools: opts.disallowedTools ?? ["Bash", "Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
        maxTurns: opts.maxTurns ?? 14,
        timeout: opts.timeout ?? 300_000,
        model: opts.model ?? evalsModel(),
        testName: opts.testName,
        logDir: `${opts.root}-logs`,
        env: {
            HOME: opts.root,
            PARAX_STATE_ROOT: join(opts.root, ".parax"),
            PARAX_SESSION_KIND: "interactive",
        },
    });

    return {text: existsSync(outFile) ? readFileSync(outFile, "utf8") : "", result};
}
