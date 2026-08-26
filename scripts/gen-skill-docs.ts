#!/usr/bin/env bun
/**
 * @fileoverview 渲染技能模板并为各宿主生成技能文档。
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import {validateHostConfig, type HostConfig} from "./host-config.ts";
import {
    applyPathRewrites,
    rewriteCrossSkillPaths,
    rewriteClaudeSkillInvocations,
    rewritePluginSkillInvocations,
    extractHookSafetyProse,
    generatedSkillName,
    extractNameAndDescription,
    condenseOpenAIShortDescription,
    generateOpenAIYaml,
    transformFrontmatter,
} from "./host-docs.ts";
import {RESOLVERS, type BuildContext} from "./resolvers/index.ts";
import {ALL_MODEL_NAMES, resolveModel} from "./models.ts";
import {generateLlmsTxt} from "./gen-llms-txt.ts";
import {genTodosFormat} from "./resolvers/gen-todos-policy.ts";

// 控制构建仅校验产物新鲜度而不写盘。
const DRY_RUN = process.argv.includes("--dry-run");

// 读取可选的模型族参数。
const MODEL_ARG = process.argv.find(a => a.startsWith('--model'));
// 解析技能文档应使用的模型族。
const MODEL_VALUE: string = (() => {
  if (!MODEL_ARG) {
    return 'claude';
  }
  const val = MODEL_ARG.includes('=') ? MODEL_ARG.split('=')[1] : process.argv[process.argv.indexOf(MODEL_ARG) + 1];
  if (!val || val.startsWith('-')) {
    console.error(`gen-skill-docs: --model requires a value. Use ${ALL_MODEL_NAMES.join(', ')} or a family variant.`);
    process.exit(1);
  }
  const resolved = resolveModel(val);
  if (!resolved) {
    console.error(`gen-skill-docs: unknown model '${val}'. Use ${ALL_MODEL_NAMES.join(', ')} or a family variant.`);
    process.exit(1);
  }
  return resolved;
})();

// 定位技能模板根目录。
const SKILLS_DIR = join(import.meta.dir, "..", "skills");

// 限制递归占位符解析的最大轮数。
const MAX_PASSES = 6;

/**
 * 将单个技能模板渲染为指定宿主的最终内容
 *
 * @param tmpl 技能模板文本。
 * @param skillName 技能目录名，用于构建上下文和错误定位。
 * @param host 目标宿主配置。
 * @returns 已解析占位符并应用宿主工具名改写的文本。
 */
export function renderTemplate(
    tmpl: string,
    skillName: string,
    host: HostConfig = getHostConfig("claude"),
): string {
    // 构建产物必须可搬迁：技能只写宿主中立的 PARAX_ROOT；setup 再把 Claude
    // 产物固化为 npm 自管运行时根，其他宿主由 host.pathRewrites 改成自己的默认值。
    const runtimeRootVar = "${PARAX_ROOT}";
    const ctx: BuildContext = {
        skillName,
        tier: readTier(tmpl),
        runtimeRootVar,
        binDir: `${runtimeRootVar}/bin/`,
        model: MODEL_VALUE,
        hostName: host.name,
    };
    const suppressed = new Set(host.suppressedResolvers ?? []);
    /**
     * 对输入文本执行一轮占位符替换
     *
     * @param input 当前待解析的文本。
     * @returns 完成本轮替换的文本。
     */
    const onePass = (input: string): string =>
        input.replace(/\{\{(\w+)(?::([\w-]+))?\}\}/g, (_match, name: string, arg: string | undefined) => {
            if (suppressed.has(name)) {
                return "";
            }
            // 只查询注册表自有属性，防止原型链名称被当作合法占位符。
            const resolve = Object.prototype.hasOwnProperty.call(RESOLVERS, name) ? RESOLVERS[name] : undefined;
            if (!resolve) {
                throw new Error(`unknown placeholder {{${name}${arg ? `:${arg}` : ""}}} in skill "${skillName}"`);
            }
            return resolve(ctx, arg);
        });

    let out = tmpl;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        const next = onePass(out);
        if (next === out) {
            break;
        }
        out = next;
    }
    if (out.includes("{{")) {
        const named = out.match(/\{\{(\w+)\}\}/g);
        throw new Error(`unresolved placeholders in skill "${skillName}": ${named ? named.join(", ") : "(malformed {{ braces)"}`);
    }
    return applyToolRewrites(out, host);
}

/**
 * 读取模板 frontmatter 中的前言层级
 *
 * @param tmpl 技能模板文本。
 * @returns 声明的层级，未声明时返回 null。
 */
function readTier(tmpl: string): number | null {
    const m = tmpl.match(/^preamble-tier:\s*(\d+)/m);
    return m ? Number(m[1]) : null;
}

