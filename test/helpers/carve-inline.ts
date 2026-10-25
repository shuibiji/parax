/**
 * @fileoverview 构建分段 Skill 的等价内联对照产物
 */
import {readFileSync, existsSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {genSection, genSectionIndex} from "../../scripts/resolvers/gen-sections.ts";
import type {BuildContext} from "../../scripts/resolvers";
import {renderTemplate} from "../../scripts/gen-skill-docs.ts";

// 仓库根目录
const REPO = join(import.meta.dir, "..", "..");

/**
 * 列出盘上全部分段 Skill
 * @returns 按名称排序的 Skill
 */
export function sectionedSkills(): string[] {
    const dir = join(REPO, "skills");
    return readdirSync(dir, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .filter((name) => existsSync(join(dir, name, "sections", "manifest.json")))
        .sort();
}

/**
 * 构建只内联分段占位符的宿主上下文
 * @param skill Skill 名称
 * @returns 内联分段使用的构建上下文
 */
function inlineCtx(skill: string): BuildContext {
    const runtimeRootVar = "${PARAX_ROOT}";
    return {
        skillName: skill,
        tier: null,
        runtimeRootVar,
        binDir: `${runtimeRootVar}/bin/`,
        explainLevel: "default",
        hostName: "codex",
    };
}

/**
 * 内联模板中的分段占位符
 *
 * 其余占位符保留给正式渲染流程继续解析
 * @param tmpl Skill 模板正文
 * @param skill Skill 名称
 * @returns 内联分段后的模板正文
 */
export function inlineSectionPlaceholders(tmpl: string, skill: string): string {
    const ctx = inlineCtx(skill);
    return tmpl.replace(/\{\{SECTION(_INDEX)?:([\w-]+)\}\}/g, (_m, index: string | undefined, arg: string) =>
        index ? genSectionIndex(ctx, arg) : genSection(ctx, arg));
}

// 仅分段产物使用的自检标题
const SELF_CHECK_HEADING = "## Section self-check (before you finish)";

/**
 * 移除只适用于分段产物的自检章节
 * @param text Skill 正文
 * @returns 不含分段自检的正文
 */
function stripSelfCheck(text: string): string {
    const start = text.indexOf(SELF_CHECK_HEADING);
    if (start === -1) {
        // 模板变化时必须阻止生成带悬空指令的对照产物
        throw new Error(`Cannot build inline control: missing "${SELF_CHECK_HEADING}" section`);
    }
    const rest = text.slice(start + SELF_CHECK_HEADING.length);
    const next = rest.search(/^(?:## |---$)/m);
    return text.slice(0, start) + (next === -1 ? "" : rest.slice(next));
}

/**
 * 构建指定分段 Skill 的完整内联产物
 * @param skill Skill 名称
 * @returns 内联分段并完成渲染的 Skill 正文
 */
export function buildInlinedSkill(skill: string): string {
    const tmplPath = join(REPO, "skills", skill, "SKILL.md.tmpl");
    if (!existsSync(tmplPath)) {
        throw new Error(`Cannot build inline Skill: ${tmplPath} does not exist`);
    }
    const tmpl = stripSelfCheck(readFileSync(tmplPath, "utf8"));
    return renderTemplate(inlineSectionPlaceholders(tmpl, skill), skill);
}
