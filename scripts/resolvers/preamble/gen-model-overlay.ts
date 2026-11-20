/**
 * @fileoverview 按模型类别读取补充规则文件，生成前言里的模型补充规则一节
 */

import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";

// 补充规则文件目录
const OVERLAY_DIR = resolve(import.meta.dir, "../../../model-overlays");

// 补充规则文件开头的继承声明
const INHERIT_RE = /^\s*\{\{INHERIT:([a-z0-9-]+(?:\.[a-z0-9-]+)*)\}\}\s*\n/;

/**
 * 读取一个模型类别的补充规则，被继承的内容排在前面，每个类别只读一次
 * @param model 模型类别
 * @param seen 已经读过的模型类别
 * @returns 合并后的补充规则；当前文件缺失或读取失败时为空字符串
 */
function readOverlay(model: string, seen: Set<string> = new Set()): string {
    if (seen.has(model)) {
        return "";
    }
    seen.add(model);
    const filePath = join(OVERLAY_DIR, `${model}.md`);
    let raw: string;
    try {
        raw = readFileSync(filePath, "utf-8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            console.error(`cannot read model overlay ${filePath}: ${(error as Error).message}`);
        }
        return "";
    }
    const match = raw.match(INHERIT_RE);
    if (!match) {
        return raw.trim();
    }
    const base = readOverlay(match[1]!, seen);
    const rest = raw.replace(INHERIT_RE, "").trim();
    return base ? `${base}\n\n${rest}` : rest;
}

/**
 * 生成模型补充规则一节，开头写明这些规则的优先级
 * @param model 模型类别
 * @returns 模型补充规则一节，没有内容时为空字符串
 */
export function genModelOverlay(model?: string): string {
    if (!model) {
        return "";
    }
    const content = readOverlay(model);
    if (!content) {
        return "";
    }
    const precedence = model === "gpt-5.6-sol"
        ? `The following instructions disambiguate scope for the ${model} model.
They govern ambiguous completeness words such as \`complete\`, \`full\`, \`every\`,
\`exhaustive\`, and \`100%\`, and when to stop iterating on work the user did not ask
for. Concrete skill workflow steps, STOP points, AskUserQuestion gates, plan-mode
safety, required tests, skill-mandated re-verification and re-review loops, and
review gates still win. Never use this patch to skip a concrete requirement.`
        : `The following nudges are tuned for the ${model} model family. They are
**subordinate** to skill workflow, STOP points, AskUserQuestion gates, plan-mode
safety, and review gates. If a nudge below conflicts with skill instructions,
the skill wins. Treat these as preferences, not rules.`;
    return `## Model-Specific Behavioral Patch (${model})

${precedence}

${content}`;
}
