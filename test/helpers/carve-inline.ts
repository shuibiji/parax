/**
 * @fileoverview 构建分段 Skill 的等价内联对照产物
 */
import {readFileSync, existsSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {genSection, genSectionIndex} from "../../scripts/resolvers/gen-sections.ts";
import type {BuildContext} from "../../scripts/resolvers";
import {renderTemplate} from "../../scripts/gen-skill-docs.ts";
import {templateDirectories} from "../../scripts/gen-llms-txt.ts";
import {rewriteClaudeSkillInvocations} from "../../scripts/host-docs.ts";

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
        index ? genSectionIndex(ctx, arg) : inlineSectionPlaceholders(genSection(ctx, arg), skill));
}

/**
 * 将本 Skill 的分段读取要求换成内联读法，保留同段的业务检查
 * @param text Skill 模板正文
 */
function inlineReadInstructions(text: string): string {
    return text
        .replace("Claude read both indexed Sections or Codex executed their complete inline content", "you executed both inline Sections in full")
        .replace("Read linked sections when supplied, or use\ntheir inline content", "use their inline content")
        .replace("on Claude, read the section at the generated\npointer; on Codex, use the full inline text", "use the full inline text")
        .replace("the indexed `sections/review-sections.md` was read in full (or executed inline)", "the full inline review section was executed")
        .replace("(Claude: read the generated Section named by the Section index; Codex: use the inline heading)", "(use the inline heading)")
        .replace("Claude read the generated `sections/review-sections.md`\npointed to by the index, or Codex fully executed the same inline Section", "you fully executed the inline review Section")
        .replace("On Claude confirm you read the generated `sections/review-sections.md` from the index; on Codex execute the same section inline.", "Confirm you executed the full inline review section.")
        .replace("(read the pointed-to file on Claude; use the inline text on Codex)", "(use the inline text)")
        .replace("sections named by the Section index were read at their triggers and applied", "inline sections were read at their triggers and applied")
        .replace("You ran a carved skill. For your situation, list every section the Section index named\nas applying, and confirm you issued a Read for each one.", "List every applicable inline section and confirm you read each one.");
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
    const tmpl = inlineReadInstructions(readFileSync(tmplPath, "utf8"));
    const rendered = renderTemplate(inlineSectionPlaceholders(tmpl, skill), skill);
    return rewriteClaudeSkillInvocations(rendered, templateDirectories(REPO));
}
