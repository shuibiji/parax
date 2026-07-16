#!/usr/bin/env bun
/**
 * @fileoverview 构建器:把 SKILL.md.tmpl 里的占位符换成真内容,生成 SKILL.md。
 *
 * 每个 skill 有两个文件:人写的模板 SKILL.md.tmpl(里面留着 {{PREAMBLE}} 这类
 * 占位符),和构建出来、真正被 Claude Code 读的 SKILL.md。这个脚本负责从前者
 * 生成后者:正则扫出模板里所有占位符,拿 generators/index.ts 那张表查出对应的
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
 * 不需要在别处登记一份名单。
 *
 * 跑法:bun run build,或者 bun run test 那条链会带着跑。开发工具,不进产物。
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
// 动态技能发现:目录下有 SKILL.md.tmpl 就是合法技能
import {getHostConfig} from "../hosts/index.ts";
import {validateHostConfig, type HostConfig} from "./host-config.ts";
import {
    applyPathRewrites,
    extractHookSafetyProse,
    externalSkillName,
    extractNameAndDescription,
    condenseOpenAIShortDescription,
    generateOpenAIYaml,
    transformFrontmatter,
} from "./host-docs.ts";
import {RESOLVERS, type BuildContext} from "./generators/index.ts";
import {ALL_MODEL_NAMES, resolveModel} from "./models.ts";

/** --model CLI 参数:指定模型 family,选择对应的 model-overlays/{model}.md。未传 → 默认 'claude'(宿主默认跑 Claude 模型,发行产物恒带补丁段)。 */
const MODEL_ARG = process.argv.find(a => a.startsWith('--model'));
const MODEL_VALUE: string = (() => {
  if (!MODEL_ARG) { return 'claude'; }
  const val = MODEL_ARG.includes('=') ? MODEL_ARG.split('=')[1] : process.argv[process.argv.indexOf(MODEL_ARG) + 1];
  if (!val || val.startsWith('-')) {
    console.error(`build-skills: --model requires a value. Use ${ALL_MODEL_NAMES.join(', ')} or a family variant.`);
    process.exit(1);
  }
  const resolved = resolveModel(val);
  if (!resolved) {
    console.error(`build-skills: unknown model '${val}'. Use ${ALL_MODEL_NAMES.join(', ')} or a family variant.`);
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
    const ctx: BuildContext = {
        skillName,
        tier: readTier(tmpl),
        pluginRootVar: process.env["CLAUDE_PLUGIN_ROOT"] ?? "${CLAUDE_PLUGIN_ROOT}",
        binDir: `${process.env["CLAUDE_PLUGIN_ROOT"] ?? "${CLAUDE_PLUGIN_ROOT}"}/bin/`,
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
            const resolve = RESOLVERS[name];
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

/** 外宿主产物头:提醒别手改(源是 .tmpl,重新生成会覆盖)。 */
const GENERATED_HEADER = "<!-- AUTO-GENERATED from {{SOURCE}} — do not edit directly -->\n<!-- Regenerate: PARAX_HOST=<host> bun run build -->\n";

/**
 * 给一个外宿主构建一份技能:渲染(含抹段/工具名)→ 路径改写 → 钩子安全提示 →
 * frontmatter 变换 → 生成头 → 写进宿主生成目录;需要伴生元数据的宿主再写 openai.yaml。
 * 外宿主不产 sections/ 文件——SECTION 解析器对非 claude 宿主直接内联,主文件即全集。
 */
function buildExternalSkill(host: HostConfig, dirName: string, tmplPath: string, repoRoot: string): string {
    const tmplContent = readFileSync(tmplPath, "utf8");
    let content = renderTemplate(tmplContent, dirName, host);
    content = applyPathRewrites(content, host);

    // 先取安全提示再变换 frontmatter(变换会把 hooks 字段剥掉)
    const safetyProse = extractHookSafetyProse(tmplContent);
    content = transformFrontmatter(content, host);
    if (safetyProse) {
        const bodyStart = content.indexOf("\n---") + 4;
        content = content.slice(0, bodyStart) + "\n" + safetyProse + "\n" + content.slice(bodyStart);
    }

    // 生成头插在 frontmatter 闭合线之后
    const header = GENERATED_HEADER.replace("{{SOURCE}}", `${dirName}/SKILL.md.tmpl`).replace("<host>", host.name);
    const fmEnd = content.indexOf("---", content.indexOf("---") + 3);
    if (fmEnd !== -1) {
        const insertAt = content.indexOf("\n", fmEnd) + 1;
        content = content.slice(0, insertAt) + header + content.slice(insertAt);
    } else {
        content = header + content;
    }

    const extName = externalSkillName(dirName);
    const outputDir = join(repoRoot, host.hostSubdir, "skills", extName);
    mkdirSync(outputDir, {recursive: true});
    writeFileSync(join(outputDir, "SKILL.md"), content, "utf8");

    if (host.generation.generateMetadata) {
        const {description} = extractNameAndDescription(content);
        const agentsDir = join(outputDir, "agents");
        mkdirSync(agentsDir, {recursive: true});
        writeFileSync(join(agentsDir, "openai.yaml"), generateOpenAIYaml(extName, condenseOpenAIShortDescription(description)), "utf8");
    }
    return extName;
}

function main(): void {
    // 目标 host:默认 claude;PARAX_HOST 指定其他 host 时按其配置变换。
    const host = getHostConfig(process.env.PARAX_HOST ?? "claude");
    // 动态技能发现:跳过隐藏目录与 node_modules/.git/dist,且只认真正含 SKILL.md.tmpl 的目录 —
    // 少了这两道,skills/ 下任何无 tmpl 的目录(或点开头目录)都会让 readFileSync 抛 ENOENT 而崩。
    const SKIP = new Set(["node_modules", ".git", "dist"]);
    const dirs = readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !SKIP.has(d.name));

    // 非 claude 宿主:产物路由到宿主生成目录(如 .agents/skills/parax-*),绝不
    // 覆盖 skills/ 下的正式产物——那是 claude 宿主的、进 git 的镜像。
    if (host.name !== "claude") {
        const repoRoot = join(import.meta.dir, "..");
        // rmSync 会删 <hostSubdir>/skills——先过配置校验,挡住 hostSubdir 里的 ./../
        // 遍历(否则 PARAX_HOST=x bun build 能绕过 setup 的校验直接删到仓库外或删源)。
        const cfgErrors = validateHostConfig(host);
        if (cfgErrors.length > 0) {
            for (const e of cfgErrors) {
                console.error(`host-config [${host.name}]: ${e}`);
            }
            process.exit(1);
        }
        // 先清空上次的生成目录:技能目录后来进了 skipSkills(或不复存在)时,
        // 它的旧产物会留在这里变尸体,安装器按目录扫描会把尸体照装不误。
        rmSync(join(repoRoot, host.hostSubdir, "skills"), {recursive: true, force: true});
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
            buildExternalSkill(host, d.name, tmplPath, repoRoot);
            built++;
        }
        console.log(`built ${built} ${host.name} skills into ${host.hostSubdir}/skills/`);
        return;
    }

    let built = 0;
    let sections = 0;
    for (const d of dirs) {
        const tmplPath = join(SKILLS_DIR, d.name, "SKILL.md.tmpl");
        if (!existsSync(tmplPath)) {
            continue;
        }
        const out = renderTemplate(readFileSync(tmplPath, "utf8"), d.name, host);
        writeFileSync(join(SKILLS_DIR, d.name, "SKILL.md"), out, "utf8");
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
                writeFileSync(join(sectionsDir, f.slice(0, -".tmpl".length)), rendered, "utf8");
                sections++;
            }
        }
    }
    console.log(`built ${built} SKILL.md${sections ? ` + ${sections} sections` : ""}`);
}

if (import.meta.main) {
    main();
}
