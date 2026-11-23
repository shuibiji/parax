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

// 分段清单中禁止出现的机器判定字段
const FORBIDDEN_MANIFEST_KEYS = ["applies_when", "required_for"] as const;

/**
 * 读取并校验 Skill 分段清单
 * @param skill Skill 名称
 * @returns 已校验的分段清单
 */
function loadManifest(skill: string): SectionManifest {
    const p = join(SKILLS_DIR, skill, "sections", "manifest.json");
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(p, "utf8"));
    } catch (error) {
        throw new Error(`section manifest ${p}: ${(error as Error).message}`);
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error(`invalid section manifest ${p}: root must be an object`);
    }

    const manifest = parsed as Record<string, unknown>;
    if (manifest.skill !== skill) {
        throw new Error(`invalid section manifest ${p}: skill must be "${skill}"`);
    }
    if (!Array.isArray(manifest.sections)) {
        throw new Error(`invalid section manifest ${p}: sections must be an array`);
    }

    const sections: SectionEntry[] = [];
    const ids = new Set<string>();
    const files = new Set<string>();
    manifest.sections.forEach((value, index) => {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new Error(`invalid section manifest ${p}: row ${index} must be an object`);
        }
        const row = value as Record<string, unknown>;
        for (const field of ["id", "file", "title", "trigger"] as const) {
            if (typeof row[field] !== "string" || row[field].length === 0) {
                throw new Error(
                    `invalid section manifest ${p}: row ${index} ${field} must be a non-empty string`,
                );
            }
        }
        for (const key of FORBIDDEN_MANIFEST_KEYS) {
            if (key in row) {
                throw new Error(
                    `invalid section manifest ${p}: row ${index} carries machine predicate "${key}"; manifest must remain passive`,
                );
            }
        }
        const entry = row as unknown as SectionEntry;
        if (ids.has(entry.id)) {
            throw new Error(`invalid section manifest ${p}: duplicate id "${entry.id}"`);
        }
        if (files.has(entry.file)) {
            throw new Error(`invalid section manifest ${p}: duplicate file "${entry.file}"`);
        }
        ids.add(entry.id);
        files.add(entry.file);
        sections.push(entry);
    });
    return {skill, sections};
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
 * 由 codex design-consultation design-html design-review design-shotgun plan plan-design-review
 * plan-eng-review plan-review qa qa-only 和 ship Skills 消费
 * Claude 产物生成读取指针其他宿主内联完整分段模板
 * @param ctx 构建上下文
 * @param id 分段编号
 * @returns 分段读取指针或内联正文
 */
export function genSection(ctx: BuildContext, id?: string): string {
    if (!id) {
        throw new Error(`{{SECTION:id}} in skill "${ctx.skillName}" requires a section id`);
    }
    const entry = findSection(ctx.skillName, id);
    const templatePath = join(SKILLS_DIR, ctx.skillName, "sections", `${entry.file}.tmpl`);
    const template = readFileSync(templatePath, "utf8");

    if ((ctx.hostName ?? "claude") === "claude") {
        const sectionPath = `${ctx.runtimeRootVar}/skills/${ctx.skillName}/sections/${entry.file}`;
        return [
            `> **STOP.** Before ${entry.trigger}, Read \`${sectionPath}\` and execute it`,
            `> in full. Do not work from memory — that section is the source of truth for this step.`,
        ].join("\n");
    }

    // 非 Claude 宿主内联模板后继续解析内部占位符
    return template.trimEnd();
}

/**
 * 生成构建阶段的按需 Skill 分段索引
 *
 * 由 codex design-consultation design-html design-review design-shotgun plan plan-design-review
 * plan-eng-review plan-review qa qa-only 和 ship Skills 消费
 * Claude 产物生成清单索引其他宿主返回空字符串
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
    const sectionDir = manifest.skill === ctx.skillName ? "sections" : `${ctx.runtimeRootVar}/skills/${manifest.skill}/sections`;
    for (const section of manifest.sections) {
        readFileSync(join(SKILLS_DIR, manifest.skill, "sections", `${section.file}.tmpl`), "utf8");
        lines.push(`| ${section.trigger.replaceAll("|", "\\|")} | \`${sectionDir}/${section.file}\` |`);
    }
    return lines.join("\n");
}
