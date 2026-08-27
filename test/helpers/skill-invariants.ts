/**
 * @fileoverview 汇总仓库级 Skill 一致性检查的纯逻辑和读盘入口
 */
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

/**
 * 汇总一致性检查需要的仓库事实
 */
export interface RepoFacts {
    // bin 目录中的命令名称
    binNames: string[];
    // 各 Skill 的构建产物
    skillEntries: {skill: string; content: string}[];
    // 各 Skill 的模板源文件
    tmplEntries: {skill: string; content: string}[];
    // bin、lib 和 scripts 下的 TypeScript 源码
    tsFiles: {path: string; content: string}[];
}

// 节点层符合性:每个主链 skill 必须真实调用其流程契约里的命令(本表就是唯一事实源)。
// 防的是"命令被改成散文 / 被删 / 脱钩"这类漂移。
// 死命令检查管"命令有没有被人用",这条管"该用的地方还在不在用"——方向相反,互补。
export const SKILL_REQUIRED_CALLS: Record<string, string[]> = {
    learn: ["learning.ts"],
};

// 注释三禁(对照 CLAUDE.md 代码风格):注释里不得有外部项目引用、历史/修复痕迹、规格编号。
// 注释 = 业务逻辑本身怎样就写怎样,不带任何追加/变更记录。规格编号只准出现在代码的字符串
// 字面量(契约示例数据),不准进注释——本扫描只看注释,故能安全硬禁。
export const COMMENT_BANS: RegExp[] = [
    /gstack|garrytan|对标|上游参考|抄参考|参考.{0,4}照抄|Terraform|porcelain|\btailor\b/i, // 外部项目引用
    /回弹|已退役|双声音|原方案|修复|改名|重命名/,            // 历史 / 修复痕迹
    /\bGAP\b|Phase\s*\d/,                                    // 规格阶段编号
    /\bI\d+\b|\b(?:SC|CN)-\d+\b|\bS\d+\.\d+\b/,             // 规格条目号
    /(?<!\[)\bP\d+\b/,                                       // 优先级/阶段号 P数字([P1] 标记除外)
];

/**
 * 读取全部仓库事实
 * @param root 仓库根目录
 * @returns 一致性检查输入
 */
export function readRepo(root: string): RepoFacts {
    const binNames = readdirSync(join(root, "bin"))
        .filter((f) => f.endsWith(".ts"))
        .map((f) => f.replace(/\.ts$/, ""));
    const skillsDir = join(root, "skills");
    const skillDirs = readdirSync(skillsDir, {withFileTypes: true}).filter((d) => d.isDirectory());
    const skillEntries = skillDirs.map((d) => {
        try {
            return {skill: d.name, content: readFileSync(join(skillsDir, d.name, "SKILL.md"), "utf8")};
        } catch {
            return {skill: d.name, content: ""};
        }
    });
    const tmplEntries: {skill: string; content: string}[] = [];
    for (const d of skillDirs) {
        try {
            tmplEntries.push({skill: d.name, content: readFileSync(join(skillsDir, d.name, "SKILL.md.tmpl"), "utf8")});
        } catch { /* 无模板的目录不收 */
        }
    }
    // scripts/ 带子目录(resolvers/preamble),必须递归;bin/lib 平铺,递归对其无副作用。
    const tsFiles: {path: string; content: string}[] = [];
    for (const dir of ["bin", "lib", "scripts"]) {
        for (const f of readdirSync(join(root, dir), {recursive: true}) as string[]) {
            if (f.endsWith(".ts")) {
                tsFiles.push({path: `${dir}/${f}`, content: readFileSync(join(root, dir, f), "utf8")});
            }
        }
    }
    return {binNames, skillEntries, tmplEntries, tsFiles};
}

/**
 * 查找没有被任何 Skill 调用的命令
 * @param binNames 命令名称
 * @param skillContents Skill 正文
 * @returns 未被调用的命令
 */
export function deadCommands(binNames: string[], skillContents: string[]): string[] {
    // 直接供 CLI 使用的基础命令
    const INFRA_BINS = new Set([
        "parax-config",
        "parax-doctor",
        "parax-platform-detect",
        "parax-uninstall",
    ]);
    return binNames.filter((name) => !INFRA_BINS.has(name) && !skillContents.some((c) => c.includes(`bin/${name}`)));
}

/**
 * 查找各 Skill 缺失的契约命令
 * @param required Skill 到命令的合同
 * @param getContent Skill 正文读取器
 * @returns 缺失命令列表
 */
export function missingRequiredCalls(
    required: Record<string, string[]>,
    getContent: (skill: string) => string,
): {skill: string; missing: string[]}[] {
    const gaps: {skill: string; missing: string[]}[] = [];
    for (const [skill, cmds] of Object.entries(required)) {
        const content = getContent(skill);
        const missing = cmds.filter((c) => !content.includes(`bin/${c}`) && !content.includes(c));
        if (missing.length) {
            gaps.push({skill, missing});
        }
    }
    return gaps;
}

/**
 * 查找源码注释中的禁用表达
 * @param text TypeScript 源码
 * @returns 命中的注释行
 */
export function commentBanHits(text: string): string[] {
    const hits: string[] = [];
    let inBlockComment = false;
    for (const raw of text.split("\n")) {
        const t = raw.trim();
        let comment = "";
        if (inBlockComment) {
            comment = t;
            if (t.includes("*/")) {
                inBlockComment = false;
            }
        } else if (t.startsWith("//")) {
            comment = t;
        } else if (t.startsWith("/*")) {
            comment = t;
            inBlockComment = !t.includes("*/");
        } else {
            const blockIndex = raw.indexOf("/*");
            const lineIndex = raw.indexOf("//");
            if (blockIndex >= 0 && (lineIndex < 0 || blockIndex < lineIndex)) {
                comment = raw.slice(blockIndex);
                inBlockComment = !comment.includes("*/");
            } else if (lineIndex >= 0) {
                comment = raw.slice(lineIndex);
            }
        }
        if (!comment) {
            continue;
        }
        if (COMMENT_BANS.some((re) => re.test(comment))) {
            hits.push(t);
        }
    }
    return hits;
}

// 生成器接线:每个 gen-*.ts 必须被两个接线点之一引用——中央表 index.ts(普通 {{宏}})
// 从 index.ts 和 gen-preamble.ts 沿相对 import 递归可达，才算真正接线。
// 这既覆盖直接注册的生成器，也覆盖被这些生成器调用的共享生成模块。
export function danglingGenerators(root: string): string[] {
    const genDir = join(root, "scripts", "resolvers");
    const modules = new Map<string, string>();
    for (const file of readdirSync(genDir, {recursive: true}) as string[]) {
        const normalized = file.replace(/\\/g, "/");
        if (normalized.endsWith(".ts")) {
            modules.set(normalized, readFileSync(join(genDir, file), "utf8"));
        }
    }

    const reachable = new Set<string>();
    const visit = (file: string): void => {
        if (reachable.has(file)) {
            return;
        }
        const text = modules.get(file);
        if (text === undefined) {
            return;
        }
        reachable.add(file);
        const directory = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
        for (const match of text.matchAll(/\bfrom\s+["'](\.[^"']+\.ts)["']/g)) {
            const imported = join(directory, match[1]!).replace(/\\/g, "/");
            visit(imported);
        }
    };
    visit("index.ts");
    visit("gen-preamble.ts");

    const dangling: string[] = [];
    for (const [file, text] of modules) {
        const base = file.split("/").pop()!;
        if (!base.startsWith("gen-") || base === "gen-preamble.ts") {
            continue;
        }
        const exportName = text.match(/export function (gen[A-Za-z0-9_]+)/)?.[1];
        if (exportName && !reachable.has(file)) {
            dangling.push(`${file}:${exportName}`);
        }
    }
    return dangling;
}

/** 除 parax-codex.ts 外,任何模板/构建占位符不得直接调 `codex exec`。
 *  统一适配器 parax-codex.ts 是唯一的 codex 调用点;裸调会绕过探活/解析/认证加固。 */
export function rawCodexExecOffenders(files: {path: string; content: string}[]): string[] {
    const out: string[] = [];
    for (const {path, content} of files) {
        // 适配器自身是唯一允许点;校验脚本要引用被禁模式名才能检查它,一并豁免
        if (path.endsWith("parax-codex.ts") || path.endsWith("scripts/skill-check.ts")) {
            continue;
        }
        // 逐行匹配:行内成对反引号包裹的是工具名文案,豁免;围栏代码块里的真命令行不含行内反引号,仍会命中。
        for (const line of content.split("\n")) {
            if (!/\bcodex exec\b/.test(line)) {
                continue;
            }
            if (/`[^`]*\bcodex exec\b[^`]*`/.test(line)) {
                continue;
            }
            out.push(path);
            break;
        }
    }
    return out;
}

/** 只解析 frontmatter 块(首个与第二个 --- 之间),返回有顶层 version 键的 skill。
 *  正文里的 version: 示例不算(避免 false-red)。 */
export function topLevelVersionOffenders(
    skills: {skill: string; content: string}[],
): string[] {
    const out: string[] = [];
    for (const {skill, content} of skills) {
        const m = content.match(/^---\n([\s\S]*?)\n---/);
        if (!m) {
            continue;
        }
        const fm = m[1] ?? "";
        // 顶层键 = frontmatter 内不带前导空格的 "version:" 行(metadata.version 有缩进,不命中)
        if (/^version:/m.test(fm)) {
            out.push(skill);
        }
    }
    return out;
}

/** preamble 接线一致性:tmpl 声明 preamble-tier ⟺ 正文恰有一个 {{PREAMBLE}} 占位符。
 *  单边在场是死配置:声明了 tier 没 token = 永不注入的谎言;有 token 没声明 = 走隐式默认档;
 *  token 出现两次 = split/join 会双倍注入。三种都判违规。 */
export function preambleWiringGaps(tmpls: {skill: string; content: string}[]): string[] {
    const out: string[] = [];
    for (const {skill, content} of tmpls) {
        const hasTier = /^preamble-tier:\s*\d/m.test(content);
        const tokens = (content.match(/\{\{PREAMBLE\}\}/g) ?? []).length;
        if (hasTier && tokens === 1) {
            continue;
        }
        if (!hasTier && tokens === 0) {
            continue;
        }
        out.push(`${skill}(tier=${hasTier ? "yes" : "no"},tokens=${tokens})`);
    }
    return out;
}

/** preamble-tier ⟹ AskUserQuestion:声明了 preamble-tier 的 skill,frontmatter 的 allowed-tools
 *  必须授权 AskUserQuestion。preamble 注入的升级检查会调 AUQ;声明了 tier 却不授权 = 运行时说要用
 *  这个工具却没给权限。只看 frontmatter,避免正文提及误判。 */
export function preambleAuqGaps(tmpls: {skill: string; content: string}[]): string[] {
    const out: string[] = [];
    for (const {skill, content} of tmpls) {
        const fm = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
        if (!/^preamble-tier:\s*\d/m.test(fm)) {
            continue;
        }
        // 只认 allowed-tools 列表块里的授权:抽 allowed-tools: 到下一个顶层键之间的缩进列表项,
        // 再查 AskUserQuestion——避免 description/triggers 里的字样蒙混过关。
        const block = fm.match(/^allowed-tools:\n((?:[ \t]+-.*\n?)*)/m)?.[1] ?? "";
        if (!/^[ \t]+-\s*AskUserQuestion\s*$/m.test(block)) {
            out.push(skill);
        }
    }
    return out;
}

/** skill 文档里引用的 bin/lib/scripts 文件若不存在即违规(防"文档指向幽灵文件"漂移)。
 *  只认明确路径 token(bin|lib|scripts)/<名>.ts;花括号展开是简写,跳过不查。 */
export function docFileRefOffenders(
    docs: {skill: string; content: string}[],
    fileExists: (relPath: string) => boolean,
): {skill: string; missing: string[]}[] {
    const re = /\b(?:bin|lib|scripts)\/[A-Za-z0-9_-]+\.ts\b/g;
    const out: {skill: string; missing: string[]}[] = [];
    for (const {skill, content} of docs) {
        // 显式标记待重写的 skill 暂免检查(标记即豁免,非硬编码白名单)
        if (/<!--\s*STALE:/.test(content)) {
            continue;
        }
        const refs = [...new Set(content.match(re) ?? [])];
        const missing = refs.filter((p) => !fileExists(p));
        if (missing.length) {
            out.push({skill, missing});
        }
    }
    return out;
}

/** 构建产物里出现 `<base>` 占位符的 skill,必须同时含基线探测命令的真实调用行
 *  (`bun …bin/parax-base-branch.ts`)。`<base>` 是运行时代入的值;没有探测段提供值,
 *  命令里就是一个没人填的空,diff/merge-base 会拿错基线或直接失败。只认调用形态。 */
export function basePlaceholderGaps(
    skills: {skill: string; content: string}[],
): string[] {
    const out: string[] = [];
    for (const {skill, content} of skills) {
        if (content.includes("<base>") && !/\bbun .*bin\/parax-base-branch\.ts/.test(content)) {
            out.push(skill);
        }
    }
    return out;
}
