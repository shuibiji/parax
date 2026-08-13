/**
 * @fileoverview 分段机制:大技能把散文重的步骤拆进 <skill>/sections/<id>.md,跑到哪步才读哪段。
 *
 * 同一份模板要出给不同宿主,所以这两个占位符是宿主感知的:
 *  - 在 claude 上:{{SECTION:id}} 换成一段"STOP,先 Read 分段文件再做这步"的指针,
 *    分段文件本身由构建器单独渲染(sections/<id>.md.tmpl → <id>.md);
 *  - 在其他宿主上:{{SECTION:id}} 直接把分段模板的内容内联进主文件(保持单体,
 *    没有分段文件路径问题)。内联进来的文本可以带自己的 {{占位符}},构建器的
 *    多趟解析会继续展开。
 *
 * {{SECTION_INDEX:skill}} 在 claude 上渲染"什么情况读哪段"的索引表,数据来自
 * sections/manifest.json(id/文件名/标题/触发时机的唯一登记处;被动登记——
 * 什么时候读哪段由主文件的散文决定,manifest 不做机器判定);其他宿主上是空串
 * (全内联了,索引就是噪音)。
 *
 * 消费方:scripts/gen-skill-docs.ts(构建时查表)。哪些技能分段,以
 * skills/<skill>/sections/manifest.json 的存在为准,这里不留名单。
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import type {BuildContext} from "./index.ts";

const SKILLS_DIR = join(import.meta.dir, "..", "..", "skills");

interface SectionEntry {
    id: string;
    file: string;
    title: string;
    trigger: string;
}

interface SectionManifest {
    skill: string;
    sections: SectionEntry[];
}

const FORBIDDEN_MANIFEST_KEYS = ["applies_when", "required_for"] as const;

function loadManifest(skill: string): SectionManifest {
    const p = join(SKILLS_DIR, skill, "sections", "manifest.json");
    let raw: string;
    try {
        raw = readFileSync(p, "utf8");
    } catch {
        throw new Error(`{{SECTION}} used in skill "${skill}" but ${p} is missing`);
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error(`invalid section manifest ${p}: expected valid JSON`);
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

function findSection(skill: string, id: string): SectionEntry {
    const entry = loadManifest(skill).sections.find((s) => s.id === id);
    if (!entry) {
        throw new Error(`{{SECTION:${id}}} — no section "${id}" in ${skill}/sections/manifest.json`);
    }
    return entry;
}

/** {{SECTION:id}} — claude 出指针,其他宿主内联分段模板内容。 */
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

    // 非 claude 宿主:内联分段模板原文(保持单体);内层 {{占位符}} 交给多趟解析继续展开。
    const tmplPath = join(SKILLS_DIR, ctx.skillName, "sections", `${entry.file}.tmpl`);
    return readFileSync(tmplPath, "utf8").trimEnd();
}

/** {{SECTION_INDEX:skill}} — claude 出"情况→分段"索引表,其他宿主空串。 */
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
    for (const s of manifest.sections) {
        lines.push(`| ${s.trigger} | \`sections/${s.file}\` |`);
    }
    return lines.join("\n");
}
