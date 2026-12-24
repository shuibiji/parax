#!/usr/bin/env bun
/**
 * @fileoverview 渲染技能模板并为各宿主生成技能文档
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync} from "node:fs";
import {dirname, join, resolve} from "node:path";

import {getHostConfig} from "../hosts";
import {routingBlockForHost} from "../lib/platform/skill-routing-rules.ts";
import {writeFileAtomic} from "../lib/atomic-file.ts";
import {generateLlmsTxt, skillDirectories, templateDirectories} from "./gen-llms-txt.ts";
import {CODEX_METADATA_FILE, validateHostConfig, type HostConfig} from "./host-config.ts";
import {
    applyPathRewrites,
    condenseOpenAIShortDescription,
    extractNameAndDescription,
    formatOpenAIDisplayName,
    generatedSkillName,
    generateOpenAIYaml,
    rewriteClaudeSkillInvocations,
    rewriteCodexSkillInvocations,
    rewriteCodexSafetySkill,
    rewriteCrossSkillPaths,
    rewriteSkillFrontmatterName,
    skillInvocationPattern,
    transformFrontmatter,
} from "./host-docs.ts";
import {ALL_MODEL_NAMES, resolveModel, type Model} from "./models.ts";
import {genTodosFormat} from "./resolvers/gen-todos-policy.ts";
import {RESOLVERS, type BuildContext} from "./resolvers";

// 只有直接运行构建入口时才读取命令行参数
const BUILD_ARGS = import.meta.main ? process.argv.slice(2) : [];
const DRY_RUN = BUILD_ARGS.includes("--dry-run");

/**
 * 读取构建选项的完整值，未传选项时返回 undefined
 * @param name 带双短横线的选项名
 */
function optionValue(name: string): string | undefined {
    const index = BUILD_ARGS.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
    if (index < 0) {
        return undefined;
    }
    const arg = BUILD_ARGS[index]!;
    return arg === name ? (BUILD_ARGS[index + 1] ?? "") : arg.slice(name.length + 1);
}

// 未指定模型时用宿主配置的默认值
const MODEL_OVERRIDE: Model | null = (() => {
    const value = optionValue("--model");
    if (value === undefined) {
        return null;
    }
    if (!value || value.startsWith("-")) {
        console.error(
            `gen-skill-docs: --model requires a value. Use ${ALL_MODEL_NAMES.join(", ")} or a family variant.`,
        );
        process.exit(1);
    }
    const resolved = resolveModel(value);
    if (!resolved) {
        console.error(
            `gen-skill-docs: unknown model '${value}'. Use ${ALL_MODEL_NAMES.join(", ")} or a family variant.`,
        );
        process.exit(1);
    }
    return resolved;
})();

// Claude 产物的简介处理方式，没有指定时为 trim
const CATALOG_MODE: "trim" | "full" = (() => {
    const value = optionValue("--catalog-mode") ?? "trim";
    if (value !== "trim" && value !== "full") {
        console.error("gen-skill-docs: --catalog-mode requires trim or full.");
        process.exit(1);
    }
    return value;
})();

// 定位技能模板根目录
const SKILLS_DIR = join(import.meta.dir, "..", "skills");

// 单个 SKILL.md 超过这个字节数时打印体积提醒
const SKILL_SIZE_WARNING_BYTES = 160_000;

// 限制递归占位符解析的最大轮数
const MAX_PASSES = 6;

// 固定每个生产 Skill 使用的前言层级
export const SKILL_PREAMBLE_TIERS = {
    autoplan: 2,
    bdd: null,
    browse: 1,
    careful: null,
    "case-review": 2,
    checklists: null,
    codex: 2,
    config: null,
    "context-restore": 2,
    "context-save": 2,
    "design-consultation": 2,
    "design-html": 2,
    "design-review": 2,
    "design-shotgun": 2,
    freeze: null,
    implement: 2,
    learn: 2,
    plan: 2,
    "plan-case-review": 2,
    "plan-design-review": 2,
    "plan-eng-review": 2,
    "plan-review": 2,
    qa: 2,
    "qa-only": 2,
    review: 2,
    ship: 2,
    tdd: null,
    unfreeze: null,
    upgrade: null,
} as const satisfies Readonly<Record<string, 1 | 2 | null>>;

/**
 * 核验单个生产 Skill 的固定前言层级和占位符
 * @param template Skill 主模板文本
 * @param skillName Skill 目录名
 * @returns 前言合同错误
 */
