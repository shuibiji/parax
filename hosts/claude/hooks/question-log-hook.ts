#!/usr/bin/env bun
/**
 * @fileoverview 将 AskUserQuestion 结果记录到项目提问日志
 */

import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {appendFileSync, mkdirSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {getConfigValue} from "../../../bin/parax-config.ts";
import {optionLabels, resolveOptionKey} from "../../../lib/option-key.ts";
import {loadQuestionLookup} from "../../../lib/registry-load.ts";

/**
 * AskUserQuestion 后置钩子的输入字段
 */
interface HookStdin {
    session_id?: string;
    hook_event_name?: string;
    tool_name?: string;
    tool_use_id?: string;
    tool_input?: {
        questions?: Array<{
            question?: string;
            options?: Array<string | {label?: string; description?: string}>;
            multiSelect?: boolean;
        }>;
    };
    tool_response?: unknown;
    cwd?: string;
}

// 选项结尾的推荐标记
const RECOMMENDED_LABEL_RE = /\(recommended\)\s*$/i;

// 问题正文中的稳定编号标记
const MARKER_RE = /<parax-qid:([a-z0-9-]{1,64})>/i;

/**
 * 将钩子错误追加到本地日志
 * @param message 错误信息
 */
function logHookError(message: string): void {
    try {
        const stateRoot = process.env.PARAX_STATE_ROOT || join(homedir(), ".parax");
        mkdirSync(stateRoot, {recursive: true});
        appendFileSync(
            join(stateRoot, "hook-errors.log"),
            `${new Date().toISOString()} question-log-hook: ${message}\n`,
        );
    } catch {
        // 钩子日志失败不能阻断宿主会话
    }
}

/**
 * 读取带超时保护的标准输入
 * @returns 标准输入文本
 */
function readStdin(): Promise<string> {
    return new Promise((resolveInput) => {
        let buffer = "";
        process.stdin.setEncoding("utf-8");
        process.stdin.on("data", (chunk) => {
            buffer += chunk;
        });
        process.stdin.on("end", () => resolveInput(buffer));
        process.stdin.on("error", () => resolveInput(buffer));
        setTimeout(() => resolveInput(buffer), 2000);
    });
}

/**
 * 为没有稳定编号的问题生成临时编号
 * @param skill Skill 名称
 * @param question 问题正文
 * @param options 选项文字
 * @returns 临时问题编号
 */
function hashQuestionId(skill: string, question: string, options: string[]): string {
    return `hook-${createHash("sha1").update(`${skill}::${question}::${[...options].sort().join("|")}`).digest("hex").slice(0, 10)}`;
}

/**
 * 提取稳定问题编号并移除正文标记
 *
 * 稳定编号统一转为小写以符合登记表和日志命令的键格式
 * @param skill Skill 名称
 * @param questionText 问题正文
 * @param options 选项文字
 * @returns 问题编号和清理后的正文
 */
function extractQuestionId(
    skill: string,
    questionText: string,
    options: string[],
): {id: string; stripped_question: string} {
    const match = questionText.match(MARKER_RE);
    if (match) {
        return {
            id: match[1]!.toLowerCase(),
            stripped_question: questionText.replace(MARKER_RE, "").trim(),
        };
    }
    return {
        id: hashQuestionId(skill, questionText, options),
        stripped_question: questionText,
    };
}

/**
 * 从唯一推荐标记或 Recommendation 行提取推荐项
 *
 * 多个匹配或归一化后同名时返回空值避免猜测推荐项
 * @param questionText 问题正文
 * @param options 选项文字
 * @returns 推荐项文字或空值
 */
function extractRecommended(questionText: string, options: string[]): string | undefined {
    const labelMatches = options.filter((option) => RECOMMENDED_LABEL_RE.test(option));
    if (labelMatches.length === 1) {
        const bare = labelMatches[0]!.replace(RECOMMENDED_LABEL_RE, "").trim();
        const collides = options.some((option) => option !== labelMatches[0] && option.trim() === bare);
        return collides ? undefined : bare;
    }
    if (labelMatches.length > 1) {
        return undefined;
    }
    const match = questionText.match(/Recommendation:\s*([^\n]+)/i);
    if (!match) {
        return undefined;
    }
    const recommendation = match[1]!.trim().toLowerCase().slice(0, 12);
    const prefixMatches = options.filter((option) => option.toLowerCase().startsWith(recommendation));
    return prefixMatches.length === 1 ? prefixMatches[0] : undefined;
}

/**
 * 从宿主响应中按问题顺序提取用户选择
 *
 * 同时兼容数组响应对象响应和问题内嵌响应三种宿主形状
 * @param response 宿主工具响应
 * @param questions 原始问题
 * @returns 用户选择和可选自由文本
 */
function extractUserChoices(
    response: unknown,
    questions: Array<{question?: string; options?: Array<string | {label?: string; description?: string}>}>,
): Array<{choice: string; free_text?: string}> {
    const output: Array<{choice: string; free_text?: string}> = [];
    if (!response) {
        for (let index = 0; index < questions.length; index++) {
            output.push({choice: "__unknown__"});
        }
        return output;
    }
    const record = response as Record<string, unknown>;
    if (Array.isArray(record.answers)) {
        for (const answer of record.answers as Array<Record<string, unknown>>) {
            output.push({
                choice: (
                    answer.option_label
                    || answer.label
                    || answer.choice
                    || answer.answer
                    || "__unknown__"
                ) as string,
                free_text: (answer.free_text || answer.other_text) as string | undefined,
            });
        }
        while (output.length < questions.length) {
            output.push({choice: "__unknown__"});
        }
        return output;
    }
    // 对象响应先匹配问题文字，仅单题单答时允许直接配对
    if (record.answers && typeof record.answers === "object" && !Array.isArray(record.answers)) {
        const answers = record.answers as Record<string, unknown>;
        const annotations = (
            record.annotations
            && typeof record.annotations === "object"
            && !Array.isArray(record.annotations)
                ? record.annotations
                : {}
        ) as Record<string, unknown>;
        const keys = Object.keys(answers);
        for (const question of questions) {
            const questionText = question.question || "";
            const normalized = questionText.replace(/\s+/g, " ").trim().toLowerCase();
            let key = Object.hasOwn(answers, questionText)
                ? questionText
                : keys.find((candidate) => candidate.replace(/\s+/g, " ").trim().toLowerCase() === normalized);
            if (key === undefined && keys.length === 1 && questions.length === 1) {
                key = keys[0];
            }
            const answer = key !== undefined ? answers[key] : undefined;
            const note = key !== undefined ? (annotations[key] as {notes?: unknown} | undefined)?.notes : undefined;
            const choice = Array.isArray(answer)
                ? answer.map(String).join(", ")
                : typeof answer === "string" && answer.length > 0 ? answer : "__unknown__";
            const options = optionLabels(question.options ?? []);
            const labels = options.map((label) => label.trim()
                .replace(/^[A-Za-z]\s*[).:、]\s*/, "")
                .replace(RECOMMENDED_LABEL_RE, "").trim());
            const freeAnswer = !Array.isArray(answer) && choice !== "__unknown__"
                && options.length > 0 && resolveOptionKey(labels, choice, options) === undefined;
            const freeText = typeof note === "string" && note.length > 0 ? note : freeAnswer ? choice : undefined;
            output.push(freeText !== undefined ? {choice, free_text: freeText} : {choice});
        }
        return output;
    }
    if (Array.isArray(record.questions)) {
        for (const question of record.questions as Array<Record<string, unknown>>) {
            output.push({
                choice: (
                    question.user_answer
                    || question.answer
                    || question.choice
                    || "__unknown__"
                ) as string,
            });
        }
        while (output.length < questions.length) {
            output.push({choice: "__unknown__"});
        }
        return output;
    }
    // 认不出的响应形状记成未知选择，形状本身只进钩子错误日志
    logHookError(`unknown tool_response shape: ${JSON.stringify(response).slice(0, 80)}`);
    for (let index = 0; index < questions.length; index++) {
        output.push({choice: "__unknown__"});
    }
    return output;
}

