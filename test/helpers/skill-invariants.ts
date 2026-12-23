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

// 主链 Skill 必须真实调用登记的契约命令
export const SKILL_REQUIRED_CALLS: Record<string, string[]> = {
    learn: ["parax-learning"],
};

// 注释中禁止外部引用、历史痕迹和规格编号
export const COMMENT_BANS: RegExp[] = [
    // 外部项目引用
    /gstack|garrytan|对标|上游参考|抄参考|参考.{0,4}照抄|Terraform|(?<!--)\bporcelain\b|\btailor\b/i,
    // 历史与修复痕迹
    /回弹|已退役|双声音|原方案|本次修复|修复了|改名|重命名/,
    // 规格阶段编号
    /\bGAP\b|Phase\s*\d/,
    // 规格条目号
    /\bI\d+\b|\b(?:SC|CN)-\d+\b|\bS\d+\.\d+\b/,
    // 优先级或阶段号，保留 [P1] 标记
    /(?<!\[)\bP\d+\b/,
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
        } catch {
            // 忽略没有模板的 Skill 目录
        }
    }
    // hosts 和 hooks 由静态守卫单独扫描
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
        "parax-recovery",
        "parax-doctor",
        "parax-search",
        "parax-export",
        "parax-platform-detect",
        "parax-uninstall",
    ]);
    const scripts = new Set(skillContents.flatMap((content) =>
        [...content.matchAll(/(?:\bbin\/|"bin", "|from "\.\/)([\w-]+)\.ts\b/g)].map((match) => match[1]!)));
    return binNames.filter((name) => !INFRA_BINS.has(name) && !scripts.has(name));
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
        const calls = [...content.matchAll(/(?:^|\|)[ \t]*bun[ \t]+["']?(?:[^\s"']*\/)?bin\/(parax-[\w-]+)\.ts["']?(?=\s|$)/gm)]
            .map((match) => match[1]);
        const missing = cmds.filter((cmd) => !calls.includes(cmd));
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

/**
 * 查找未被生成器入口引用的生成模块
 * @param root 仓库根目录
 * @returns 悬空生成器
 */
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
    /**
     * 递归登记可达的生成模块
     * @param file 模块相对路径
     */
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

/**
 * 查找绕过 Codex 适配器的直接执行
 * @param files TypeScript 源文件
 * @returns 违规文件路径
 */
export function rawCodexExecOffenders(files: {path: string; content: string}[]): string[] {
    const out: string[] = [];
    for (const {path, content} of files) {
        // 适配器执行命令，校验脚本引用命令名进行检查
        if (
            path.endsWith("parax-codex.ts")
            || path === "lib/agents/codex.ts"
            || path.endsWith("scripts/skill-check.ts")
        ) {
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

/**
 * 查找带顶层 version 键的 Skill
 * @param skills Skill 正文
 * @returns 违规 Skill 名称
 */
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

/**
 * 查找前言层级与占位符接线不一致的模板
 * @param tmpls Skill 模板
 * @returns 接线错误
 */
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

/**
 * 查找缺少提问工具授权的前言模板
 * @param tmpls Skill 模板
 * @returns 违规 Skill 名称
 */
export function preambleAuqGaps(tmpls: {skill: string; content: string}[]): string[] {
    const out: string[] = [];
    for (const {skill, content} of tmpls) {
        const fm = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
        if (!/^preamble-tier:\s*\d/m.test(fm)) {
            continue;
        }
        // 只检查 allowed-tools 顶层列表中的授权
        const block = fm.match(/^allowed-tools:\n((?:[ \t]+-.*\n?)*)/m)?.[1] ?? "";
        if (!/^[ \t]+-\s*AskUserQuestion\s*$/m.test(block)) {
            out.push(skill);
        }
    }
    return out;
}

/**
 * 查找引用不存在源码文件的 Skill 文档
 * @param docs Skill 文档
 * @param fileExists 文件存在性检查器
 * @returns 缺失引用
 */
export function docFileRefOffenders(
    docs: {skill: string; content: string}[],
    fileExists: (relPath: string) => boolean,
): {skill: string; missing: string[]}[] {
    const re = /\b(?:bin|lib(?:\/[A-Za-z0-9_-]+)?|scripts)\/[A-Za-z0-9_-]+\.ts\b/g;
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

/**
 * 查找缺少基线探测命令的占位符
 * @param skills Skill 正文
 * @returns 违规 Skill 名称
 */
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