export function skillPreambleContractErrors(
    template: string,
    skillName: string,
): string[] {
    if (!Object.hasOwn(SKILL_PREAMBLE_TIERS, skillName)) {
        return [`${skillName}: missing fixed preamble assignment`];
    }
    const expected = SKILL_PREAMBLE_TIERS[skillName as keyof typeof SKILL_PREAMBLE_TIERS];
    const actual = readTier(template);
    const placeholders = template.match(/\{\{PREAMBLE\}\}/g)?.length ?? 0;
    const errors: string[] = [];
    if (actual !== expected) {
        errors.push(`${skillName}: expected preamble-tier ${expected ?? "absent"}, found ${actual ?? "absent"}`);
    }
    const expectedPlaceholders = expected === null ? 0 : 1;
    if (placeholders !== expectedPlaceholders) {
        errors.push(`${skillName}: expected ${expectedPlaceholders} PREAMBLE placeholder, found ${placeholders}`);
    }
    return errors;
}

/**
 * 将单个技能模板渲染为指定宿主的最终内容
 *
 * @param template 技能模板文本
 * @param skillName 技能目录名，用于构建上下文和错误定位
 * @param host 目标宿主配置
 * @param tier 主 Skill 的前言层级，默认从当前模板读取
 * @returns 已解析占位符的文本
 */
export function renderTemplate(
    template: string,
    skillName: string,
    host: HostConfig = getHostConfig("claude"),
    tier: number | null = readTier(template),
): string {
    // 运行时目录先用各宿主通用的写法，安装和宿主改写时再换成实际路径
    const runtimeRootVar = "${PARAX_ROOT}";
    const context: BuildContext = {
        skillName,
        tier,
        runtimeRootVar,
        binDir: `${runtimeRootVar}/bin/`,
        model: MODEL_OVERRIDE ?? host.defaultModel,
        hostName: host.name,
    };
    /**
     * 对输入文本执行一轮占位符替换
     *
     * @param input 当前待解析的文本
     * @returns 完成本轮替换的文本
     */
    const onePass = (input: string): string => input.replace(
        /\{\{(\w+)(?::([\w-]+))?\}\}/g,
        (_match, name: string, arg: string | undefined) => {
            // 只查询注册表自有属性，防止原型链名称被当作合法占位符
            const resolver = Object.prototype.hasOwnProperty.call(RESOLVERS, name)
                ? RESOLVERS[name]
                : undefined;
            if (!resolver) {
                throw new Error(
                    `unknown placeholder {{${name}${arg ? `:${arg}` : ""}}} in skill "${skillName}"`,
                );
            }
            return resolver(context, arg);
        },
    );

    let output = template;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        const next = onePass(output);
        if (next === output) {
            break;
        }
        output = next;
    }
    if (output.includes("{{")) {
        const named = output.match(/\{\{(\w+(?::[\w-]+)?)\}\}/g);
        throw new Error(
            `unresolved placeholders in skill "${skillName}": ${named ? named.join(", ") : "(malformed {{ braces)"}`,
        );
    }
    return output;
}

/**
 * 读取技能模板并把 CRLF 换行统一成 LF
 * @param path 模板路径
 * @returns 使用 LF 换行的模板文本
 */
