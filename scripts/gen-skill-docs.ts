#!/usr/bin/env bun
/**
 * @fileoverview 渲染技能模板并为各宿主生成技能文档
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync} from "node:fs";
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
    rewritePluginSkillInvocations,
    rewriteSkillFrontmatterName,
    transformFrontmatter,
} from "./host-docs.ts";
import {ALL_MODEL_NAMES, resolveModel, type Model} from "./models.ts";
import {genTodosFormat} from "./resolvers/gen-todos-policy.ts";
import {RESOLVERS, type BuildContext} from "./resolvers";

// 控制构建仅校验产物新鲜度而不写盘
const DRY_RUN = process.argv.includes("--dry-run");

// 读取可选的模型族参数
const MODEL_ARG = process.argv.find((argument) => argument.startsWith("--model"));
// 解析显式指定的模型族，未指定时由宿主配置决定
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

// 定位技能模板根目录
const SKILLS_DIR = join(import.meta.dir, "..", "skills");

// 限制递归占位符解析的最大轮数
const MAX_PASSES = 6;

// 固定每个生产 Skill 使用的前言层级
export const SKILL_PREAMBLE_TIERS = {
    autoplan: 2,
    bdd: null,
    careful: null,
    checklists: null,
    codegraph: 2,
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
    "plan-case": 2,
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
    // 保留宿主中立的运行时根，由安装和宿主改写阶段分别固化
    const runtimeRootVar = "${PARAX_ROOT}";
    const context: BuildContext = {
        skillName,
        tier,
        runtimeRootVar,
        binDir: `${runtimeRootVar}/bin/`,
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
    return applyToolRewrites(output, host);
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
 * 清理 Claude 构建中失去模板来源的已生成文档
 *
 * 在 Skill 文档构建阶段由 main 调用，只处理带所有权标记的 SKILL.md 和 section
 * @param skillsDir Skill 源目录
 * @param dryRun 是否只报告而不删除
 * @returns 相对 Skill 目录的孤立产物路径
 */
