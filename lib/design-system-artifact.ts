/**
 * @fileoverview 校验解析并写入项目设计系统产物
 */

import {createHash} from "node:crypto";
import {existsSync, readFileSync} from "node:fs";
import {basename} from "node:path";

import {readDesignApproval} from "./design-artifact.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {extractProposedDesign} from "./plan-artifact.ts";

// 设计系统产物要求的二级标题顺序
export const DESIGN_SYSTEM_HEADINGS = [
    "Product Context",
    "Aesthetic Direction",
    "Typography",
    "Color",
    "Spacing",
    "Layout",
    "Motion",
    "Decisions Log",
] as const;

/**
 * 已解析的设计系统产物
 */
export interface ParsedDesignSystem {
    project: string;
    content: string;
    sections: Map<string, string>;
}

// 设计系统产物检查结果
export type DesignSystemInspection =
    | {status: "missing"}
    | {status: "canonical"; design: ParsedDesignSystem}
    | {status: "invalid"; errors: string[]};

/**
 * Markdown 标题位置
 */
interface Heading {
    level: 1 | 2;
    title: string;
    start: number;
    bodyStart: number;
    end: number;
}

/**
 * 提取围栏代码块外的一二级标题
 * @param content Markdown 内容
 * @returns 标题位置列表
 */
function headings(content: string): Heading[] {
    const found: Array<Omit<Heading, "end">> = [];
    let fence: {char: string; length: number} | null = null;
    let start = 0;
    while (start <= content.length) {
        const newline = content.indexOf("\n", start);
        const lineEnd = newline < 0 ? content.length : newline;
        const line = content.slice(start, lineEnd).replace(/\r$/, "");
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            const char = marker[1]![0]!;
            const length = marker[1]!.length;
            if (!fence) {
                fence = {char, length};
            } else if (
                fence.char === char
                && length >= fence.length
                && marker[2]!.trim() === ""
            ) {
                fence = null;
            }
        } else if (!fence) {
            const matched = /^(#{1,2})\s+(.+?)\s*$/.exec(line);
            if (matched) {
                found.push({
                    level: matched[1]!.length as 1 | 2,
                    title: matched[2]!,
                    start,
                    bodyStart: newline < 0 ? content.length : newline + 1,
                });
            }
        }
        if (newline < 0) {
            break;
        }
        start = newline + 1;
    }
    return found.map((heading, index) => ({
        ...heading,
        end: found[index + 1]?.start ?? content.length,
    }));
}

/**
 * 返回设计系统产物的结构错误
 * @param content Markdown 内容
 * @returns 结构错误列表
 */
function designErrors(content: string): string[] {
    const errors: string[] = [];
    const all = headings(content);
    const titles = all.filter((heading) => heading.level === 1);
    const firstContent = content.search(/\S/);
    if (
        titles.length !== 1
        || titles[0]?.start !== firstContent
        || !titles[0]?.title.startsWith("Design System — ")
        || titles[0].title.slice("Design System — ".length).trim() === ""
    ) {
        errors.push("the file must start with exactly one '# Design System — <Project>' title");
    }
    const sections = all.filter((heading) => heading.level === 2);
    const byTitle = new Map<string, Heading[]>();
    for (const section of sections) {
        byTitle.set(section.title, [...(byTitle.get(section.title) ?? []), section]);
    }
    let prior = -1;
    for (const required of DESIGN_SYSTEM_HEADINGS) {
        const matches = byTitle.get(required) ?? [];
        if (matches.length !== 1) {
            errors.push(`the file must contain exactly one '## ${required}' section`);
            continue;
        }
        const index = sections.indexOf(matches[0]!);
        if (index <= prior) {
            errors.push(`'## ${required}' is out of order`);
        }
        prior = index;
        if (!content.slice(matches[0]!.bodyStart, matches[0]!.end).trim()) {
            errors.push(`'## ${required}' cannot be empty`);
        }
    }
    const decisions = byTitle.get("Decisions Log")?.[0];
    if (decisions) {
        const lines = content.slice(decisions.bodyStart, decisions.end)
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
        if (
            lines[0] !== "| Date | Decision | Rationale |"
            || !/^\|(?:\s*:?-+:?\s*\|){3}$/.test(lines[1] ?? "")
            || lines.length < 3
        ) {
            errors.push("'## Decisions Log' must contain the three-column table and at least one decision");
        }
    }
    return errors;
}

/**
 * 解析并规范化设计系统产物
 * @param content Markdown 内容
 * @returns 已解析设计系统
 */
export function parseDesignSystem(content: string): ParsedDesignSystem {
    const errors = designErrors(content);
    if (errors.length > 0) {
        throw new Error(`invalid DESIGN.md: ${errors.join("; ")}`);
    }
    const all = headings(content);
    const title = all.find((heading) => heading.level === 1)!;
    const sections = new Map<string, string>();
    for (const heading of all.filter((item) => item.level === 2)) {
        sections.set(heading.title, content.slice(heading.bodyStart, heading.end).trim());
    }
    return {
        project: title.title.slice("Design System — ".length).trim(),
        content: `${content.trimEnd()}\n`,
        sections,
    };
}