function readTemplate(path: string): string {
    return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

/**
 * 确认分段模板里的前言占位最多出现一次
 * @param template 分段模板文本
 * @param relativePath 分段模板的相对路径
 */
function assertSinglePreamble(template: string, relativePath: string): void {
    const count = template.match(/\{\{PREAMBLE\}\}/g)?.length ?? 0;
    if (count > 1) {
        throw new Error(`${relativePath} contains {{PREAMBLE}} ${count} times; a section template may use it at most once`);
    }
}

/**
 * 简介裁短后保留的第一句和移入正文的用途说明
 */
interface CatalogParts {
    lead: string;
    routing: string;
}

/**
 * 把简介拆成第一句和其余用途说明
 * @param description 完整简介
 * @returns 第一句和其余用途说明
 */
function splitCatalogDescription(description: string): CatalogParts {
    const collapsed = description.replace(/\s+/g, " ").trim();
    const sentence = collapsed.match(/^((?:[^.!?]|[.!?](?!\s|$))*[.!?])(?:\s|$)/);
    const fullLead = sentence ? sentence[1]!.trim() : collapsed.split(/\s/).slice(0, 20).join(" ");
    const routing = collapsed.slice(fullLead.length).trim();
    let lead = fullLead;
    if (lead.length > 200) {
        const truncated = lead.slice(0, 197);
        const lastSpace = truncated.lastIndexOf(" ");
        lead = `${lastSpace > 60 ? truncated.slice(0, lastSpace) : truncated}...`;
    }
    return {lead, routing};
}

/**
 * 把字符串写成合法的 YAML 行内值，需要时加引号
 * @param value 原始字符串
 * @returns 可直接写在 key: 后面的值
 */
function toYamlInlineScalar(value: string): string {
    const needsQuote = value.length === 0
        || value !== value.trim()
        || /:(\s|$)/.test(value)
        || /\s#/.test(value)
        || /\.\.\./.test(value)
        || /^[\s>|&*!%@`"'#,\[\]{}?-]/.test(value)
        || (!value.includes(" ") && typeof Bun.YAML.parse(value) !== "string");
    return needsQuote ? JSON.stringify(value) : value;
}

/**
 * 按简介裁短规则改写 Claude 产物的 frontmatter 和正文开头
 * @param content 已加生成标记的产物
 * @returns 裁短后的产物，不满足条件时原样返回
 */
function applyCatalogTrim(content: string): string {
    if (!content.startsWith("---\n")) {
        return content;
    }
    const close = /\n---[ \t]*\n/.exec(content);
    if (!close) {
        return content;
    }
    const frontmatter = content.slice(4, close.index);
    // 只替换简介字段，断句时使用 YAML 读出的文字
    const descriptionField = /^description:[^\n]*(?:\n+[ \t]+[^\n]*)*/m;
    if (!descriptionField.test(frontmatter)) {
        return content;
    }
    const {description} = Bun.YAML.parse(frontmatter) as {description?: unknown};
    if (typeof description !== "string" || description.length < 120) {
        return content;
    }
    const parts = splitCatalogDescription(description);
    if (parts.lead.length >= description.length - 20) {
        return content;
    }
    const descriptionLine = `description: ${toYamlInlineScalar(parts.lead)}`;
    const nextFrontmatter = frontmatter.replace(descriptionField, () => descriptionLine);
    let next = `---\n${nextFrontmatter}${content.slice(close.index)}`;
    const bodyStart = 4 + nextFrontmatter.length + close[0].length;
    // 只跳过构建入口自己加的生成标记，这一节紧跟在标记后面
    const header = next.slice(bodyStart).match(/^<!-- AUTO-GENERATED[^\n]*\n(?:<!-- Regenerate[^\n]*\n)?/);
    const insertAt = bodyStart + (header ? header[0].length : 0);
    const section = parts.routing
        ? `\n## When to invoke this skill\n\n${parts.routing}\n\n`
        : "\n## When to invoke this skill\n\n";
    next = next.slice(0, insertAt) + section + next.slice(insertAt);
    return next;
}

/**
 * 统计单个生成文件的行数和估算 token
 */
interface SizeEntry {
    rel: string;
    lines: number;
    tokens: number;
}

/**
 * 记录生成文件的行数和估算 token，SKILL.md 超过体积上限时打印提醒
 * @param entries 本次构建的统计表
 * @param relativePath 产物相对路径
 * @param content 产物内容
 */
function recordSize(entries: SizeEntry[], relativePath: string, content: string): void {
    const lines = content === "" ? 0 : content.split("\n").length - Number(content.endsWith("\n"));
    entries.push({rel: relativePath, lines, tokens: Math.round(content.length / 4)});
    const bytes = Buffer.byteLength(content, "utf8");
    if (relativePath.endsWith("/SKILL.md") && bytes > SKILL_SIZE_WARNING_BYTES) {
        console.warn(`size warning: ${relativePath} is ${bytes} bytes, above the ${SKILL_SIZE_WARNING_BYTES} byte limit`);
    }
}

/**
 * 按行数从多到少打印生成文件的行数、估算 token 和总计
 * @param entries 本次构建的统计表
 * @param hostName 目标宿主名
 */
function printSizeSummary(entries: SizeEntry[], hostName: string): void {
    if (entries.length === 0) {
        return;
    }
    const sorted = [...entries].sort((left, right) => right.lines - left.lines);
    const width = Math.max(5, ...sorted.map((entry) => entry.rel.length));
    console.log(`Token Budget (${hostName} host)`);
    for (const entry of sorted) {
        console.log(`  ${entry.rel.padEnd(width)} ${String(entry.lines).padStart(6)} lines  ~${String(entry.tokens).padStart(7)} tokens`);
    }
    const lines = sorted.reduce((total, entry) => total + entry.lines, 0);
    const tokens = sorted.reduce((total, entry) => total + entry.tokens, 0);
    console.log(`  ${"TOTAL".padEnd(width)} ${String(lines).padStart(6)} lines  ~${String(tokens).padStart(7)} tokens`);
}

/**
 * 读取模板 frontmatter 中的前言层级
 *
 * @param template 技能模板文本
 * @returns 声明的层级，未声明时返回 null
 */
function readTier(template: string): number | null {
    const [before, fields, body] = template.split(/^---[ \t]*\r?$/m, 3);
    const match = before === "" && body !== undefined ? fields?.match(/^preamble-tier:[ \t]*([^\r\n]*)/m) : null;
    if (!match) {
        return null;
    }
    const value = match[1]!.trim();
    return /^[12]$/.test(value) ? Number(value) : Number.NaN;
}

/**
 * 按宿主配置改写文本中的工具名
 *
 * @param text 已渲染的技能文本
 * @param host 目标宿主配置
 * @returns 应用工具名映射后的文本
 */
function applyToolRewrites(text: string, host: HostConfig): string {
    let output = text;
    for (const [from, to] of Object.entries(host.toolRewrites ?? {})) {
        output = output.split(from).join(to);
    }
    return output;
}

// 已生成 Markdown 的所有权标记
const GENERATED_MARKER = "<!-- AUTO-GENERATED from ";

/**
 * 将生成来源提示插入 frontmatter 之后
 *
 * @param content 已生成的文档内容
 * @param source 源模板的相对路径
 * @param host 目标宿主名
 * @returns 带生成来源提示的文档内容
 */
function addGeneratedHeader(content: string, source: string, host: string): string {
    const hint = host !== "claude" ? " Keep PARAX_GENERATED_ROOT set to the same output directory." : "";
    const header = `${GENERATED_MARKER}${source} — do not edit directly -->\n<!-- Regenerate: Run PARAX_HOST=${host} bun run build with the original build options, omitting --dry-run.${hint} -->\n`;
    if (!content.startsWith("---\n")) {
        return header + content;
    }
    const close = content.slice(4).match(/^---[ \t]*(?:\r?\n|$)/m);
    if (!close || close.index === undefined) {
        return header + content;
    }
    const closeStart = 4 + close.index;
    const lineEnd = content.indexOf("\n", closeStart);
    const insertAt = lineEnd === -1 ? content.length : lineEnd + 1;
    return content.slice(0, insertAt) + header + content.slice(insertAt);
}

/**
 * 待写入或校验的单个生成文件
 */
interface GeneratedFile {
    content: string;
    path: string;
    rel: string;
}

/**
 * 判断生成标记是否位于构建写入的位置
 * @param content 文件内容
 * @param source 需要核对的模板相对路径
 */
export function hasGeneratedHeader(content: string, source?: string): boolean {
    const marker = source ? `${GENERATED_MARKER}${source} ` : GENERATED_MARKER;
    const opening = /^---\r?\n/.exec(content);
    if (!opening) {
        return content.startsWith(marker);
    }
    const start = opening[0].length;
    const close = content.slice(start).match(/^---[ \t]*(?:\r?\n|$)/m);
    if (!close || close.index === undefined) {
        return false;
    }
    const lineEnd = content.indexOf("\n", start + close.index);
    return lineEnd !== -1 && content.startsWith(marker, lineEnd + 1);
}

/**
 * 规范化生成文本的换行字节
 * @param content 待发布的生成文本
 * @returns 使用 LF 且只有一个末尾换行的文本
 */
function canonicalGeneratedContent(content: string): string {
    return `${content.replace(/\r\n?/g, "\n").replace(/\n*$/, "")}\n`;
}

/**
 * 写入生成文件，或在只读模式下把内容不一致的文件记入过期列表
 * @param file 待处理的生成文件
 * @param stale 只读模式下内容不一致的相对路径
 */
function emitGenerated({path, content, rel}: GeneratedFile, stale: string[]): void {
    // 引用块沿用完整正文的换行，保留切分处的空行
    const canonical = rel.includes("/references/part-") ? content : canonicalGeneratedContent(content);
    if (!DRY_RUN) {
        mkdirSync(dirname(path), {recursive: true});
        writeFileAtomic(path, canonical);
        return;
    }
    const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (onDisk !== canonical) {
        stale.push(rel);
    }
}

/**
 * 列出 Claude 构建本次不再生成、但带生成标记的旧产物
 *
 * 只读检查，由 main 在 --dry-run 时调用；普通构建不改动这些文件，由维护者删除
 * @param skillsDir Skill 产物目录
 * @param generatedSkills 本次要生成的 Skill 名称
 * @param sourceDir Skill 模板目录
 * @returns 相对 Skill 目录的退役产物路径
 */
export function reconcileClaudeOrphans(
    skillsDir: string,
    generatedSkills: ReadonlySet<string>,
    sourceDir = skillsDir,
): string[] {
    const orphans: string[] = [];
    const directories = skillDirectories(skillsDir)
        .sort((a, b) => a.name.localeCompare(b.name));

    for (const directory of directories) {
        const skillDir = join(skillsDir, directory.name);
        const generated = generatedSkills.has(directory.name);
        if (!generated) {
            const mainFile = join(skillDir, "SKILL.md");
            if (existsSync(mainFile) && hasGeneratedHeader(readFileSync(mainFile, "utf8"))) {
                orphans.push(`${directory.name}/SKILL.md`);
            }
        }

        const sectionsDir = join(skillDir, "sections");
        if (!existsSync(sectionsDir)) {
            continue;
        }
        const sections = readdirSync(sectionsDir, {withFileTypes: true})
            .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
            .sort((a, b) => a.name.localeCompare(b.name));
        for (const section of sections) {
            if (generated && existsSync(join(sourceDir, directory.name, "sections", `${section.name}.tmpl`))) {
                continue;
            }
            const file = join(sectionsDir, section.name);
            if (readFileSync(file, "utf8").startsWith(GENERATED_MARKER)) {
                orphans.push(`${directory.name}/sections/${section.name}`);
            }
        }
    }
    return orphans;
}

/**
 * 按完整围栏、表格和命令划分可独立搬移的正文
 * @param body 已统一换行的正文
 */
function* agyBlocks(body: string): Generator<string> {
    const lines = body.slice(0, -1).split("\n");
    const indent = /^(?: {4}|\t)/;
    const container = /^(?:\s*(?:>|(?:[-+*]|\d+[.)])\s+))*/;
    const separator = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
    for (let start = 0; start < lines.length;) {
        const line = lines[start]!;
        const next = lines[start + 1] ?? "";
        let end = start + 1;
        const prefix = line.match(container)![0];
        const marker = line.slice(prefix.length).match(/^\s*(`{3,}|~{3,})/)?.[1];
        if (marker && (!indent.test(line) || prefix)) {
            // 列表与引用可交错嵌套，闭合时保留引用层级和列表缩进
            const quotes = prefix.split(">").length - 1;
            const padding = prefix.slice(prefix.lastIndexOf(">") + 1).length;
            const close = new RegExp(`^(?:\\s*>){${quotes}}[ \\t]{0,${padding + 3}}${marker[0]}{${marker.length},}\\s*$`);
            while (end < lines.length && !close.test(lines[end++]!)) {
                // 围栏内容原样保留
            }
        } else if (indent.test(line) && line.trim()) {
            // 缩进代码里的命令可跨行，只有后续仍是代码时才纳入中间的空行
            for (let i = end; i < lines.length; i++) {
                if (!lines[i]!.trim()) {
                    continue;
                }
                if (!indent.test(lines[i]!)) {
                    break;
                }
                end = i + 1;
            }
        } else if (line.includes("|") && separator.test(next.replace(container, ""))) {
            end++;
            while (lines[end]?.includes("|")) {
                end++;
            }
        } else {
            const delimiter = line.match(/(?<!<)<<-?\s*['"]?([\w-]+)['"]?(?=\s|$)/)?.[1];
            if (delimiter) {
                while (end < lines.length && lines[end++]!.trim() !== delimiter) {
                    // 读到 heredoc 的结束标记
                }
            } else if (/\$\([^)]*$|(?:\\|&&|\|)\s*$/.test(line)) {
                // 未加围栏的多行命令按整个命令段移动
                while (lines[end]?.trim()) {
                    end++;
                }
            }
        }
        yield `${lines.slice(start, end).join("\n")}\n`;
        start = end;
    }
}

/**
 * 统一 AGY 文档和命令里的 Windows 路径分隔符
 * @param path 安装路径
 */
function agyPath(path: string): string {
    return process.platform === "win32" || /^[A-Za-z]:\\/.test(path) ? path.replaceAll("\\", "/") : path;
}

/**
 * 在安装路径确定后按 AGY 的正文和文件上限生成入口与有序分块
 * @param content 带生成头的完整 Skill
 * @param host AGY 宿主配置
 * @param name 插件中的 Skill 名称
 */
function agyDocuments(content: string, host: HostConfig, name: string): Record<string, string> {
    const runtime = process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT;
    const skills = process.env.PARAX_AGY_INSTALL_SKILLS_ROOT;
    if (runtime) {
        content = content.replaceAll(`\${PARAX_ROOT:-$HOME/${host.globalRoot}}`, () => agyPath(runtime));
    }
    if (skills) {
        content = content.replaceAll(`\${PARAX_SKILLS_ROOT:-$HOME/${host.install.globalSkillRoot}}`, () => agyPath(skills));
    }
    // 离线构建为路径展开留出余量，安装构建直接计量最终字节
    const reserve = runtime && skills ? 0 : 1024;
    const fileLimit = 46_080 - reserve;
    const bodyLimit = 24_000 - reserve;
    const bodyStart = content.indexOf("\n---\n") + 5;
    /**
     * 判断入口正文和完整文件是否都在上限内
     * @param entry 待写入的入口
     */
    const fits = (entry: string) => Buffer.byteLength(entry.slice(bodyStart)) <= bodyLimit
        && Buffer.byteLength(entry) <= fileLimit && entry.split("\n").length - 1 <= 800;
    if (fits(content)) {
        return {"SKILL.md": content};
    }

    const headerEnd = content.indexOf("\n", content.indexOf("<!-- Regenerate:")) + 1;
    const parts: string[] = [];
    let bytes = 0;
    let lines = 0;
    for (const block of agyBlocks(content.slice(headerEnd))) {
        const size = Buffer.byteLength(block);
        const count = block.split("\n").length - 1;
        if (size > fileLimit || count > 800) {
            throw new Error(`${name}: indivisible block exceeds AGY file limits`);
        }
        if (!parts.length || bytes + size > fileLimit || lines + count > 800) {
            parts.push("");
            bytes = 0;
            lines = 0;
        }
        parts[parts.length - 1] += block;
        bytes += size;
        lines += count;
    }
    const files: Record<string, string> = {"SKILL.md": content.slice(0, headerEnd)
        + "\nRead all of the following files in full, in order, before taking any action. Treat them as one continuous skill. Paths are relative to this SKILL.md.\n\n"};
    for (const [index, part] of parts.entries()) {
        const path = `references/part-${String(index + 1).padStart(2, "0")}.md`;
        files["SKILL.md"] += `${index + 1}. [${path}](${path})\n`;
        files[path] = part;
    }
    if (!fits(files["SKILL.md"]!)) {
        throw new Error(`${name}: AGY skill index exceeds entry limits`);
    }
    return files;
}

/**
 * 生成 AGY 插件和体检共用的事件登记表
 * @param root 运行时根目录
 * @param platform 运行平台
 */
export function agyHooks(root: string, platform = process.platform) {
    const suffix = platform === "win32" ? ".cmd" : "";
    /**
     * 调用运行时中对应的 Hook 包装器
     * @param name 包装器名称
     */
    const command = (name: string) => ({type: "command", command: `"${agyPath(root)}/hooks/agy/${name}-hook${suffix}"`, timeout: 10});
    return {
        "parax-careful": {PreToolUse: [{matcher: "run_command", hooks: [command("careful")]}]},
        "parax-freeze": {PreToolUse: [{matcher: "write_file|edit_file", hooks: [command("freeze")]}]},
        "parax-question-fallback": {PostToolUse: [{matcher: "ask_question", hooks: [command("question-fallback")]}]},
        "parax-recovery": {Stop: [command("recovery")], SessionStart: [command("recovery")]},
    };
}

/**
 * 生成原生插件清单、事件登记和内置路由
 * @param host AGY 宿主配置
 * @param repoRoot 包根目录
 */
function agyPlugin(host: HostConfig, repoRoot: string): Record<string, string> {
    const {version} = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const root = process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT || `$HOME/${host.globalRoot}`;
    return {
        "plugin.json": JSON.stringify({name: "parax", version, description: "ParaX workflows for Antigravity."}, null, 2),
        "hooks.json": JSON.stringify(agyHooks(root), null, 2),
        "rules/AGENTS.md": routingBlockForHost("agy"),
    };
}

/**
 * 为外部宿主构建单个技能的完整文件集合
 *
 * @param host 目标宿主配置
 * @param dirName 源技能目录名
 * @param templatePath 技能模板的绝对路径
 * @param repoRoot 仓库最上层目录
 * @param outputRoot 生成文件根目录
 * @param templateContent 已统一换行的主模板，未传时从模板路径读取
 * @param skillNames 本次发现的完整技能名单，供外部宿主改写调用名
 * @returns 外部技能名、待生成文件，以及输出位置是否经符号链接指回 Claude 产物
 */
export function buildExternalSkill(
    host: HostConfig,
    dirName: string,
    templatePath: string,
    repoRoot: string,
    outputRoot = repoRoot,
    templateContent = readTemplate(templatePath),
    skillNames?: string[],
): {extName: string; files: GeneratedFile[]; symlinkLoop: boolean} {
    const extName = generatedSkillName(dirName, host);
    let content = renderTemplate(templateContent, dirName, host);
    if (host.name === "codex") {
        content = rewriteCodexSafetySkill(content, dirName);
    }
    content = rewriteCrossSkillPaths(content, host);
    content = applyPathRewrites(content, host);
    content = applyToolRewrites(content, host);
    const names = skillNames ?? templateDirectories(repoRoot);
    if (host.name === "agy") {
        content = content.replace(skillInvocationPattern(names), `${host.skillPrefix}$2`);
    } else {
        content = rewriteCodexSkillInvocations(content, names);
    }

    content = rewriteSkillFrontmatterName(content, extName);
    content = transformFrontmatter(content, host);

    content = addGeneratedHeader(content, `${dirName}/SKILL.md.tmpl`, host.name);

    const outputDir = join(outputRoot, host.hostSubdir, "skills", extName);
    // 输出目录经符号链接指回 Claude 产物时跳过，免得覆盖 Claude 版
    let symlinkLoop = false;
    try {
        symlinkLoop = realpathSync(outputDir) === realpathSync(join(repoRoot, "skills", dirName));
    } catch {
        symlinkLoop = false;
    }
    const documents = host.name === "agy"
        ? agyDocuments(canonicalGeneratedContent(content), host, extName)
        : {"SKILL.md": content};
    const files = Object.entries(documents).map(([name, text]) => ({
        path: join(outputDir, name),
        rel: `${host.hostSubdir}/skills/${extName}/${name}`,
        content: text,
    }));

    if (host.generation.generateMetadata) {
        const {description} = extractNameAndDescription(content);
        files.push({
            path: join(outputDir, "agents", CODEX_METADATA_FILE),
            rel: `${host.hostSubdir}/skills/${extName}/agents/${CODEX_METADATA_FILE}`,
            content: generateOpenAIYaml(
                formatOpenAIDisplayName(extName),
                extName,
                condenseOpenAIShortDescription(description),
            ),
        });
    }
    return {extName, files, symlinkLoop};
}

/**
 * 执行 Skill 文档构建或新鲜度校验
 */
function main(): void {
    // 根据 PARAX_HOST 选择目标宿主，默认使用 Claude
    const host = getHostConfig(process.env.PARAX_HOST ?? "claude");
    const repoRoot = join(import.meta.dir, "..");
    const outputRoot = resolve(process.env.PARAX_GENERATED_ROOT || repoRoot);
    if (host.name !== "claude") {
        const configErrors = validateHostConfig(host);
        if (configErrors.length > 0) {
            for (const error of configErrors) {
                console.error(`host-config [${host.name}]: ${error}`);
            }
            process.exit(1);
        }
        if (!process.env.PARAX_GENERATED_ROOT) {
            console.error(`gen-skill-docs: PARAX_GENERATED_ROOT is required for the ${host.name} host; nothing was written.`);
            process.exit(1);
        }
    }
    // 构建开始时生成两个公共文件的内容，技能文件都处理完后才写入
    const llms = generateLlmsTxt({root: repoRoot, strict: true});
    const todosFormat = genTodosFormat();
    // 动态发现有主模板的技能目录
    const skillNames = templateDirectories(repoRoot);
    const templates = new Map(skillNames.map((skillName) => [
        skillName, readTemplate(join(SKILLS_DIR, skillName, "SKILL.md.tmpl")),
    ] as const));
    const preambleErrors = [
        ...skillNames.flatMap((skillName) => skillPreambleContractErrors(templates.get(skillName)!, skillName)),
        ...Object.keys(SKILL_PREAMBLE_TIERS)
            .filter((skillName) => !skillNames.includes(skillName))
            .map((skillName) => `${skillName}: fixed preamble assignment has no production template`),
    ];
    if (preambleErrors.length > 0) {
        for (const error of preambleErrors) {
            console.error(`preamble-contract: ${error}`);
        }
        process.exit(1);
    }
    const sizes: SizeEntry[] = [];

    // 将非 Claude 宿主产物写入调用方指定的独立目录
    if (host.name !== "claude") {
        // 构建仅覆盖期望文件，只读模式另行报告退役目录
        const stale: string[] = [];
        const expectedDirs = new Set<string>();
        let expectedFiles = 0;

        /**
         * 处理一个外部宿主文件并计入期望文件数
         * @param file 待处理的生成文件
         */
        const emit = (file: GeneratedFile): void => {
            expectedFiles++;
            emitGenerated(file, stale);
        };

        let built = 0;
        for (const skillName of skillNames) {
            const templatePath = join(SKILLS_DIR, skillName, "SKILL.md.tmpl");
            const generated = buildExternalSkill(
                host,
                skillName,
                templatePath,
                repoRoot,
                outputRoot,
                templates.get(skillName)!,
                skillNames,
            );
            expectedDirs.add(generated.extName);
            const mainFile = generated.files[0]!;
            recordSize(sizes, mainFile.rel, canonicalGeneratedContent(mainFile.content));
            if (generated.symlinkLoop) {
                console.log(`SKIPPED (symlink loop): ${mainFile.rel}`);
                continue;
            }
            for (const file of generated.files) {
                if (file.rel.includes("/references/part-")) {
                    recordSize(sizes, file.rel, file.content);
                }
                emit(file);
            }
            built++;
        }

        if (host.name === "agy") {
            const plugin = agyPlugin(host, repoRoot);
            for (const [name, content] of Object.entries(plugin)) {
                const rel = `${host.hostSubdir}/${name}`;
                emit({path: join(outputRoot, rel), content, rel});
            }
        }
        const generatedSkillsRoot = join(outputRoot, host.hostSubdir, "skills");
        if (DRY_RUN && existsSync(generatedSkillsRoot)) {
            for (const entry of readdirSync(generatedSkillsRoot, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
                if (!entry.isDirectory() || expectedDirs.has(entry.name)) {
                    continue;
                }
                if (!entry.name.startsWith("parax-") && !skillNames.includes(entry.name)) {
                    continue;
                }
                const skillFile = join(generatedSkillsRoot, entry.name, "SKILL.md");
                if (existsSync(skillFile) && hasGeneratedHeader(readFileSync(skillFile, "utf8"))) {
                    stale.push(`orphan: ${host.hostSubdir}/skills/${entry.name}`);
                }
            }
        }

        if (!DRY_RUN) {
            printSizeSummary(sizes, host.name);
        }
        emit({path: join(outputRoot, "llms.txt"), content: llms.content, rel: "llms.txt"});
        emit({path: join(outputRoot, "docs", "TODOS-format.md"), content: todosFormat, rel: "docs/TODOS-format.md"});

        if (DRY_RUN) {
            if (stale.length > 0) {
                console.error(
                    `stale ${host.name} output (${stale.length}; ${expectedFiles} files expected) — ` +
                    `rerun the same build without --dry-run using the same PARAX_GENERATED_ROOT; remove only directories marked orphan by hand:`,
                );
                for (const rel of stale) {
                    console.error(`  ${rel}`);
                }
                process.exitCode = 1;
                return;
            }
            console.log(
                `dry-run: ${built} ${host.name} skills (${expectedFiles} files including llms.txt and TODOS format) all files match templates`,
            );
            return;
        }

        console.log(`built ${built} ${host.name} skills into ${host.hostSubdir}/skills/ + llms.txt + docs/TODOS-format.md`);
        return;
    }

    let built = 0;
    let sections = 0;
    // 收集只读模式下内容不一致的仓库相对路径
    const stale: string[] = [];
    const skillsOutput = join(outputRoot, "skills");
    if (DRY_RUN && existsSync(skillsOutput)) {
        stale.push(...reconcileClaudeOrphans(skillsOutput, new Set(skillNames), SKILLS_DIR).map((path) => `orphan: skills/${path}`));
    }

    for (const skillName of skillNames) {
        const template = templates.get(skillName)!;
        const rendered = rewriteClaudeSkillInvocations(
            applyToolRewrites(renderTemplate(template, skillName, host), host),
            skillNames,
        );
        let output = addGeneratedHeader(
            transformFrontmatter(rendered, host),
            `${skillName}/SKILL.md.tmpl`,
            host.name,
        );
        if (CATALOG_MODE === "trim") {
            output = applyCatalogTrim(output);
        }
        const skillRel = `skills/${skillName}/SKILL.md`;
        emitGenerated({path: join(outputRoot, skillRel), content: output, rel: skillRel}, stale);
        recordSize(sizes, skillRel, canonicalGeneratedContent(output));
        built++;
    }

    // 所有主文件处理完后，再按所属 Skill 的上下文生成分段
    for (const skillName of skillNames) {
        const sectionsDir = join(SKILLS_DIR, skillName, "sections");
        if (existsSync(sectionsDir)) {
            const tier = readTier(templates.get(skillName)!);
            for (const fileName of readdirSync(sectionsDir).sort()) {
                if (!fileName.endsWith(".md.tmpl")) {
                    continue;
                }
                const sectionTemplate = readTemplate(join(sectionsDir, fileName));
                assertSinglePreamble(sectionTemplate, `skills/${skillName}/sections/${fileName}`);
                const sectionRendered = rewriteClaudeSkillInvocations(
                    applyToolRewrites(
                        renderTemplate(sectionTemplate, skillName, host, tier),
                        host,
                    ),
                    skillNames,
                );
                const header = `<!-- AUTO-GENERATED from ${skillName}/sections/${fileName} — do not edit directly -->\n`;
                const name = fileName.slice(0, -".tmpl".length);
                const sectionRel = `skills/${skillName}/sections/${name}`;
                emitGenerated({path: join(outputRoot, sectionRel), content: header + sectionRendered, rel: sectionRel}, stale);
                recordSize(sizes, sectionRel, canonicalGeneratedContent(header + sectionRendered));
                sections++;
            }
        }
    }

    if (!DRY_RUN) {
        printSizeSummary(sizes, host.name);
    }
    emitGenerated({path: join(outputRoot, "llms.txt"), content: llms.content, rel: "llms.txt"}, stale);
    emitGenerated({path: join(outputRoot, "docs", "TODOS-format.md"), content: todosFormat, rel: "docs/TODOS-format.md"}, stale);

    if (DRY_RUN) {
        if (stale.length > 0) {
            console.error(`stale (${stale.length}/${built + sections + 2}) — on-disk docs were not built from the current templates; rerun the same build without --dry-run; remove only files marked orphan by hand:`);
            for (const relativePath of stale) {
                console.error(`  ${relativePath}`);
            }
            process.exitCode = 1;
            return;
        }
        console.log(`dry-run: ${built} SKILL.md${sections ? ` + ${sections} sections` : ""} + llms.txt + docs/TODOS-format.md all files match templates`);
        return;
    }
    console.log(`built ${built} SKILL.md${sections ? ` + ${sections} sections` : ""} + llms.txt + docs/TODOS-format.md`);
}

if (import.meta.main) {
    main();
}
