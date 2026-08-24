#!/usr/bin/env bun
/**
 * @fileoverview 构建器:把 SKILL.md.tmpl 里的占位符换成真内容,生成 SKILL.md。
 *
 * 每个 skill 有两个文件:人写的模板 SKILL.md.tmpl(里面留着 {{PREAMBLE}} 这类
 * 占位符),和构建出来、真正被 Claude Code 读的 SKILL.md。这个脚本负责从前者
 * 生成后者:正则扫出模板里所有占位符,拿 resolvers/index.ts 那张表查出对应的
 * 生成函数,把返回的文本换上去。
 *
 * 换出来的文本里可能又带占位符,所以要反复扫几遍直到没有为止(有次数上限,
 * 防止互相引用绕成死循环)。
 *
 * 两种情况直接在构建时报错,绝不静默产出一个坏文件:占位符在表里查不到、
 * 换完之后还剩残留的占位符。(frontmatter 里的 preamble-tier 写了非法值也会报错,
 * 但那是 PREAMBLE 那个生成函数在解析时才查的——模板要是压根没写 {{PREAMBLE}},
 * tier 写成什么都不会有人管。)
 *
 * 哪些目录算 skill 是动态发现的:skills/ 下面哪个目录有 SKILL.md.tmpl,哪个就是。
 * 不需要在别处登记一份名单；同一批模板的 frontmatter 也生成包根目录的 llms.txt。
 *
 * 跑法:bun run build,或者 bun run test 那条链会带着跑。开发工具,不进产物。
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
// 动态技能发现:目录下有 SKILL.md.tmpl 就是合法技能
import {getHostConfig} from "../hosts/index.ts";
import {validateHostConfig, type HostConfig} from "./host-config.ts";
import {
    applyPathRewrites,
    rewriteCrossSkillPaths,
    extractHookSafetyProse,
    externalSkillName,
    extractNameAndDescription,
    condenseOpenAIShortDescription,
    generateOpenAIYaml,
    transformFrontmatter,
} from "./host-docs.ts";
import {RESOLVERS, type BuildContext} from "./resolvers/index.ts";
import {ALL_MODEL_NAMES, resolveModel} from "./models.ts";
import {generateLlmsTxt} from "./gen-llms-txt.ts";
import {genTodosFormat} from "./resolvers/gen-todos-policy.ts";

/**
 * --dry-run:渲染到内存,与盘上的产物逐字节比,**一个文件都不写**;有差异 exit 1。
 *
 * 为什么要它:`skill:check` 的新鲜度检查此前只能"真写一遍再比",于是每跑一次
 * `bun run test`(链头就是 skill:check)就把 19 份 SKILL.md 重写一遍 —— 想查
 * "产物是不是旧的",一查就把它更新了,工作树跟着脏。并发会话下尤其危险。
 *
 * 形态照参考实现 `scripts/gen-skill-docs.ts` 的文件头原话:
 *   "Supports --dry-run: generate to memory, exit 1 if different from committed file."
 * 它的 skill-check 就是这么调的(参考实现 scripts/skill-check.ts:139)。
 */
const DRY_RUN = process.argv.includes("--dry-run");

