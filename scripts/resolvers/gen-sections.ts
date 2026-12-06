/**
 * @fileoverview 按宿主生成按需 Skill 分段和索引
 */

import {readFileSync} from "node:fs";
import {join} from "node:path";
import type {BuildContext} from ".";

// Skill 模板根目录
const SKILLS_DIR = join(import.meta.dir, "..", "..", "skills");

/**
 * 单个按需分段的登记项
 */
interface SectionEntry {
    id: string;
    file: string;
    title: string;
    trigger: string;
}

/**
 * 单个 Skill 的分段清单
 */
interface SectionManifest {
    skill: string;
    sections: SectionEntry[];
}

/**
 * 读取指定 Skill 的分段清单
 * @param skill Skill 名称
 * @returns 分段清单
 */
function loadManifest(skill: string): SectionManifest {
    const p = join(SKILLS_DIR, skill, "sections", "manifest.json");
    return JSON.parse(readFileSync(p, "utf8")) as SectionManifest;
}

/**
 * 按编号读取 Skill 分段登记项
 * @param skill Skill 名称
 * @param id 分段编号
 * @returns 分段登记项
 */
function findSection(skill: string, id: string): SectionEntry {
    const entry = loadManifest(skill).sections.find((section) => section.id === id);
    if (!entry) {
        throw new Error(`{{SECTION:${id}}} — no section "${id}" in ${skill}/sections/manifest.json`);
    }
    return entry;
}

/**
 * 生成构建阶段的按需 Skill 分段
 *
 * 供使用分段的 Skill 模板引用；Claude 产物给出读取指针，其他宿主内联分段正文
 * @param ctx 构建上下文
 * @param id 分段编号
 * @returns 分段读取指针或内联正文
 */
export function genSection(ctx: BuildContext, id?: string): string {
    if (!id) {
        throw new Error(`{{SECTION:id}} in skill "${ctx.skillName}" requires a section id`);
    }
    const entry = findSection(ctx.skillName, id);

    if ((ctx.hostName ?? "claude") === "claude") {
        const sectionPath = `${ctx.runtimeRootVar}/skills/${ctx.skillName}/sections/${entry.file}`;
        return [
            `> **STOP.** Before ${entry.trigger}, Read \`${sectionPath}\` and execute it`,
            `> in full. Do not work from memory — that section is the source of truth for this step.`,
        ].join("\n");
    }

    // 非 Claude 宿主内联模板后继续解析内部占位符
    const templatePath = join(SKILLS_DIR, ctx.skillName, "sections", `${entry.file}.tmpl`);
    return readFileSync(templatePath, "utf8").trimEnd();
}

/**
 * 生成构建阶段的按需 Skill 分段索引
 *
 * 供使用分段的 Skill 模板引用；Claude 产物列出分段索引，其他宿主返回空字符串
 * @param ctx 构建上下文
 * @param skillArg 可选 Skill 名称
 * @returns 分段索引或空字符串
 */
export function genSectionIndex(ctx: BuildContext, skillArg?: string): string {
    if ((ctx.hostName ?? "claude") !== "claude") {
        return "";
    }
    const manifest = loadManifest(skillArg ?? ctx.skillName);
    const lines: string[] = [
        "## Section index — Read each section when its situation applies",
        "",
        "This skill is a decision-tree skeleton. The steps below point to on-demand",
        "sections. Read a section in full before doing its step; do not work from memory.",
        "",
        "| When | Read this section |",
        "|------|-------------------|",
    ];
    for (const section of manifest.sections) {
        lines.push(`| ${section.trigger} | \`sections/${section.file}\` |`);
    }
    return lines.join("\n");
}