/**
 * 调用提问日志命令写入一条记录
 * @param payload 日志记录
 * @param cwd 当前工作目录
 */
function spawnLog(payload: Record<string, unknown>, cwd?: string): void {
    const here = dirname(new URL(import.meta.url).pathname);
    const repoRoot = resolve(here, "..", "..", "..");
    const bin = join(repoRoot, "bin", "parax-question-log.ts");
    const result = spawnSync("bun", [bin, JSON.stringify(payload)], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 3000,
        cwd: cwd || process.cwd(),
    });
    if (result.status !== 0) {
        logHookError(`parax-question-log exited ${result.status}: ${result.stderr || result.error?.message || result.stdout}`);
    }
}

/**
 * 解析 AskUserQuestion 结果并逐题写入日志
 */
async function main(): Promise<void> {
    const raw = await readStdin();
    if (!raw.trim()) {
        process.exit(0);
    }
    let stdin: HookStdin;
    try {
        stdin = JSON.parse(raw);
    } catch (error) {
        logHookError(`stdin parse: ${(error as Error).message}`);
        process.exit(0);
    }

    // question_tuning 关闭时不记录提问日志
    if (getConfigValue("question_tuning") !== "true") {
        process.exit(0);
    }

    const toolName = stdin.tool_name || "";
    if (toolName !== "AskUserQuestion" && !toolName.match(/^mcp__.+__AskUserQuestion$/)) {
        process.exit(0);
    }

    const questions = stdin.tool_input?.questions || [];
    if (questions.length === 0) {
        process.exit(0);
    }

    const choices = extractUserChoices(stdin.tool_response, questions);
    // 登记表不可用时仍保留界面原文但不解析稳定选项键
    const lookup = await loadQuestionLookup(logHookError);

    for (let index = 0; index < questions.length; index++) {
        const question = questions[index]!;
        const questionText = question.question || "";
        if (!questionText) {
            continue;
        }
        const options = optionLabels(question.options || []);
        const {id, stripped_question: strippedQuestion} = extractQuestionId("unknown", questionText, options);
        const recommended = extractRecommended(strippedQuestion, options);
        // 只有编号标记的问题使用编号作为非空摘要
        const summary = (strippedQuestion || id).slice(0, 200);
        const choice = choices[index] || {choice: "__unknown__"};
        // 多题调用为每题保留唯一且不超过上限的工具调用编号
        const perQuestionToolUseId = stdin.tool_use_id
            ? `${stdin.tool_use_id.slice(0, 120)}-q${index + 1}`
            : undefined;

        // 选择与推荐项使用同一套登记键解析规则
        const registryKeys = lookup(id)?.options;
        const rawChoice = String(choice.choice);
        const choiceKey = resolveOptionKey(registryKeys, rawChoice, options) ?? rawChoice;
        const recommendedKey = recommended
            ? (resolveOptionKey(registryKeys, recommended, options) ?? recommended)
            : undefined;

        const payload: Record<string, unknown> = {
            skill: "unknown",
            question_id: id,
            question_summary: summary,
            options_count: options.length,
            user_choice: choiceKey.slice(0, 64),
            source: choice.free_text ? "auq-other" : "hook",
            session_id: stdin.session_id?.slice(0, 64),
            tool_use_id: perQuestionToolUseId,
        };
        if (recommendedKey) {
            payload.recommended = recommendedKey.slice(0, 64);
        }
        if (choice.free_text) {
            payload.free_text = String(choice.free_text);
        }
        spawnLog(payload, stdin.cwd);
    }
    process.exit(0);
}

if (import.meta.main) {
    main().catch((error) => {
        logHookError(`main crash: ${(error as Error).message}`);
        process.exit(0);
    });
}