export function reconcileClaudeOrphans(
    skillsDir: string,
    dryRun: boolean,
): string[] {
    if (!existsSync(skillsDir)) {
        return [];
    }
    const orphans: string[] = [];
    const directories = readdirSync(skillsDir, {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name));

    /**
     * 记录并按模式移除单个孤立产物
     * @param path 产物绝对路径
     * @param relativePath 相对 Skill 目录的路径
     */
    const reconcile = (path: string, relativePath: string): void => {
        const owned = existsSync(path)
            && hasGeneratedHeader(readFileSync(path, "utf8"));
        if (!owned) {
            return;
        }
        orphans.push(relativePath);
        if (!dryRun) {
            rmSync(path, {force: true});
        }
    };

    for (const directory of directories) {
        const skillDir = join(skillsDir, directory.name);
        const skillOutput = join(skillDir, "SKILL.md");
        if (!existsSync(join(skillDir, "SKILL.md.tmpl"))) {
            reconcile(skillOutput, `${directory.name}/SKILL.md`);
        }

        const sectionsDir = join(skillDir, "sections");
        if (!existsSync(sectionsDir)) {
            continue;
        }
        const sections = readdirSync(sectionsDir, {withFileTypes: true})
            .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
            .sort((a, b) => a.name.localeCompare(b.name));
        for (const section of sections) {
            if (existsSync(join(sectionsDir, `${section.name}.tmpl`))) {
                continue;
            }
            reconcile(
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
 * @param repoRoot 仓库根目录
 * @param outputRoot 生成文件根目录
 * @returns 外部技能名及其待生成文件
 */
export function buildExternalSkill(
    host: HostConfig,
    dirName: string,
    templatePath: string,
    repoRoot: string,
    outputRoot = repoRoot,
): {extName: string; files: GeneratedFile[]} {
    const extName = generatedSkillName(dirName, host);
    const templateContent = readFileSync(templatePath, "utf8");
    let content = renderTemplate(templateContent, dirName, host);
    if (host.name === "codex") {
        content = rewriteCodexSafetySkill(content, dirName);
    }
    content = rewriteCrossSkillPaths(content, host);
    content = applyPathRewrites(content, host);
    const skillNames = readdirSync(join(repoRoot, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .filter((entry) => existsSync(join(repoRoot, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name);
    if (host.name === "codex") {
        content = rewriteCodexSkillInvocations(content, skillNames);
    } else if (host.install.plugin) {
        content = rewritePluginSkillInvocations(
            content,
            skillNames,
            host.install.plugin.name,
        );
    }

    content = rewriteSkillFrontmatterName(content, extName);
    content = transformFrontmatter(content, host);

    content = addGeneratedHeader(content, `${dirName}/SKILL.md.tmpl`, host.name);

    const outputDir = join(outputRoot, host.hostSubdir, "skills", extName);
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
    return {extName, files};
}

/**
 * 执行 Skill 文档构建或新鲜度校验
 */
function main(): void {
    // 根据 PARAX_HOST 选择目标宿主，默认使用 Claude
    const host = getHostConfig(process.env.PARAX_HOST ?? "claude");
    const repoRoot = join(import.meta.dir, "..");
    const outputRoot = resolve(process.env.PARAX_GENERATED_ROOT ?? repoRoot);
    // 始终从原始模板生成宿主中立的 llms.txt
    const llms = generateLlmsTxt({root: repoRoot, strict: true});
    const todosFormat = genTodosFormat();
    // 动态发现包含模板的非隐藏技能目录
    const skippedDirectories = new Set(["node_modules", ".git", "dist"]);
    const directories = readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((directory) => (
            directory.isDirectory()
            && !directory.name.startsWith(".")
            && !skippedDirectories.has(directory.name)
        ));
    const skillNames = directories
        .filter((directory) => existsSync(join(SKILLS_DIR, directory.name, "SKILL.md.tmpl")))
        .map((directory) => directory.name);
    const preambleErrors = [
        ...skillNames.flatMap((skillName) => skillPreambleContractErrors(
            readFileSync(join(SKILLS_DIR, skillName, "SKILL.md.tmpl"), "utf8"),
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

    // 将非 Claude 宿主产物写入独立目录
    if (host.name !== "claude") {
        // 先校验生成目录，防止宿主路径越出仓库
        const configErrors = validateHostConfig(host);
        if (configErrors.length > 0) {
            for (const error of configErrors) {
                console.error(`host-config [${host.name}]: ${error}`);
            }
            process.exit(1);
        }
        // 构建仅覆盖期望文件，只读模式另行报告孤立技能目录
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

        emit({path: join(outputRoot, "llms.txt"), content: llms.content, rel: "llms.txt"});
        emit({path: join(outputRoot, "docs", "TODOS-format.md"), content: todosFormat, rel: "docs/TODOS-format.md"});

        let built = 0;
        for (const directory of directories) {
            const templatePath = join(SKILLS_DIR, directory.name, "SKILL.md.tmpl");
            if (!existsSync(templatePath)) {
                continue;
            }
            if (
                host.generation.includeSkills?.length
                && !host.generation.includeSkills.includes(directory.name)
            ) {
                continue;
            }
            if (host.generation.skipSkills?.includes(directory.name)) {
                continue;
            }
            const generated = buildExternalSkill(
                host,
                directory.name,
                templatePath,
                repoRoot,
                outputRoot,
            );
            expectedDirs.add(generated.extName);
            for (const file of generated.files) {
                emit(file);
            }
            built++;
        }

        const generatedSkillsRoot = join(outputRoot, host.hostSubdir, "skills");
        if (existsSync(generatedSkillsRoot)) {
            for (const entry of readdirSync(generatedSkillsRoot, {withFileTypes: true})) {
                if (!entry.isDirectory() || expectedDirs.has(entry.name)) {
                    continue;
                }
                const skillFile = join(generatedSkillsRoot, entry.name, "SKILL.md");
                const generated = existsSync(skillFile)
                    && hasGeneratedHeader(readFileSync(skillFile, "utf8"));
                if (
                    generated
                    && (
                        entry.name.startsWith("parax-")
                        || skillNames.includes(entry.name)
                    )
                ) {
                    if (DRY_RUN) {
                        stale.push(`orphan: ${host.hostSubdir}/skills/${entry.name}`);
                    } else {
                        rmSync(join(generatedSkillsRoot, entry.name), {recursive: true, force: true});
                    }
                }
            }
        }

        if (DRY_RUN) {
            if (stale.length > 0) {
                console.error(
                    `stale ${host.name} output (${stale.length}; ${expectedFiles} files expected) — ` +
                    `run PARAX_HOST=${host.name} bun run build after resolving orphan directories:`,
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
    const claudeOrphans = reconcileClaudeOrphans(SKILLS_DIR, DRY_RUN);
    if (DRY_RUN) {
        stale.push(...claudeOrphans.map((path) => `orphan: skills/${path}`));
    }

    /**
     * 写入 Claude 宿主文件，或在只读模式下记录过期产物
     *
     * @param path 产物绝对路径
     * @param content 期望写入的内容
     * @param relativePath 产物相对仓库根目录的路径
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

    emit(join(repoRoot, "llms.txt"), llms.content, "llms.txt");
    emit(join(repoRoot, "docs", "TODOS-format.md"), todosFormat, "docs/TODOS-format.md");

    for (const directory of directories) {
        const templatePath = join(SKILLS_DIR, directory.name, "SKILL.md.tmpl");
        if (!existsSync(templatePath)) {
            continue;
        }
        const template = readFileSync(templatePath, "utf8");
        const rendered = rewriteClaudeSkillInvocations(
            renderTemplate(template, directory.name, host),
            skillNames,
        );
        const output = addGeneratedHeader(
            transformFrontmatter(rendered, host),
            `${directory.name}/SKILL.md.tmpl`,
            host.name,
        );
        emit(
            join(SKILLS_DIR, directory.name, "SKILL.md"),
            output,
            `skills/${directory.name}/SKILL.md`,
        );
        built++;
        // 为 Claude 生成独立分段，其他宿主已内联相同内容
        const sectionsDir = join(SKILLS_DIR, directory.name, "sections");
        if (existsSync(sectionsDir)) {
            for (const fileName of readdirSync(sectionsDir)) {
                if (!fileName.endsWith(".md.tmpl")) {
                    continue;
                }
                const rendered = rewriteClaudeSkillInvocations(
                    renderTemplate(
                        readFileSync(join(sectionsDir, fileName), "utf8"),
                        directory.name,
                        host,
                        readTier(template),
                    ),
                    skillNames,
                );
                const header = `<!-- AUTO-GENERATED from ${directory.name}/sections/${fileName} — do not edit directly -->\n`;
                const name = fileName.slice(0, -".tmpl".length);
                emit(
                    join(sectionsDir, name),
                    header + rendered,
                    `skills/${directory.name}/sections/${name}`,
                );
                sections++;
            }
        }
    }

    if (DRY_RUN) {
        if (stale.length > 0) {
            console.error(`stale (${stale.length}/${built + sections + 2}) — on-disk docs were not built from the current templates; run bun run build:`);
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