/** --model CLI 参数:指定模型 family,选择对应的 model-overlays/{model}.md。未传 → 默认 'claude'(宿主默认跑 Claude 模型,发行产物恒带补丁段)。 */
const MODEL_ARG = process.argv.find(a => a.startsWith('--model'));
const MODEL_VALUE: string = (() => {
  if (!MODEL_ARG) { return 'claude'; }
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

const SKILLS_DIR = join(import.meta.dir, "..", "skills");

// 多趟解析的上限:resolver 的产出今天不含占位符,留环是为将来某个 resolver
// 内联展开再含 token 的形态;有界防自产自销的死循环。
const MAX_PASSES = 6;

/**
 * 解析一个 tmpl → SKILL.md 内容。
 * 引擎契约:① 占位符由正则在模板里自发现,不靠构建器枚举清单;② 被 host 抑制的
 * 名字替换为空串;③ 注册表没有的名字抛错(带名字+skill 定位);④ 函数 replacer
 * 天然免疫替换串里的 $ 序列;⑤ 多趟循环到稳定,趟后仍有 {{ 残留即抛错。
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
    // 占位符两种形态:{{NAME}} 和带冒号参数的 {{NAME:arg}}(SECTION 系用;arg 允许连字符)。
    const onePass = (input: string): string =>
        input.replace(/\{\{(\w+)(?::([\w-]+))?\}\}/g, (_match, name: string, arg: string | undefined) => {
            if (suppressed.has(name)) {
                return "";
            }
            // 必须查自有属性:RESOLVERS 是普通对象,`RESOLVERS["toString"]` 会命中原型链,
            // 于是 {{toString}} 这种名字既不报错、又被替换成 "[object Undefined]" 静默进产物。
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

/** 读 frontmatter 的 preamble-tier;未声明 → null(合法性由 PREAMBLE resolver 判)。 */
function readTier(tmpl: string): number | null {
    const m = tmpl.match(/^preamble-tier:\s*(\d+)/m);
    return m ? Number(m[1]) : null;
}

/** 渲染后按 host 改工具名(claude 恒等)。整串替换;codex 落地填值时如遇误伤再收紧匹配。 */
function applyToolRewrites(text: string, host: HostConfig): string {
    let out = text;
    for (const [from, to] of Object.entries(host.toolRewrites ?? {})) {
        out = out.split(from).join(to);
    }
    return out;
}

/** 生成产物头:提醒别手改(源是 .tmpl,重新生成会覆盖)。 */
const GENERATED_HEADER = "<!-- AUTO-GENERATED from {{SOURCE}} — do not edit directly -->\n<!-- Regenerate: PARAX_HOST=<host> bun run build -->\n";

/**
 * 生成头插在 frontmatter 之后。闭合线必须整行匹配 `---`:用 indexOf("---") 找的是
 * 任意三个连字符,description 里合法出现一次 `---` 就会把头插进 YAML 中间、把
 * frontmatter 劈成两半。没有 frontmatter 或没有闭合线时,头放最前面。
 */
function addGeneratedHeader(content: string, source: string, host: string): string {
    const header = GENERATED_HEADER.replace("{{SOURCE}}", source).replace("<host>", host);
    if (!content.startsWith("---\n")) { return header + content; }
    const close = content.slice(4).match(/^---[ \t]*(?:\r?\n|$)/m);
    if (!close || close.index === undefined) { return header + content; }
    const closeStart = 4 + close.index;
    const lineEnd = content.indexOf("\n", closeStart);
    const insertAt = lineEnd === -1 ? content.length : lineEnd + 1;
    return content.slice(0, insertAt) + header + content.slice(insertAt);
}

interface GeneratedFile {
    content: string;
    path: string;
    rel: string;
}

/**
 * 给一个外宿主生成一份技能的期望文件:渲染(含抹段/工具名)→ 路径改写 →
 * 钩子安全提示 → frontmatter 变换 → 生成头;需要伴生元数据的宿主再加 openai.yaml。
 * 写盘与 dry-run 比较由调用方统一做,避免某种产物漏过新鲜度判据。
 * 外宿主不产 sections/ 文件——SECTION 解析器对非 claude 宿主直接内联,主文件即全集。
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

    // 先取安全提示再变换 frontmatter(变换会把 hooks 字段剥掉)
    const safetyProse = extractHookSafetyProse(tmplContent);
    content = transformFrontmatter(content, host);
    if (safetyProse) {
        const bodyStart = content.indexOf("\n---") + 4;
        content = content.slice(0, bodyStart) + "\n" + safetyProse + "\n" + content.slice(bodyStart);
    }

    content = addGeneratedHeader(content, `${dirName}/SKILL.md.tmpl`, host.name);

    const extName = externalSkillName(dirName);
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

function main(): void {
    // 目标 host:默认 claude;PARAX_HOST 指定其他 host 时按其配置变换。
    const host = getHostConfig(process.env.PARAX_HOST ?? "claude");
    const repoRoot = join(import.meta.dir, "..");
    // llms.txt 是宿主中立的能力索引:始终从原始模板 frontmatter 生成，不能读取
    // Claude/Codex 各自变换后的产物，否则最后运行的宿主会改写这份共享文件。
    const llms = generateLlmsTxt({root: repoRoot, strict: true});
    const todosFormat = genTodosFormat();
    // 动态技能发现:跳过隐藏目录与 node_modules/.git/dist,且只认真正含 SKILL.md.tmpl 的目录 —
    // 少了这两道,skills/ 下任何无 tmpl 的目录(或点开头目录)都会让 readFileSync 抛 ENOENT 而崩。
    const SKIP = new Set(["node_modules", ".git", "dist"]);
    const dirs = readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !SKIP.has(d.name));

    // 非 claude 宿主:产物路由到宿主生成目录(如 .agents/skills/parax-*),绝不
    // 覆盖 skills/ 下的正式产物——那是 claude 宿主的、进 git 的镜像。
    if (host.name !== "claude") {
        // 校验配置:buildExternalSkill 会把产物写进 <hostSubdir>/skills/——先挡住
        // hostSubdir 里的 ./../ 遍历(否则 PARAX_HOST=x bun build 能写到仓库外)。
        const cfgErrors = validateHostConfig(host);
        if (cfgErrors.length > 0) {
            for (const e of cfgErrors) {
                console.error(`host-config [${host.name}]: ${e}`);
            }
            process.exit(1);
        }
        // 不清空生成目录:构建期不做破坏性删除(rm -rf 顺着符号链接可能删到仓库外)。
        // 但尸体不是“无害约定”:删技能或加 skipSkills 后,旧目录会让仓库同时说两套合同。
        // 正常 build 仍只覆盖期望文件；--dry-run 对目录集合求差并报错,由人核准精确路径后处理。
        const stale: string[] = [];
        const expectedDirs = new Set<string>();
        let expectedFiles = 0;

        const emit = ({path, content, rel}: GeneratedFile): void => {
            expectedFiles++;
            if (!DRY_RUN) {
                mkdirSync(dirname(path), {recursive: true});
                writeFileSync(path, content, "utf8");
                return;
            }
            const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
            if (onDisk !== content) { stale.push(rel); }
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
            for (const file of generated.files) { emit(file); }
            built++;
        }

        if (DRY_RUN) {
            const outputRoot = join(repoRoot, host.hostSubdir, "skills");
            if (existsSync(outputRoot)) {
                for (const entry of readdirSync(outputRoot, {withFileTypes: true})) {
                    if (
                        entry.isDirectory() &&
                        entry.name.startsWith("parax-") &&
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
                for (const rel of stale) { console.error(`  ${rel}`); }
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
    /** --dry-run 下,内容与盘上不一致的产物路径(相对仓库根)。 */
    const stale: string[] = [];

    /** 写盘,或在 --dry-run 下只比对。返回是否落盘。 */
    const emit = (path: string, content: string, rel: string): void => {
        if (!DRY_RUN) {
            mkdirSync(dirname(path), {recursive: true});
            writeFileSync(path, content, "utf8");
            return;
        }
        const onDisk = existsSync(path) ? readFileSync(path, "utf8") : null;
        if (onDisk !== content) { stale.push(rel); }
    };

    emit(join(repoRoot, "llms.txt"), llms.content, "llms.txt");
    emit(join(repoRoot, "docs", "TODOS-format.md"), todosFormat, "docs/TODOS-format.md");

    for (const d of dirs) {
        const tmplPath = join(SKILLS_DIR, d.name, "SKILL.md.tmpl");
        if (!existsSync(tmplPath)) {
            continue;
        }
        const rendered = renderTemplate(readFileSync(tmplPath, "utf8"), d.name, host);
        const out = addGeneratedHeader(rendered, `${d.name}/SKILL.md.tmpl`, host.name);
        emit(join(SKILLS_DIR, d.name, "SKILL.md"), out, `skills/${d.name}/SKILL.md`);
        built++;
        // 分段技能:sections/ 下每个 <id>.md.tmpl 单独渲染成 <id>.md(claude 运行时按
        // SECTION 指针读它;其他宿主内联进主文件,镜像仍生成以保持产物稳定)。
        const sectionsDir = join(SKILLS_DIR, d.name, "sections");
        if (existsSync(sectionsDir)) {
            for (const f of readdirSync(sectionsDir)) {
                if (!f.endsWith(".md.tmpl")) {
                    continue;
                }
                const rendered = renderTemplate(readFileSync(join(sectionsDir, f), "utf8"), d.name, host);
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
            for (const p of stale) { console.error(`  ${p}`); }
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
