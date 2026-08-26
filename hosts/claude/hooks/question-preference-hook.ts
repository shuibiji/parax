#!/usr/bin/env bun
/**
 * @fileoverview 按项目提问偏好拦截可安全自动决定的问题
 */

import {spawnSync} from "node:child_process";
import {appendFileSync, existsSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, join, resolve as resolvePath} from "node:path";

import {getConfigValue} from "../../../bin/parax-config.ts";
import {slugify} from "../../../bin/parax-slug.ts";
import {resolveOptionKey} from "../../../lib/option-key.ts";
import {loadQuestionLookup, type QuestionLookup} from "../../../lib/registry-load.ts";

/**
 * AskUserQuestion 钩子输入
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
    cwd?: string;
}

// 推荐选项标签
const RECOMMENDED_LABEL_RE = /\(recommended\)\s*$/i;
// Skill 写入问题文本的登记编号标记
const MARKER_RE = /<parax-qid:([a-z0-9-]{1,64})>/i;

/**
 * 返回 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return process.env.PARAX_STATE_ROOT || join(homedir(), ".parax");
}

/**
 * 记录不阻塞会话的钩子错误
 * @param message 错误说明
 */
function logHookError(message: string): void {
    try {
        const root = stateRoot();
        mkdirSync(root, {recursive: true});
        appendFileSync(
            join(root, "hook-errors.log"),
            `${new Date().toISOString()} question-preference-hook: ${message}\n`,
        );
    } catch {
        // 错误日志失败时仍保持钩子放行
    }
}

/**
 * 读取完整标准输入
 * @returns 标准输入文本
 */
function readStdin(): Promise<string> {
    return new Promise((finish) => {
        let buffer = "";
        process.stdin.setEncoding("utf-8");
        process.stdin.on("data", (chunk) => {
            buffer += chunk;
        });
        process.stdin.on("end", () => finish(buffer));
        process.stdin.on("error", () => finish(buffer));
        setTimeout(() => finish(buffer), 2000);
    });
}

/**
 * 放行当前工具调用
 * @param additionalContext 可选补充上下文
 */
function defer(additionalContext?: string): void {
    const output: Record<string, unknown> = {
        hookEventName: "PreToolUse",
        permissionDecision: "defer",
    };
    if (additionalContext) {
        output.additionalContext = additionalContext;
    }
    process.stdout.write(JSON.stringify({hookSpecificOutput: output}));
    process.exit(0);
}

/**
 * 拦截工具调用并返回自动决定原因
 * @param reason 自动决定原因
 */
function deny(reason: string): void {
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
        },
    }));
    process.exit(0);
}

/**
 * 安全读取 JSON 对象
 * @param filePath JSON 文件路径
 * @returns JSON 对象或空值
 */
function readJsonSafe(filePath: string): Record<string, unknown> | null {
    try {
        return JSON.parse(readFileSync(filePath, "utf-8"));
    } catch {
        return null;
    }
}

/**
 * 解析工具调用所属的项目标识
 * @param cwd 工具调用工作目录
 * @returns 项目标识
 */
function resolveSlug(cwd: string | undefined): string {
    try {
        const result = spawnSync("git", ["remote", "get-url", "origin"], {
            cwd: cwd && existsSync(cwd) ? cwd : undefined,
            encoding: "utf-8",
            timeout: 1500,
        });
        const remote = result.status === 0 ? (result.stdout || "").trim() : "";
        return slugify(remote || cwd || "");
    } catch {
        return cwd ? basename(cwd) : "unknown";
    }
}

/**
 * 读取项目问题偏好
 * @param slug 项目标识
 * @param questionId 问题编号
 * @returns 偏好值和来源
 */
function lookupPreference(
    slug: string,
    questionId: string,
): {preference: string | undefined; source: "project" | "none"} {
    const root = stateRoot();
    const projectFile = join(root, "projects", slug, "question-preferences.json");
    const project = readJsonSafe(projectFile);
    if (project && typeof project[questionId] === "string") {
        return {preference: project[questionId] as string, source: "project"};
    }
    return {preference: undefined, source: "none"};
}

/**
 * 提取工具选项的显示文字
 * @param options 工具选项
 * @returns 选项显示文字
 */
function optionLabels(options: Array<string | {label?: string; description?: string}>): string[] {
    return options.map((option) => (
        typeof option === "string" ? option : option.label || option.description || ""
    ));
}

/**
 * 从标签或问题正文解析唯一推荐项
 * @param questionText 问题正文
 * @param options 选项显示文字
 * @returns 推荐项和歧义状态
 */
function extractRecommended(
    questionText: string,
    options: string[],
): {recommended: string | undefined; ambiguous: boolean} {
    const labelMatches = options.filter((option) => RECOMMENDED_LABEL_RE.test(option));
    if (labelMatches.length === 1) {
        return {
            recommended: labelMatches[0]!.replace(RECOMMENDED_LABEL_RE, "").trim(),
            ambiguous: false,
        };
    }
    if (labelMatches.length > 1) {
        return {recommended: undefined, ambiguous: true};
    }
    const match = questionText.match(/Recommendation:\s*([^\n]+)/i);
    if (!match) {
        return {recommended: undefined, ambiguous: false};
    }
    const recommendation = match[1]!.trim();
    const prefixMatches = options.filter((option) => (
        option.toLowerCase().startsWith(recommendation.toLowerCase().slice(0, 12))
    ));
    if (prefixMatches.length === 1) {
        return {recommended: prefixMatches[0]!, ambiguous: false};
    }
    if (prefixMatches.length > 1) {
        return {recommended: undefined, ambiguous: true};
    }
    return {recommended: undefined, ambiguous: false};
}