/**
 * 按宿主配置改写文本中的工具名
 *
 * @param text 已渲染的技能文本。
 * @param host 目标宿主配置。
 * @returns 应用工具名映射后的文本。
 */
function applyToolRewrites(text: string, host: HostConfig): string {
    let out = text;
    for (const [from, to] of Object.entries(host.toolRewrites ?? {})) {
        out = out.split(from).join(to);
    }
    return out;
}

// 标记生成来源并提示不要直接编辑产物。
const GENERATED_HEADER = "<!-- AUTO-GENERATED from {{SOURCE}} — do not edit directly -->\n<!-- Regenerate: PARAX_HOST=<host> bun run build -->\n";

/**
 * 将生成来源提示插入 frontmatter 之后
 *
 * @param content 已生成的文档内容。
 * @param source 源模板的相对路径。
 * @param host 目标宿主名。
 * @returns 带生成来源提示的文档内容。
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

// 描述待写入或校验的单个生成文件。
interface GeneratedFile {
    content: string;
    path: string;
    rel: string;
}

/**
 * 为外部宿主构建单个技能的完整文件集合
 *
 * @param host 目标宿主配置。
 * @param dirName 源技能目录名。
 * @param tmplPath 技能模板的绝对路径。
 * @param repoRoot 仓库根目录。
 * @returns 外部技能名及其待生成文件。
 */
export function buildExternalSkill(
    host: HostConfig,
    dirName: string,
    tmplPath: string,
    repoRoot: string,
): {extName: string; files: GeneratedFile[]} {
    const tmplContent = readFileSync(tmplPath, "utf8");
    let content = renderTemplate(tmplContent, dirName, host);
    content = rewriteCrossSkillPaths(content, host);
    content = applyPathRewrites(content, host);
    if (host.install.plugin) {
        const skillNames = readdirSync(join(repoRoot, "skills"), {withFileTypes: true})
            .filter((entry) => entry.isDirectory())
            .filter((entry) => existsSync(join(repoRoot, "skills", entry.name, "SKILL.md.tmpl")))
            .map((entry) => entry.name);
        content = rewritePluginSkillInvocations(
            content,
            skillNames,
            host.install.plugin.name,
        );
    }

    // 在 frontmatter 变换移除 hooks 字段前提取安全提示。
    const safetyProse = extractHookSafetyProse(tmplContent);
    content = transformFrontmatter(content, host);
    if (safetyProse) {
        const bodyStart = content.indexOf("\n---") + 4;
        content = content.slice(0, bodyStart) + "\n" + safetyProse + "\n" + content.slice(bodyStart);
    }

    content = addGeneratedHeader(content, `${dirName}/SKILL.md.tmpl`, host.name);

    const extName = generatedSkillName(dirName, host);
    const outputDir = join(repoRoot, host.hostSubdir, "skills", extName);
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
                extName,
                condenseOpenAIShortDescription(description),
            ),
        });
    }
    return {extName, files};
}

/**
 * 发现技能模板并生成或校验当前宿主的全部文档产物
 */
