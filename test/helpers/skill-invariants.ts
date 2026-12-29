/**
 * @fileoverview 汇总仓库级 Skill 一致性检查的纯逻辑和读盘入口
 */
import ts from "typescript";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

/**
 * 汇总一致性检查需要的仓库事实
 */
interface RepoFacts {
    // bin 目录中的命令名称
    binNames: string[];
    // 各 Skill 的构建产物
    skillEntries: {skill: string; content: string}[];
    // 各 Skill 的模板源文件
    tmplEntries: {skill: string; content: string}[];
    // bin、lib 和 scripts 下的 TypeScript 源码
    tsFiles: {path: string; content: string}[];
}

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
    const skillEntries = skillDirs.map(({name}) => ({
        skill: name, content: readFileSync(join(skillsDir, name, "SKILL.md"), "utf8"),
    }));
    const tmplEntries = skillDirs.flatMap(({name}) => {
        const path = join(skillsDir, name, "SKILL.md.tmpl");
        return existsSync(path) ? [{skill: name, content: readFileSync(path, "utf8")}] : [];
    });
    return {
        binNames, skillEntries, tmplEntries,
        /**
         * 仅在检查源码时读取 TypeScript 文件
         */
        get tsFiles() {
            // hosts 和 hooks 由静态守卫单独扫描
            const tsFiles: {path: string; content: string}[] = [];
            for (const dir of ["bin", "lib", "scripts"]) {
                for (const f of readdirSync(join(root, dir), {recursive: true}) as string[]) {
                    if (f.endsWith(".ts")) {
                        tsFiles.push({path: `${dir}/${f}`, content: readFileSync(join(root, dir, f), "utf8")});
                    }
                }
            }
            return tsFiles;
        },
    };
}

/**
 * 查找没有被任何 Skill 调用的命令
 * @param binNames 命令名称
 * @param skillContents Skill 正文
 * @returns 未被调用的命令
 */
export function deadCommands(binNames: string[], skillContents: string[]): string[] {
    const scripts = new Set(skillContents.flatMap((content) =>
        [...content.matchAll(/(?:\bbin\/|"bin", ")([\w-]+)\.ts\b/g)].map((match) => match[1]!)));
    return binNames.filter((name) => !scripts.has(name));
}

/**
 * 查找源码注释中的禁用表达
 * @param text TypeScript 源码
 * @returns 命中的注释行
 */
export function commentBanHits(text: string): string[] {
    const source = ts.createSourceFile("source.ts", text, ts.ScriptTarget.Latest);
    const hits: string[] = [];
    const seen = new Set<number>();
    /**
     * 从语法节点间的空白区提取注释，跳过字符串、模板和正则正文
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (!ts.isToken(node)) {
            for (const child of node.getChildren(source)) {
                if (!ts.isJSDoc(child)) {
                    visit(child);
                }
            }
            return;
        }
        for (const range of [...(ts.getLeadingCommentRanges(text, node.pos) ?? []), ...(ts.getTrailingCommentRanges(text, node.end) ?? [])]) {
            if (seen.has(range.pos)) {
                continue;
            }
            seen.add(range.pos);
            for (const line of text.slice(range.pos, range.end).split("\n")) {
                if (COMMENT_BANS.some((re) => re.test(line))) {
                    hits.push(line.trim());
                }
            }
        }
    }
    visit(source);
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

    const dangling: string[] = [];
    for (const [file, text] of modules) {
        const base = file.split("/").pop()!;
        if (!base.startsWith("gen-")) {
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
        if (path === "lib/agents/codex.ts") {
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
 * 查找引用不存在源码文件的 Skill 文档
 * @param docs Skill 文档
 * @param fileExists 文件存在性检查器
 * @returns 缺失引用
 */
export function docFileRefOffenders(
    docs: {skill: string; content: string}[],
    fileExists: (relPath: string) => boolean,
): {skill: string; missing: string[]}[] {
    const re = /\b(?:bin|lib|scripts)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.ts\b/g;
    const out: {skill: string; missing: string[]}[] = [];
    for (const {skill, content} of docs) {
        const refs = [...new Set(content.match(re) ?? [])];
        const missing = refs.filter((p) => !fileExists(p));
        if (missing.length) {
            out.push({skill, missing});
        }
    }
    return out;
}