/**
 * 记录钩子完成的自动决定
 *
 * deny 会阻止 PostToolUse 运行因此需要在当前钩子复用 CLI 写入记录
 * @param questionId 问题编号
 * @param questionSummary 问题摘要
 * @param recommended 推荐选项
 * @param options 选项显示文字
 * @param registryKeys 登记选项键
 * @param sessionId 会话编号
 * @param toolUseId 工具调用编号
 * @param cwd 工具调用工作目录
 */
function logAutoDecided(
    questionId: string,
    questionSummary: string,
    recommended: string,
    options: string[],
    registryKeys: string[] | undefined,
    sessionId: string | undefined,
    toolUseId: string | undefined,
    cwd: string | undefined,
): void {
    try {
        const here = dirname(new URL(import.meta.url).pathname);
        const repoRoot = resolvePath(here, "..", "..", "..");
        const bin = join(repoRoot, "bin", "parax-question-log.ts");
        // 登记选项键保证下游读取和界面文字变化相互独立
        const key = (resolveOptionKey(registryKeys, recommended, options) ?? recommended).slice(0, 64);
        const payload: Record<string, unknown> = {
            skill: "unknown",
            question_id: questionId,
            question_summary: questionSummary.slice(0, 200),
            options_count: options.length,
            user_choice: key,
            recommended: key,
            source: "auto-decided",
            session_id: sessionId?.slice(0, 64),
            tool_use_id: toolUseId?.slice(0, 128),
        };
        spawnSync("bun", [bin, JSON.stringify(payload)], {
            encoding: "utf-8",
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 3000,
            // 使用工具工作目录让 CLI 写入同一个项目桶
            cwd: cwd && existsSync(cwd) ? cwd : undefined,
        });
    } catch (error) {
        logHookError(`logAutoDecided failed: ${(error as Error).message}`);
    }
}

/**
 * 处理提问偏好钩子输入
 */
async function main(): Promise<void> {
    const raw = await readStdin();
    if (!raw.trim()) {
        defer();
        return;
    }

    let stdin: HookStdin;
    try {
        stdin = JSON.parse(raw);
    } catch (error) {
        logHookError(`stdin parse failed: ${(error as Error).message}`);
        defer();
        return;
    }

    // 总开关关闭时只观察问题
    if (getConfigValue("question_tuning") !== "true") {
        defer();
        return;
    }

    const toolName = stdin.tool_name || "";
    if (toolName !== "AskUserQuestion" && !toolName.match(/^mcp__.+__AskUserQuestion$/)) {
        defer();
        return;
    }

    const questions = stdin.tool_input?.questions || [];
    if (questions.length === 0) {
        defer();
        return;
    }

    // 登记表不可用时所有问题都会按未登记处理并放行
    const lookup: QuestionLookup = await loadQuestionLookup(logHookError);
    const slug = resolveSlug(stdin.cwd);

    // 一次调用中的所有问题都通过安全检查后才能自动决定
    const autoDecisions: Array<{
        id: string;
        recommended: string;
        pref: string;
        keys: string[] | undefined;
    }> = [];
    let fullyAutoDecidable = true;
    for (const question of questions) {
        const questionText = question.question || "";
        const marker = questionText.match(MARKER_RE);
        if (!marker) {
            fullyAutoDecidable = false;
            break;
        }
        // 问题编号统一为登记表和偏好文件使用的小写形式
        const questionId = marker[1]!.toLowerCase();

        const preference = lookupPreference(slug, questionId);
        if (!preference.preference || preference.preference === "always-ask") {
            fullyAutoDecidable = false;
            break;
        }

        // 只有登记过的双向问题可以自动决定
        const entry = lookup(questionId);
        if (!entry) {
            fullyAutoDecidable = false;
            break;
        }
        if ((entry.door_type || "two-way") === "one-way") {
            fullyAutoDecidable = false;
            break;
        }

        if (/-split-/.test(questionId)) {
            fullyAutoDecidable = false;
            break;
        }

        const options = optionLabels(question.options || []);
        // 移除登记标记后再解析正文中的推荐项
        const {recommended, ambiguous} = extractRecommended(
            questionText.replace(MARKER_RE, "").trim(),
            options,
        );
        if (!recommended || ambiguous) {
            fullyAutoDecidable = false;
            break;
        }
        autoDecisions.push({
            id: questionId,
            recommended,
            pref: preference.preference,
            keys: entry.options,
        });
    }

    if (!fullyAutoDecidable || autoDecisions.length === 0) {
        defer();
        return;
    }

    for (let index = 0; index < autoDecisions.length; index++) {
        const decision = autoDecisions[index]!;
        const question = questions[index]!;
        const summary = (question.question || "").replace(MARKER_RE, "").trim() || decision.id;
        const options = optionLabels(question.options || []);
        // 每题后缀避免同一次工具调用中的记录被去重
        const perQuestionToolUseId = stdin.tool_use_id
            ? `${stdin.tool_use_id.slice(0, 120)}-q${index + 1}`
            : undefined;
        logAutoDecided(
            decision.id,
            summary,
            decision.recommended,
            options,
            decision.keys,
            stdin.session_id,
            perQuestionToolUseId,
            stdin.cwd,
        );
    }

    const reasonLines = autoDecisions.map(
        (decision) => `[plan-tune auto-decide] ${decision.id} → ${decision.recommended} (your ${decision.pref} preference). Proceed with that option without re-prompting. Change with /plan-tune.`,
    );
    deny(reasonLines.join("\n"));
}

if (import.meta.main) {
    main().catch((error) => {
        logHookError(`main crash: ${(error as Error).message}`);
        defer();
    });
}