function main(): void {
    // 根据 PARAX_HOST 选择目标宿主，默认使用 Claude。
    const host = getHostConfig(process.env.PARAX_HOST ?? "claude");
    const repoRoot = join(import.meta.dir, "..");
    // 始终从原始模板生成宿主中立的 llms.txt，避免宿主产物覆盖共享索引。
    const llms = generateLlmsTxt({root: repoRoot, strict: true});
    const todosFormat = genTodosFormat();
    // 动态发现包含模板的非隐藏技能目录，并排除构建目录。
    const SKIP = new Set(["node_modules", ".git", "dist"]);
    const dirs = readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !SKIP.has(d.name));
    const skillNames = dirs
        .filter((directory) => existsSync(join(SKILLS_DIR, directory.name, "SKILL.md.tmpl")))
        .map((directory) => directory.name);

    // 将非 Claude 宿主产物写入独立目录，避免覆盖正式技能镜像。
    if (host.name !== "claude") {
        // 先校验生成目录，防止宿主路径越出仓库。
        const cfgErrors = validateHostConfig(host);
        if (cfgErrors.length > 0) {
            for (const e of cfgErrors) {
                console.error(`host-config [${host.name}]: ${e}`);
            }
            process.exit(1);
        }
        // 构建仅覆盖期望文件；只读模式另行报告孤立技能目录。
        const stale: string[] = [];
        const expectedDirs = new Set<string>();
        let expectedFiles = 0;

        /**
         * 写入外部宿主文件，或在只读模式下记录过期产物
         *
         * @param file 待处理的生成文件。
         */
        const emit = ({path, content, rel}: GeneratedFile): void => {
            expectedFiles++;
            if (!DRY_RUN) {
                mkdirSync(dirname(path), {recursive: true});
                writeFileSync(path, content, "utf8");
                return;
            }
            const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
            if (onDisk !== content) {
                stale.push(rel);
            }
        };

        emit({path: join(repoRoot, "llms.txt"), content: llms.content, rel: "llms.txt"});
        emit({path: join(repoRoot, "docs", "TODOS-format.md"), content: todosFormat, rel: "docs/TODOS-format.md"});

        let built = 0;
        for (const d of dirs) {
            const tmplPath = join(SKILLS_DIR, d.name, "SKILL.md.tmpl");
            if (!existsSync(tmplPath)) {
                continue;
            }
            if (host.generation.includeSkills?.length && !host.generation.includeSkills.includes(d.name)) {
                continue;
            }
            if (host.generation.skipSkills?.includes(d.name)) {
                continue;
            }
            const generated = buildExternalSkill(host, d.name, tmplPath, repoRoot);
            expectedDirs.add(generated.extName);
            for (const file of generated.files) {
                emit(file);
            }
            built++;
        }

        const outputRoot = join(repoRoot, host.hostSubdir, "skills");
        if (!DRY_RUN && existsSync(outputRoot)) {
            for (const entry of readdirSync(outputRoot, {withFileTypes: true})) {
                if (!entry.isDirectory() || expectedDirs.has(entry.name)) {
                    continue;
                }
                const skillFile = join(outputRoot, entry.name, "SKILL.md");
                const generated = existsSync(skillFile)
                    && readFileSync(skillFile, "utf8").includes("<!-- AUTO-GENERATED from ");
                if (
                    generated
                    && (
                        entry.name.startsWith("parax-")
                        || skillNames.includes(entry.name)
                    )
                ) {
                    rmSync(join(outputRoot, entry.name), {recursive: true, force: true});
                }
            }
        }

        if (DRY_RUN) {
            if (existsSync(outputRoot)) {
                for (const entry of readdirSync(outputRoot, {withFileTypes: true})) {
                    if (
                        entry.isDirectory() &&
                        (
                            entry.name.startsWith("parax-")
                            || skillNames.includes(entry.name)
                        ) &&
                        !expectedDirs.has(entry.name)
                    ) {
                        stale.push(`orphan: ${host.hostSubdir}/skills/${entry.name}`);
                    }
                }
            }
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
    // 收集只读模式下内容不一致的仓库相对路径。
    const stale: string[] = [];

    /**
     * 写入 Claude 宿主文件，或在只读模式下记录过期产物
     *
     * @param path 产物绝对路径。
     * @param content 期望写入的内容。
     * @param rel 产物相对仓库根目录的路径。
     */
    const emit = (path: string, content: string, rel: string): void => {
        if (!DRY_RUN) {
            mkdirSync(dirname(path), {recursive: true});
            writeFileSync(path, content, "utf8");
            return;
        }
        const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
        if (onDisk !== content) {
            stale.push(rel);
        }
    };

    emit(join(repoRoot, "llms.txt"), llms.content, "llms.txt");
    emit(join(repoRoot, "docs", "TODOS-format.md"), todosFormat, "docs/TODOS-format.md");

    for (const d of dirs) {
        const tmplPath = join(SKILLS_DIR, d.name, "SKILL.md.tmpl");
        if (!existsSync(tmplPath)) {
            continue;
        }
        const rendered = rewriteClaudeSkillInvocations(
            renderTemplate(readFileSync(tmplPath, "utf8"), d.name, host),
            skillNames,
        );
        const out = addGeneratedHeader(rendered, `${d.name}/SKILL.md.tmpl`, host.name);
        emit(join(SKILLS_DIR, d.name, "SKILL.md"), out, `skills/${d.name}/SKILL.md`);
        built++;
        // 为 Claude 生成独立分段；其他宿主已将相同内容内联到主文件。
        const sectionsDir = join(SKILLS_DIR, d.name, "sections");
        if (existsSync(sectionsDir)) {
            for (const f of readdirSync(sectionsDir)) {
                if (!f.endsWith(".md.tmpl")) {
                    continue;
                }
                const rendered = rewriteClaudeSkillInvocations(
                    renderTemplate(readFileSync(join(sectionsDir, f), "utf8"), d.name, host),
                    skillNames,
                );
                const header = `<!-- AUTO-GENERATED from ${d.name}/sections/${f} — do not edit directly -->\n`;
                const name = f.slice(0, -".tmpl".length);
                emit(join(sectionsDir, name), header + rendered, `skills/${d.name}/sections/${name}`);
                sections++;
            }
        }
    }

    if (DRY_RUN) {
        if (stale.length > 0) {
            console.error(`stale (${stale.length}/${built + sections + 2}) — on-disk docs were not built from the current templates; run bun run build:`);
            for (const p of stale) {
                console.error(`  ${p}`);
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