/**
 * 提取设计决策表中的数据行
 * @param design 已解析设计系统
 * @returns 保持原顺序的决策行
 */
function decisionRows(design: ParsedDesignSystem): string[] {
    return design.sections.get("Decisions Log")!
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(2);
}

/**
 * 检查设计系统文件是否存在并符合结构
 * @param target 设计系统文件路径
 * @returns 检查结果
 */
export function inspectDesignSystem(target: string): DesignSystemInspection {
    if (!existsSync(target)) {
        return {status: "missing"};
    }
    let content: string;
    try {
        content = readFileSync(target, "utf8");
    } catch (error) {
        return {status: "invalid", errors: [(error as Error).message]};
    }
    const errors = designErrors(content);
    return errors.length > 0
        ? {status: "invalid", errors}
        : {status: "canonical", design: parseDesignSystem(content)};
}

/**
 * 计算规范化设计系统内容摘要
 * @param content Markdown 内容
 * @returns SHA-256 摘要
 */
export function designSystemDigest(content: string): string {
    return createHash("sha256").update(parseDesignSystem(content).content).digest("hex");
}

/**
 * 对照仓库设计系统与计划中的提案
 * @param options 仓库文件路径和计划文本
 * @returns 两个来源的状态内容与错误
 */
export function resolveDesignSystemSources(options: {
    rootPath: string;
    planText: string | null;
}): {
    status: "none" | "root-only" | "plan-only" | "match" | "conflict" | "invalid";
    root: ParsedDesignSystem | null;
    proposed: ParsedDesignSystem | null;
    errors: string[];
} {
    const errors: string[] = [];
    let root: ParsedDesignSystem | null = null;
    const inspected = inspectDesignSystem(options.rootPath);
    if (inspected.status === "canonical") {
        root = inspected.design;
    } else if (inspected.status === "invalid") {
        errors.push(...inspected.errors.map((error) => `root: ${error}`));
    }

    let proposed: ParsedDesignSystem | null = null;
    if (options.planText !== null) {
        try {
            const content = extractProposedDesign(options.planText);
            if (content !== null) {
                proposed = parseDesignSystem(content);
            }
        } catch (error) {
            errors.push(`plan: ${(error as Error).message}`);
        }
    }
    if (errors.length > 0) {
        return {status: "invalid", root, proposed, errors};
    }
    if (!root && !proposed) {
        return {status: "none", root, proposed, errors};
    }
    if (root && !proposed) {
        return {status: "root-only", root, proposed, errors};
    }
    if (!root && proposed) {
        return {status: "plan-only", root, proposed, errors};
    }
    return {
        status: designSystemDigest(root!.content) === designSystemDigest(proposed!.content)
            ? "match"
            : "conflict",
        root,
        proposed,
        errors,
    };
}

/**
 * 校验批准记录后原子写入设计系统文件
 * @param options 目标内容批准目录和可选当前摘要
 * @returns 写入状态内容摘要和批准运行编号
 */
export function writeDesignSystem(options: {
    target: string;
    content: string;
    approvalRunDir: string;
    expectedCurrentDigest?: string;
}): {changed: boolean; digest: string; approvalRunId: string} {
    if (basename(options.target) !== "DESIGN.md") {
        throw new Error("design system target must be DESIGN.md");
    }
    const design = parseDesignSystem(options.content);
    const approval = readDesignApproval(options.approvalRunDir);
    if (approval.kind !== "consultation" && approval.kind !== "plan-review") {
        throw new Error(`design system approval cannot come from ${approval.kind}`);
    }
    const digest = designSystemDigest(design.content);
    return withFileLock(options.target, "DESIGN.md", () => {
        if (existsSync(options.target)) {
            const current = readFileSync(options.target, "utf8");
            const currentDigest = designSystemDigest(current);
            if (currentDigest === digest) {
                return {changed: false, digest, approvalRunId: approval.runId};
            }
            if (!options.expectedCurrentDigest || options.expectedCurrentDigest !== currentDigest) {
                throw new Error("DESIGN.md conflicts with the approved content; the current digest must be confirmed");
            }
            const previousDecisions = decisionRows(parseDesignSystem(current));
            const nextDecisions = decisionRows(design);
            if (previousDecisions.some((row, index) => nextDecisions[index] !== row)) {
                throw new Error("DESIGN.md must preserve existing Decisions Log rows in order");
            }
            if (nextDecisions.length === previousDecisions.length) {
                throw new Error("DESIGN.md updates must append a Decisions Log row");
            }
        }
        writeFileAtomic(options.target, design.content);
        return {changed: true, digest, approvalRunId: approval.runId};
    });
}
