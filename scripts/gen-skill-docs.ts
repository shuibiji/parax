#!/usr/bin/env bun
/**
 * @fileoverview 渲染技能模板并为各宿主生成技能文档
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, type Dirent} from "node:fs";
import {dirname, join, resolve} from "node:path";

import {getHostConfig} from "../hosts";
import {writeFileAtomic} from "../lib/file-transaction.ts";
import {generateLlmsTxt} from "./gen-llms-txt.ts";
import {validateHostConfig, type HostConfig} from "./host-config.ts";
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
    transformFrontmatter,
} from "./host-docs.ts";
import {ALL_MODEL_NAMES, resolveModel, type Model} from "./models.ts";
import {genTodosFormat} from "./resolvers/gen-todos-policy.ts";
import {RESOLVERS, type BuildContext, type ExplainLevel} from "./resolvers";

// 控制构建仅校验产物新鲜度而不写盘
const DRY_RUN = process.argv.includes("--dry-run");

// 读取可选的模型类别参数
const MODEL_ARG = process.argv.find((argument) => argument.startsWith("--model"));
// 解析显式指定的模型类别，未指定时用宿主配置的默认值
const MODEL_OVERRIDE: Model | null = (() => {
    if (!MODEL_ARG) {
        return null;
    }
    const value = MODEL_ARG.includes("=")
        ? MODEL_ARG.split("=")[1]
        : process.argv[process.argv.indexOf(MODEL_ARG) + 1];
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

// 读取可选的简洁模式参数
const EXPLAIN_ARG = process.argv.find((argument) => argument.startsWith("--explain-level"));
// 构建时的简洁模式，没有指定时为 default
const EXPLAIN_LEVEL: ExplainLevel = (() => {
    if (!EXPLAIN_ARG) {
        return "default";
    }
    const value = EXPLAIN_ARG.includes("=")
        ? EXPLAIN_ARG.split("=")[1]
        : process.argv[process.argv.indexOf(EXPLAIN_ARG) + 1];
    if (value !== "default" && value !== "terse") {
        console.error("gen-skill-docs: --explain-level requires default or terse.");
        process.exit(1);
    }
    return value;
})();

// 读取可选的简介裁短参数
const CATALOG_ARG = process.argv.find((argument) => argument.startsWith("--catalog-mode"));
// Claude 产物的简介处理方式，没有指定时为 trim
const CATALOG_MODE: "trim" | "full" = (() => {
    if (!CATALOG_ARG) {
        return "trim";
    }
    const value = CATALOG_ARG.includes("=")
        ? CATALOG_ARG.split("=")[1]
        : process.argv[process.argv.indexOf(CATALOG_ARG) + 1];
    if (value !== "trim" && value !== "full") {
        console.error("gen-skill-docs: --catalog-mode requires trim or full.");
        process.exit(1);
    }
    return value;
})();

// 定位技能模板根目录
const SKILLS_DIR = join(import.meta.dir, "..", "skills");

// 不当作技能目录的目录名，以 . 开头的目录同样跳过
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "dist"]);

// 单个 SKILL.md 超过这个字节数时打印体积提醒
const SKILL_SIZE_WARNING_BYTES = 160_000;

// 限制递归占位符解析的最大轮数
const MAX_PASSES = 6;

// 固定每个生产 Skill 使用的前言层级
export const SKILL_PREAMBLE_TIERS = {
    autoplan: 2,
    bdd: null,
    careful: null,
    checklists: null,
    codex: 2,
    "context-restore": null,
    "context-save": null,
    "design-consultation": 2,
    "design-html": 2,
    "design-review": 2,
    "design-shotgun": 2,
    freeze: null,
    implement: 2,
    learn: 1,
    plan: 2,
    "plan-case-review": 2,
    "plan-design-review": 2,
    "plan-eng-review": 2,
    "plan-review": 2,
    "plan-tune": 2,
    qa: 2,
    "qa-only": 2,
    review: 2,
    ship: 2,
    tdd: null,
    unfreeze: null,
    upgrade: 1,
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
 * @returns 已解析占位符并应用宿主工具名改写的文本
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
        explainLevel: EXPLAIN_LEVEL,
        model: MODEL_OVERRIDE ?? host.defaultModel,
        hostName: host.name,
    };
    const suppressed = new Set(host.suppressedResolvers ?? []);
    /**
     * 对输入文本执行一轮占位符替换
     *
     * @param input 当前待解析的文本
     * @returns 完成本轮替换的文本
     */
    const onePass = (input: string): string => input.replace(
        /\{\{(\w+)(?::([\w-]+))?\}\}/g,
        (_match, name: string, arg: string | undefined) => {
            if (suppressed.has(name)) {
                return "";
            }
            // 只查询注册表自有属性，防止原型链名称被当作合法占位符
            const resolve = Object.prototype.hasOwnProperty.call(RESOLVERS, name)
                ? RESOLVERS[name]
                : undefined;
            if (!resolve) {
                throw new Error(
                    `unknown placeholder {{${name}${arg ? `:${arg}` : ""}}} in skill "${skillName}"`,
                );
            }
            return resolve(context, arg);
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
        const named = output.match(/\{\{(\w+)\}\}/g);
        throw new Error(
            `unresolved placeholders in skill "${skillName}": ${named ? named.join(", ") : "(malformed {{ braces)"}`,
        );
    }
    return output;
}

