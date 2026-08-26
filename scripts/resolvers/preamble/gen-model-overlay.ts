/**
 * @fileoverview 构建前言中的模型行为补丁
 */

import {existsSync, readFileSync} from "node:fs";
import {join, resolve} from "node:path";

// 模型补丁文件目录
const OVERLAY_DIR = resolve(import.meta.dir, "../../../model-overlays");

// 模型补丁的继承声明
const INHERIT_RE = /^\s*\{\{INHERIT:([a-z0-9-]+(?:\.[0-9]+)*)\}\}\s*\n/;

/**
 * 读取模型补丁及其继承内容
 * @param model 模型家族名称
 * @param seen 已读取的模型家族
 * @returns 合并后的模型补丁或空字符串
 */
function readOverlay(model: string, seen: Set<string> = new Set()): string {
    if (seen.has(model)) {
        return "";
    }
    seen.add(model);
    const filePath = join(OVERLAY_DIR, `${model}.md`);
    if (!existsSync(filePath)) {
        return "";
    }
    const raw = readFileSync(filePath, "utf-8");
    const match = raw.match(INHERIT_RE);
    if (!match) {
        return raw.trim();
    }
    const baseModel = match[1]!;
    const base = readOverlay(baseModel, seen);
    const rest = raw.replace(INHERIT_RE, "").trim();
    if (!base) {
        return rest;
    }
    return `${base}\n\n${rest}`;
}

/**
 * 生成前言阶段的模型行为补丁
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review parax-upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param model 模型家族名称
 * @returns 当前模型的行为补丁或空字符串
 */
export function genModelOverlay(model?: string): string {
    if (!model) {
        return "";
    }
    const content = readOverlay(model);
    if (!content) {
        return "";
    }
    return `## Model-Specific Behavioral Patch (${model})

The following nudges are tuned for the ${model} model family. They are
**subordinate** to skill workflow, STOP points, AskUserQuestion gates, plan-mode
safety, and review gates. If a nudge below conflicts with skill instructions,
the skill wins. Treat these as preferences, not rules.

${content}`;
}