/**
 * 列出 Skill 源目录下当作技能目录的子目录
 * @param skillsDir Skill 源目录
 * @returns 跳过以 . 开头的目录和 node_modules、.git、dist 后的子目录
 */
function skillDirectories(skillsDir: string): Dirent[] {
    return readdirSync(skillsDir, {withFileTypes: true})
        .filter((entry) => (
            entry.isDirectory()
            && !entry.name.startsWith(".")
            && !SKIPPED_DIRECTORIES.has(entry.name)
        ));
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
 * 按宿主配置的生成名单筛选本次要生成的 Skill
 * @param skillNames 有主模板的 Skill 名称
 * @param host 目标宿主配置
 * @returns 本次要生成的 Skill 名称
 */
function selectGeneratedSkills(skillNames: readonly string[], host: HostConfig): string[] {
    const include = host.generation.includeSkills ?? [];
    const skip = host.generation.skipSkills ?? [];
    return skillNames
        .filter((skillName) => include.length === 0 || include.includes(skillName))
        .filter((skillName) => !skip.includes(skillName));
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
        || /^[\s>|&*!%@`"'#,\[\]{}?-]/.test(value);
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
    const frontmatterEnd = content.indexOf("\n---", 4);
    if (frontmatterEnd === -1) {
        return content;
    }
    const frontmatter = content.slice(4, frontmatterEnd);
    // 多行块可以用空行分段，空行后面要接着缩进的正文
    const block = frontmatter.match(/^description:\s*\|\s*\n((?:[ \t]{2,}.*(?:\n|$)|[ \t]*\n(?=(?:[ \t]*\n)*[ \t]{2,}\S))+)/m);
    const inline = block ? null : frontmatter.match(/^description:\s+(.+)$/m);
    const match = block ?? inline;
    if (!match) {
        return content;
    }
    const description = block
        ? block[1]!.split("\n").map((line) => line.replace(/^[ \t]{2}/, "")).join("\n").trim()
        : inline![1]!.trim();
    if (description.length < 120) {
        return content;
    }
    const parts = splitCatalogDescription(description);
    if (parts.lead.length >= description.length - 20) {
        return content;
    }
    const descriptionLine = `description: ${toYamlInlineScalar(parts.lead)}${block ? "\n" : ""}`;
    const nextFrontmatter = frontmatter.replace(match[0], () => descriptionLine);
    let next = `---\n${nextFrontmatter}${content.slice(frontmatterEnd)}`;
    const bodyStart = next.indexOf("\n---\n") + 5;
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
    entries.push({rel: relativePath, lines: content.split("\n").length, tokens: Math.round(content.length / 4)});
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
    const match = template.match(/^preamble-tier:[ \t]*([^\r\n]*)/m);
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

// 标记生成来源并提示不要直接编辑产物
const GENERATED_HEADER = "<!-- AUTO-GENERATED from {{SOURCE}} — do not edit directly -->\n<!-- Regenerate: PARAX_HOST=<host> bun run build -->\n";

/**
 * 将生成来源提示插入 frontmatter 之后
 *
 * @param content 已生成的文档内容
 * @param source 源模板的相对路径
 * @param host 目标宿主名
 * @returns 带生成来源提示的文档内容
 */
function addGeneratedHeader(content: string, source: string, host: string): string {
    const header = GENERATED_HEADER.replace("{{SOURCE}}", source).replace("<host>", host);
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

// 已生成 Markdown 的所有权标记
const GENERATED_MARKER = "<!-- AUTO-GENERATED from ";

/**
 * 判断生成标记是否位于构建写入的位置
 * @param content 文件内容
 */
function hasGeneratedHeader(content: string): boolean {
    if (!content.startsWith("---\n")) {
        return content.startsWith(GENERATED_MARKER);
    }
    const close = content.slice(4).match(/^---[ \t]*(?:\r?\n|$)/m);
    if (!close || close.index === undefined) {
        return false;
    }
    const lineEnd = content.indexOf("\n", 4 + close.index);
    return lineEnd !== -1 && content.startsWith(GENERATED_MARKER, lineEnd + 1);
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
 * 列出 Claude 构建本次不再生成、但带生成标记的旧产物
 *
 * 只读检查，由 main 在 --dry-run 时调用；普通构建不改动这些文件，由维护者删除
 * @param skillsDir Skill 源目录
 * @param generatedSkills 本次要生成的 Skill 名称
 * @returns 相对 Skill 目录的退役产物路径
 */
export function reconcileClaudeOrphans(
    skillsDir: string,
    generatedSkills: ReadonlySet<string>,
): string[] {
    if (!existsSync(skillsDir)) {
        return [];
    }
    const orphans: string[] = [];
    const directories = skillDirectories(skillsDir)
        .sort((a, b) => a.name.localeCompare(b.name));

    /**
     * 带生成标记的文件记为退役产物
     * @param path 产物绝对路径
     * @param relativePath 相对 Skill 目录的路径
     */
    const report = (path: string, relativePath: string): void => {
        if (existsSync(path) && hasGeneratedHeader(readFileSync(path, "utf8"))) {
            orphans.push(relativePath);
        }
    };

    for (const directory of directories) {
        const skillDir = join(skillsDir, directory.name);
        const generated = generatedSkills.has(directory.name)
            && existsSync(join(skillDir, "SKILL.md.tmpl"));
        if (!generated) {
            report(join(skillDir, "SKILL.md"), `${directory.name}/SKILL.md`);
        }

        const sectionsDir = join(skillDir, "sections");
        if (!existsSync(sectionsDir)) {
            continue;
        }
        const sections = readdirSync(sectionsDir, {withFileTypes: true})
            .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
            .sort((a, b) => a.name.localeCompare(b.name));
        for (const section of sections) {
            if (generated && existsSync(join(sectionsDir, `${section.name}.tmpl`))) {
                continue;
            }
            report(
                join(sectionsDir, section.name),
                `${directory.name}/sections/${section.name}`,
            );
        }
    }
    return orphans;
}

/**
 * 为外部宿主构建单个技能的完整文件集合
 *
 * @param host 目标宿主配置
 * @param dirName 源技能目录名
 * @param templatePath 技能模板的绝对路径
 * @param repoRoot 仓库最上层目录
 * @param outputRoot 生成文件根目录
 * @returns 外部技能名、待生成文件，以及输出位置是否经符号链接指回 Claude 产物
 */
export function buildExternalSkill(
    host: HostConfig,
    dirName: string,
    templatePath: string,
    repoRoot: string,
    outputRoot = repoRoot,
): {extName: string; files: GeneratedFile[]; symlinkLoop: boolean} {
    const extName = generatedSkillName(dirName, host);
    const templateContent = readTemplate(templatePath);
    let content = renderTemplate(templateContent, dirName, host);
    if (host.name === "codex") {
        content = rewriteCodexSafetySkill(content, dirName);
    }
    content = rewriteCrossSkillPaths(content, host);
    content = applyPathRewrites(content, host);
    content = applyToolRewrites(content, host);
    const skillNames = readdirSync(join(repoRoot, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .filter((entry) => existsSync(join(repoRoot, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name);
    if (host.name === "codex") {
        content = rewriteCodexSkillInvocations(content, skillNames);
    }

    content = rewriteSkillFrontmatterName(content, extName);
    content = transformFrontmatter(content, host);

    content = addGeneratedHeader(content, `${dirName}/SKILL.md.tmpl`, host.name);

    const outputDir = join(outputRoot, host.hostSubdir, "skills", extName);
    // 输出目录经符号链接指回 Claude 产物时跳过，免得覆盖 Claude 版
    let symlinkLoop = false;
    try {
        symlinkLoop = join(realpathSync(outputDir), "SKILL.md")
            === realpathSync(join(repoRoot, "skills", dirName, "SKILL.md"));
    } catch {
        symlinkLoop = false;
    }
    const files: GeneratedFile[] = [{
        path: join(outputDir, "SKILL.md"),
        rel: `${host.hostSubdir}/skills/${extName}/SKILL.md`,
        content,
    }];

    if (host.generation.generateMetadata) {
        const {description} = extractNameAndDescription(content);
        files.push({
            path: join(outputDir, "agents", "openai.yaml"),
            rel: `${host.hostSubdir}/skills/${extName}/agents/openai.yaml`,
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
    // 构建开始时生成两个公共文件的内容，技能文件都处理完后才写入
    const llms = generateLlmsTxt({root: repoRoot, strict: true});
    const todosFormat = genTodosFormat();
    // 动态发现技能目录
    const directories = skillDirectories(SKILLS_DIR);
    const skillNames = directories
        .filter((directory) => existsSync(join(SKILLS_DIR, directory.name, "SKILL.md.tmpl")))
        .map((directory) => directory.name);
    const preambleErrors = [
        ...skillNames.flatMap((skillName) => skillPreambleContractErrors(
            readTemplate(join(SKILLS_DIR, skillName, "SKILL.md.tmpl")),
            skillName,
        )),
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
    // 按宿主配置的生成名单确定本次要生成的 Skill
    const generatedSkills = new Set(selectGeneratedSkills(skillNames, host));
    const sizes: SizeEntry[] = [];

    // 将非 Claude 宿主产物写入调用方指定的独立目录
    if (host.name !== "claude") {
        // 先校验生成目录，防止宿主路径越出仓库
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
        const outputRoot = resolve(process.env.PARAX_GENERATED_ROOT);
        // 构建仅覆盖期望文件，只读模式另行报告退役目录
        const stale: string[] = [];
        const expectedDirs = new Set<string>();
        let expectedFiles = 0;

        /**
         * 写入外部宿主文件，或在只读模式下记录过期产物
         *
         * @param file 待处理的生成文件
         */
        const emit = ({
            path,
            content,
            rel: relativePath,
        }: GeneratedFile): void => {
            expectedFiles++;
            const canonical = canonicalGeneratedContent(content);
            if (!DRY_RUN) {
                mkdirSync(dirname(path), {recursive: true});
                writeFileAtomic(path, canonical);
                return;
            }
            const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
            if (onDisk !== canonical) {
                stale.push(relativePath);
            }
        };

        let built = 0;
        for (const directory of directories) {
            if (!generatedSkills.has(directory.name)) {
                continue;
            }
            const templatePath = join(SKILLS_DIR, directory.name, "SKILL.md.tmpl");
            const generated = buildExternalSkill(
                host,
                directory.name,
                templatePath,
                repoRoot,
                outputRoot,
            );
            expectedDirs.add(generated.extName);
            const main = generated.files[0]!;
            recordSize(sizes, main.rel, canonicalGeneratedContent(main.content));
            if (generated.symlinkLoop) {
                console.log(`SKIPPED (symlink loop): ${main.rel}`);
            } else {
                for (const file of generated.files) {
                    emit(file);
                }
            }
            built++;
        }

        const generatedSkillsRoot = join(outputRoot, host.hostSubdir, "skills");
        if (DRY_RUN && existsSync(generatedSkillsRoot)) {
            for (const entry of readdirSync(generatedSkillsRoot, {withFileTypes: true})) {
                if (!entry.isDirectory() || expectedDirs.has(entry.name)) {
                    continue;
                }
                const skillFile = join(generatedSkillsRoot, entry.name, "SKILL.md");
                const owned = existsSync(skillFile)
                    && hasGeneratedHeader(readFileSync(skillFile, "utf8"));
                if (owned && (entry.name.startsWith("parax-") || skillNames.includes(entry.name))) {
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
                    `run PARAX_HOST=${host.name} bun run build and remove retired directories by hand:`,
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
    if (DRY_RUN) {
        stale.push(...reconcileClaudeOrphans(SKILLS_DIR, generatedSkills).map((path) => `orphan: skills/${path}`));
    }

    /**
     * 写入 Claude 宿主文件，或在只读模式下记录过期产物
     *
     * @param path 产物绝对路径
     * @param content 期望写入的内容
     * @param relativePath 产物相对仓库最上层目录的路径
     */
    const emit = (path: string, content: string, relativePath: string): void => {
        const canonical = canonicalGeneratedContent(content);
        if (!DRY_RUN) {
            mkdirSync(dirname(path), {recursive: true});
            writeFileAtomic(path, canonical);
            return;
        }
        const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
        if (onDisk !== canonical) {
            stale.push(relativePath);
        }
    };

    for (const directory of directories) {
        if (!generatedSkills.has(directory.name)) {
            continue;
        }
        const template = readTemplate(join(SKILLS_DIR, directory.name, "SKILL.md.tmpl"));
        const rendered = rewriteClaudeSkillInvocations(
            applyToolRewrites(renderTemplate(template, directory.name, host), host),
            skillNames,
        );
        let output = addGeneratedHeader(
            transformFrontmatter(rendered, host),
            `${directory.name}/SKILL.md.tmpl`,
            host.name,
        );
        if (CATALOG_MODE === "trim") {
            output = applyCatalogTrim(output);
        }
        const skillRel = `skills/${directory.name}/SKILL.md`;
        emit(join(SKILLS_DIR, directory.name, "SKILL.md"), output, skillRel);
        recordSize(sizes, skillRel, canonicalGeneratedContent(output));
        built++;
        // 为 Claude 生成独立分段，其他宿主已内联相同内容
        const sectionsDir = join(SKILLS_DIR, directory.name, "sections");
        if (existsSync(sectionsDir)) {
            for (const fileName of readdirSync(sectionsDir)) {
                if (!fileName.endsWith(".md.tmpl")) {
                    continue;
                }
                const sectionTemplate = readFileSync(join(sectionsDir, fileName), "utf8");
                assertSinglePreamble(sectionTemplate, `skills/${directory.name}/sections/${fileName}`);
                const sectionRendered = rewriteClaudeSkillInvocations(
                    applyToolRewrites(
                        renderTemplate(sectionTemplate, directory.name, host, readTier(template)),
                        host,
                    ),
                    skillNames,
                );
                const header = `<!-- AUTO-GENERATED from ${directory.name}/sections/${fileName} — do not edit directly -->\n`;
                const name = fileName.slice(0, -".tmpl".length);
                const sectionRel = `skills/${directory.name}/sections/${name}`;
                emit(join(sectionsDir, name), header + sectionRendered, sectionRel);
                recordSize(sizes, sectionRel, canonicalGeneratedContent(header + sectionRendered));
                sections++;
            }
        }
    }

    if (!DRY_RUN) {
        printSizeSummary(sizes, host.name);
    }
    emit(join(repoRoot, "llms.txt"), llms.content, "llms.txt");
    emit(join(repoRoot, "docs", "TODOS-format.md"), todosFormat, "docs/TODOS-format.md");

    if (DRY_RUN) {
        if (stale.length > 0) {
            console.error(`stale (${stale.length}/${built + sections + 2}) — on-disk docs were not built from the current templates; run bun run build and remove retired files by hand:`);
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
