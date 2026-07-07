/**
 * @fileoverview 仓库一致性检查(dev 工具)。把提交前要手敲的几条合成一条:bun run check。
 * 两段名册:工具链门(TOOL_GATES,子进程跑)先行,仓库事实门(FACT_GATES,读盘判定)随后;
 * 每道门一个函数,共享读物住 CheckContext。
 * 触发:手动(提交前);将来有 CI 时由 workflow 调。非 hook、非后台。
 */
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

/** 一道门禁的判定结果。 */
interface GateResult {
    name: string;
    ok: boolean;
    note?: string;
}

/** 事实门共享的仓库读物:main 在工具链门跑完后读一次,各门按需取用,不重复扫盘。 */
interface CheckContext {
    /** bin/ 下全部命令名(去 .ts 后缀)。 */
    binNames: string[];
    /** 各 skill 的构建产物 SKILL.md 文本(缺文件 → 空串占位)。 */
    skillEntries: { skill: string; content: string }[];
    /** 各 skill 的模板源 SKILL.md.tmpl 文本(无模板的目录不收)。 */
    tmplEntries: { skill: string; content: string }[];
    /** bin/lib/scripts 全部 .ts 源码(递归),带仓根相对路径。 */
    tsFiles: { path: string; content: string }[];
}

const ROOT = join(import.meta.dir, "..");

// 节点层符合性:每个主链 skill 必须真实调用其流程契约里的命令(本表就是唯一事实源)。
// 防的是"命令被改成散文 / 被删 / 脱钩"这类漂移。
// 死命令检查管"命令有没有被人用",这条管"该用的地方还在不在用"——方向相反,互补。
export const SKILL_REQUIRED_CALLS: Record<string, string[]> = {
    learn: ["learning.ts"],
};

// 注释三禁(对照 CLAUDE.md 代码风格):注释里不得有外部项目引用、历史/修复痕迹、规格编号。
// 注释 = 业务逻辑本身怎样就写怎样,不带任何追加/变更记录。规格编号(I数字/SC-N/CN-N/S步骤/P档)
// 只准出现在代码的字符串字面量(契约示例数据),不准进注释——本扫描只看注释,故能安全硬禁。
const COMMENT_BANS: RegExp[] = [
    /gstack|garrytan|对标|上游参考|抄参考|参考.{0,4}照抄|Terraform|porcelain|\btailor\b/i, // 外部项目引用
    /回弹|已退役|双声音|原方案|修复|改名|重命名/,            // 历史 / 修复痕迹
    /\bGAP\b|Phase\s*\d/,                                    // 规格阶段编号
    /\bI\d+\b|\b(?:SC|CN)-\d+\b|\bS\d+\.\d+\b/,             // 规格条目号:I数字 / SC-N / CN-N / S步骤号
    /(?<!\[)\bP\d+\b/,                                       // 优先级/阶段号 P数字(codex 的 [P1] 标记除外)
];

/** 工具链门名册:子进程跑的检查,名册序即执行序。构建门会重写 skills/ 产物,
 *  同步门紧随其后对比工作区——两者的先后是硬依赖,不可调换。 */
const TOOL_GATES: (() => GateResult)[] = [
    gateTypecheck,
    gateLint,
    gateBuild,
    gateSkillMdSync,
    gateFixtureParse,
];

/** 仓库事实门名册:读盘文本下判定的检查,消费 CheckContext,在工具链门全跑完后执行。 */
const FACT_GATES: ((ctx: CheckContext) => GateResult)[] = [
    gateDeadCommands,
    gateTopLevelVersion,
    gatePreambleWiring,
    gatePreambleAuq,
    gateRawCodexExec,
    gateFlowConformance,
    gateBasePlaceholder,
    gateDocFileRefs,
    gateCommentBans,
    gateGeneratorsWired,
    gateDeclarationOrder,
];

/** 纯逻辑:bin 命令名里,没有任何 skill 内容以 `bin/<名>` 真实调用的 = 死命令。 */
// 注意:必须匹配真实路径 bin/<名>,不是裸名——否则会被 preamble 里 "e.g. slug" 这种提及骗到。
export function deadCommands(binNames: string[], skillContents: string[]): string[] {
    /** 基础设置类 bin,供 CLI 直接使用,不通过 skill 模板调用。 */
    const INFRA_BINS = new Set(["parax-config"]);
    return binNames.filter((name) => !INFRA_BINS.has(name) && !skillContents.some((c) => c.includes(`bin/${name}`)));
}

/** 纯逻辑:返回每个 skill 缺失的契约命令(以 `bin/<名>` 判在场)。空数组 = 全符合。
 *  getContent(skill) 返回该 skill 的 SKILL.md 文本(缺文件→"")。 */
export function missingRequiredCalls(
    required: Record<string, string[]>,
    getContent: (skill: string) => string,
): { skill: string; missing: string[] }[] {
    const gaps: { skill: string; missing: string[] }[] = [];
    for (const [skill, cmds] of Object.entries(required)) {
        const content = getContent(skill);
        // 匹配两种路径:传统 bin/<cmd> 或迁移后的 skills/<name>/scripts/<name>.ts 直接文本
        const missing = cmds.filter((c) => !content.includes(`bin/${c}`) && !content.includes(c));
        if (missing.length) {
            gaps.push({skill, missing});
        }
    }
    return gaps;
}

/** 扫一份源码的注释行,返回命中三禁的注释(只看注释,不看代码 / 字符串字面量)。 */
export function commentBanHits(text: string): string[] {
    const hits: string[] = [];
    for (const raw of text.split("\n")) {
        const t = raw.trim();
        let comment = "";
        if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) {
            comment = t; // 整行注释
        } else {
            const i = raw.indexOf("//");
            if (i >= 0) {
                comment = raw.slice(i); // 行尾注释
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

// 顶层声明顺序:类型/常量必须全在函数之前。判据 = "第一个顶层 function 之后不得再出现
// 顶层 interface/type/const"。这堵的是"常量/类型散落在函数之间或之后"这类可读性漂移。
// 扫描前先剥块注释/行注释/模板字符串,避免其中的词被误当成顶层声明。
// 模板串按反引号成对剥离;反引号总数为奇数的文件配对必然错位、硬扫会把真代码当字符串吞掉,
// 所以直接判"不可扫描"报红,绝不带病扫描出假绿。
export function declarationOrderOffenders(files: { path: string; content: string }[]): string[] {
    const offenders: string[] = [];
    for (const {path, content} of files) {
        const noBlockComments = content.replace(/\/\*[\s\S]*?\*\//g, "");
        const ticks = (noBlockComments.match(/\x60/g) ?? []).length;
        if (ticks % 2 !== 0) {
            offenders.push(`${path}(odd backtick count ${ticks} — unscannable; write lone backticks as \\x60)`);
            continue;
        }
        const stripped = noBlockComments
            .replace(/`[\s\S]*?`/g, "``")
            .replace(/\/\/.*$/gm, "");
        let seenFn = false;
        let bad = "";
        for (const line of stripped.split("\n")) {
            if (/^(export\s+)?function\s/.test(line)) {
                seenFn = true;
                continue;
            }
            if (seenFn && /^(export\s+)?(interface|type|const)\s/.test(line)) {
                bad = line.trim();
                break;
            }
        }
        if (bad) {
            offenders.push(`${path}("${bad}" after a function)`);
        }
    }
    return offenders;
}

// 生成器接线:每个 gen-*.ts 必须被两个接线点之一引用——中央表 index.ts(普通 {{宏}})
// 或 gen-preamble.ts(开场白组装)。两处都没有 = 悬空生成器(写了没接,构建永远不会调它)。
// 注释/字符串会骗 grep,通用可达性工具看不见"塞进数组登记"的调用,故只查这两个确定接线文件的
// import 文本——窄而准。preamble/ 子目录的生成器接进 gen-preamble.ts,顶层的接进 index.ts。
export function danglingGenerators(): string[] {
    const genDir = join(ROOT, "scripts", "generators");
    const wiringFiles = ["index.ts", "gen-preamble.ts"].map((f) =>
        readFileSync(join(genDir, f), "utf8"),
    );
    const dangling: string[] = [];
    for (const f of readdirSync(genDir, {recursive: true}) as string[]) {
        const base = f.replace(/\\/g, "/").split("/").pop()!;
        if (!base.startsWith("gen-") || base === "gen-preamble.ts") {
            continue; // 只查 gen-* 段文件;gen-preamble.ts 自己是接线点,不自查
        }
        const text = readFileSync(join(genDir, f), "utf8");
        const exportName = text.match(/export function (gen[A-Za-z0-9_]+)/)?.[1];
        if (!exportName) {
            continue; // 没有 gen* 导出(罕见)→ 不在本检查范围
        }
        const wired = wiringFiles.some((w) => new RegExp(`\\b${exportName}\\b`).test(w));
        if (!wired) {
            dangling.push(`${f}:${exportName}`);
        }
    }
    return dangling;
}

/** 不变量:除 parax-codex.ts 外,任何模板/构建占位符不得直接调 `codex exec`。
 *  统一适配器 parax-codex.ts 是唯一的 codex 调用点;裸调会绕过探活/解析/认证加固。
 *  files = {path, content}[]。返回违规文件路径(含裸 codex exec 的非适配器文件)。 */
export function rawCodexExecOffenders(files: { path: string; content: string }[]): string[] {
    const out: string[] = [];
    for (const {path, content} of files) {
        // 适配器自身是唯一允许点;本门禁文件要包含该词才能检查该词,一并排除
        if (path.endsWith("parax-codex.ts") || path.endsWith("skill-check.ts")) {
            continue;
        }
        // 逐行匹配:行内成对反引号包裹的是工具名文案(如允许工具清单),豁免;
        // 围栏代码块里的真命令行本身不含行内反引号,仍会命中。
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

/** 顶层 version 检查:只解析 frontmatter 块(首个与第二个 --- 之间),
 *  返回有顶层 version 键的 skill。正文里的 version: 示例不算(避免 false-red)。 */
export function topLevelVersionOffenders(
    skills: { skill: string; content: string }[],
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
 *  单边在场是死配置:声明了 tier 没 token = 永不注入的谎言;有 token 没声明 = 注入走
 *  隐式默认档;token 出现两次 = split/join 会双倍注入。三种都判违规。 */
export function preambleWiringGaps(tmpls: { skill: string; content: string }[]): string[] {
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
 *  必须授权 AskUserQuestion。preamble 注入的升级检查会调 AUQ;声明了 tier 却不授权 = 运行时
 *  说要用这个工具却没给权限。只看 frontmatter,避免正文提及误判。返回违规 skill 名。 */
export function preambleAuqGaps(tmpls: { skill: string; content: string }[]): string[] {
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
 *  只认明确路径 token(bin|lib|scripts)/<名>.ts;花括号展开(parax-x-{a,b}.ts)是简写,跳过不查。
 *  fileExists(相对仓根路径) 由调用方注入,便于纯测。 */
export function docFileRefOffenders(
    docs: { skill: string; content: string }[],
    fileExists: (relPath: string) => boolean,
): { skill: string; missing: string[] }[] {
    const re = /\b(?:bin|lib|scripts)\/[A-Za-z0-9_-]+\.ts\b/g;
    const out: { skill: string; missing: string[] }[] = [];
    for (const {skill, content} of docs) {
        // 显式标记待重写的 skill 暂免检查(标记即豁免;重写删标记后自动恢复,非硬编码白名单)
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
 *  (`bun …bin/parax-base-branch.ts`)。`<base>` 是运行时由模型代入的值;没有探测段
 *  提供值,命令里就是一个没人填的空,diff/merge-base 会拿错基线或直接失败。
 *  只认调用形态,不认散文里顺带提一句路径。返回违规 skill 名。 */
export function basePlaceholderGaps(
    skills: { skill: string; content: string }[],
): string[] {
    const out: string[] = [];
    for (const {skill, content} of skills) {
        if (content.includes("<base>") && !/\bbun .*bin\/parax-base-branch\.ts/.test(content)) {
            out.push(skill);
        }
    }
    return out;
}

/* ---- 门禁实现:每道门一个函数,产出 GateResult;宽约束的纯逻辑住上方导出函数 ---- */

/** 读一次仓库事实,构造事实门共享的 CheckContext。
 *  必须在工具链门(尤其构建门)全跑完后调用:构建会重写 skills/ 产物,
 *  先读会拿到陈旧文本,事实门就会对着旧产物下结论。 */
function buildContext(): CheckContext {
    const binNames = readdirSync(join(ROOT, "bin"))
        .filter((f) => f.endsWith(".ts"))
        .map((f) => f.replace(/\.ts$/, ""));
    const skillsDir = join(ROOT, "skills");
    const skillDirs = readdirSync(skillsDir, {withFileTypes: true}).filter((d) => d.isDirectory());
    const skillEntries = skillDirs.map((d) => {
        try {
            return {skill: d.name, content: readFileSync(join(skillsDir, d.name, "SKILL.md"), "utf8")};
        } catch {
            return {skill: d.name, content: ""};
        }
    });
    const tmplEntries: { skill: string; content: string }[] = [];
    for (const d of skillDirs) {
        try {
            tmplEntries.push({skill: d.name, content: readFileSync(join(skillsDir, d.name, "SKILL.md.tmpl"), "utf8")});
        } catch { /* 无模板的目录不收 */
        }
    }
    // scripts/ 带子目录(generators/preamble),必须递归;bin/lib 平铺,递归对其无副作用。
    const tsFiles: { path: string; content: string }[] = [];
    for (const dir of ["bin", "lib", "scripts"]) {
        for (const f of readdirSync(join(ROOT, dir), {recursive: true}) as string[]) {
            if (f.endsWith(".ts")) {
                tsFiles.push({path: `${dir}/${f}`, content: readFileSync(join(ROOT, dir, f), "utf8")});
            }
        }
    }
    return {binNames, skillEntries, tmplEntries, tsFiles};
}

/** 类型检查门。 */
function gateTypecheck(): GateResult {
    return {name: "typecheck (tsc --noEmit)", ok: run(["bunx", "tsc", "--noEmit"])};
}

/** lint 门:目前只强制一条 curly:all(所有控制语句带大括号),见 eslint.config.mjs。 */
function gateLint(): GateResult {
    return {name: "lint (eslint)", ok: run(["bunx", "eslint", "."])};
}

/** 构建门:build 内部已含名册对账 + 无残留占位符两道关;退出码即结论。 */
function gateBuild(): GateResult {
    return {name: "build + SC-6 reconcile", ok: run(["bun", "scripts/build-skills.ts"])};
}

/** 同步门:build 后 skills/ 若有改动 = 之前提交的是陈旧 SKILL.md(忘了 rebuild)。 */
function gateSkillMdSync(): GateResult {
    const dirty = quiet(["git", "diff", "--quiet", "--", "skills/"]) !== 0;
    return {
        name: "SKILL.md in sync with .tmpl",
        ok: !dirty,
        note: dirty ? "skills/ changed after rebuild — was stale; review & commit" : undefined,
    };
}

/** 死命令门:每个 bin/*.ts 必须被某个 skill 真实调用(不限文件名前缀)。 */
function gateDeadCommands(ctx: CheckContext): GateResult {
    const dead = deadCommands(ctx.binNames, ctx.skillEntries.map((e) => e.content));
    return {
        name: "no dead commands",
        ok: dead.length === 0,
        note: dead.length ? `dead: ${dead.join(", ")}` : undefined,
    };
}

/** frontmatter 卫生门:任何 skill 顶层 version 字段都不允许(应在 metadata 下)。 */
function gateTopLevelVersion(ctx: CheckContext): GateResult {
    const offenders = topLevelVersionOffenders(ctx.skillEntries);
    return {
        name: "no top-level version in frontmatter (use metadata.version)",
        ok: offenders.length === 0,
        note: offenders.length ? `offenders: ${offenders.join(", ")}` : undefined,
    };
}

/** preamble 接线门:tier 声明与 {{PREAMBLE}} 占位符必须成对且 token 恰一个。 */
function gatePreambleWiring(ctx: CheckContext): GateResult {
    const gaps = preambleWiringGaps(ctx.tmplEntries);
    return {
        name: "preamble wiring (tier ⟺ exactly one {{PREAMBLE}})",
        ok: gaps.length === 0,
        note: gaps.length ? gaps.join(", ") : undefined,
    };
}

/** preamble 授权门:带 preamble 的 skill 必授权 AskUserQuestion(升级检查会调它)。 */
function gatePreambleAuq(ctx: CheckContext): GateResult {
    const gaps = preambleAuqGaps(ctx.tmplEntries);
    return {
        name: "preamble-tier grants AskUserQuestion",
        ok: gaps.length === 0,
        note: gaps.length ? `missing AUQ: ${gaps.join(", ")}` : undefined,
    };
}

/** codex 收口门:除 parax-codex.ts 外不得裸调 codex exec(统一走适配器)。
 *  扫描面 = 模板源 + bin/lib/scripts 全部 .ts + hosts 的 .ts(钩子不在 tsFiles 里,单独补读);
 *  文案豁免与自身排除在 rawCodexExecOffenders 内处理。 */
function gateRawCodexExec(ctx: CheckContext): GateResult {
    const files: { path: string; content: string }[] = ctx.tmplEntries.map(
        (e) => ({path: `skills/${e.skill}/SKILL.md.tmpl`, content: e.content}),
    );
    files.push(...ctx.tsFiles);
    for (const f of readdirSync(join(ROOT, "hosts"), {recursive: true}) as string[]) {
        if (f.endsWith(".ts")) {
            files.push({path: `hosts/${f}`, content: readFileSync(join(ROOT, "hosts", f), "utf8")});
        }
    }
    const offenders = rawCodexExecOffenders(files);
    return {
        name: "no raw codex exec outside parax-codex.ts (use the unified adapter)",
        ok: offenders.length === 0,
        note: offenders.length ? `offenders: ${offenders.join(", ")}` : undefined,
    };
}

/** 流程符合性门:主链 skill 必须仍真实调用其契约命令(防散文化/脱钩漂移),契约表 = SKILL_REQUIRED_CALLS。 */
function gateFlowConformance(ctx: CheckContext): GateResult {
    const getContent = (skill: string): string =>
        ctx.skillEntries.find((e) => e.skill === skill)?.content ?? "";
    const gaps = missingRequiredCalls(SKILL_REQUIRED_CALLS, getContent);
    return {
        name: "flow conformance (skill→command matrix)",
        ok: gaps.length === 0,
        note: gaps.length ? gaps.map((g) => `${g.skill}:[${g.missing.join(",")}]`).join("; ") : undefined,
    };
}

/** 基线占位符门:构建产物用了 <base> 的 skill 必须带基线探测命令的真实调用。 */
function gateBasePlaceholder(ctx: CheckContext): GateResult {
    const gaps = basePlaceholderGaps(ctx.skillEntries);
    return {
        name: "base placeholder has provider (<base> ⟹ parax-base-branch call)",
        ok: gaps.length === 0,
        note: gaps.length ? `offenders: ${gaps.join(", ")}` : undefined,
    };
}

/** 文档引用门:skill 文档里提到的 bin/lib/scripts/*.ts 必须真实存在(防幽灵引用)。 */
function gateDocFileRefs(ctx: CheckContext): GateResult {
    const gaps = docFileRefOffenders(ctx.skillEntries, (p) => existsSync(join(ROOT, p)));
    return {
        name: "doc file refs exist (no phantom bin/lib paths)",
        ok: gaps.length === 0,
        note: gaps.length ? gaps.map((g) => `${g.skill}:[${g.missing.join(",")}]`).join("; ") : undefined,
    };
}

/** 注释三禁门:bin/lib/scripts 全部 .ts 的注释 + .tmpl 正文,命中违禁 token 即红。
 *  本文件定义禁令清单、必然含违禁词,跳过自检;.tmpl 正文只禁外部引用 + 历史痕迹
 *  (规格编号是模板的合法教学内容,不禁)。 */
function gateCommentBans(ctx: CheckContext): GateResult {
    const offenders: string[] = [];
    for (const {path, content} of ctx.tsFiles) {
        if (path === "scripts/skill-check.ts") {
            continue;
        }
        const hits = commentBanHits(content);
        if (hits.length) {
            offenders.push(`${path}(${hits.length})`);
        }
    }
    const TMPL_BANS = COMMENT_BANS.slice(0, 2);
    const skillsDir = join(ROOT, "skills");
    if (existsSync(skillsDir)) {
        for (const f of readdirSync(skillsDir, {recursive: true}) as string[]) {
            if (!f.endsWith(".tmpl")) {
                continue;
            }
            const raw = readFileSync(join(skillsDir, f), "utf8");
            // 去 frontmatter(--- 到 ---)和围栏块,剩下的是模板正文
            const body = raw.replace(/^---[\s\S]*?---\n/m, "").replace(/```[\s\S]*?```/g, "");
            for (const line of body.split("\n")) {
                if (TMPL_BANS.some((re) => re.test(line))) {
                    offenders.push(`skills/${f}`);
                    break;
                }
            }
        }
    }
    return {
        name: "comment bans (no external refs / history / spec phases)",
        ok: offenders.length === 0,
        note: offenders.length ? offenders.join(", ") : undefined,
    };
}

/** 生成器接线门:每个 gen-*.ts 必须接进 index.ts 或 gen-preamble.ts,否则写了白写。 */
function gateGeneratorsWired(): GateResult {
    const dangling = danglingGenerators();
    return {
        name: "generators wired (every gen-*.ts reachable from index.ts or gen-preamble.ts)",
        ok: dangling.length === 0,
        note: dangling.length ? dangling.join(", ") : undefined,
    };
}

/** 声明顺序门:bin/lib/scripts 每个 .ts 的类型/常量都必须在函数之前。 */
function gateDeclarationOrder(ctx: CheckContext): GateResult {
    const offenders = declarationOrderOffenders(ctx.tsFiles);
    return {
        name: "declaration order (types & consts before functions)",
        ok: offenders.length === 0,
        note: offenders.length ? offenders.join(", ") : undefined,
    };
}

/** 跑一条子命令,继承 stdio,返回是否 exit 0。 */
function run(cmd: string[]): boolean {
    return Bun.spawnSync(cmd, {cwd: ROOT, stdout: "inherit", stderr: "inherit"}).exitCode === 0;
}

/** 安静跑(只看退出码,不打输出)。 */
function quiet(cmd: string[]): number {
    return Bun.spawnSync(cmd, {cwd: ROOT, stdout: "ignore", stderr: "ignore"}).exitCode;
}

/** 给命令喂 stdin 并抓回它打印的内容(顺带返回退出码,给那些不能只看退出码判断的检查用)。 */
function capture(cmd: string[], stdin: Buffer): { code: number; out: string } {
    const p = Bun.spawnSync(cmd, {cwd: ROOT, stdin, stdout: "pipe", stderr: "ignore"});
    return {code: p.exitCode ?? -1, out: p.stdout ? p.stdout.toString() : ""};
}

/** 样本一致性检查:拿真实的 codex 输出样本喂给 parse,核对解析出来的关键字段对不对。
 *  两个作用:一是防解析逻辑被改坏,二是 codex 输出格式一变就当场报警——照 test/fixtures/README.md
 *  重抓样本、定点修。不管 parse 退出码是几都解析它打印的内容:出错样本本就以非零码退出,不能拿退出码判成败。 */
function gateFixtureParse(): GateResult {
    const dir = join(ROOT, "test", "fixtures");
    const parse = (jsonl: string, stderr: string): string =>
        capture(["bun", "bin/parax-codex.ts", "parse", stderr], readFileSync(join(dir, jsonl))).out;
    const fails: string[] = [];
    try {
        const ok = JSON.parse(parse("codex-exec-ok.jsonl", "test/fixtures/codex-exec-ok.stderr.txt"));
        if (!ok.agent_text) {
            fails.push("ok: empty agent_text");
        }
        if (!ok.session_id) {
            fails.push("ok: missing session_id");
        }
        const t = ok.tokens;
        // 样本里 input/output 是真实的非零数:这里要求 > 0(而不只是"是个数字"),这样万一字段被改了名、
        // 适配器兜出个 0,也会被这条网住;cached/reasoning 只要求是正常数字(它们可能本来就是 0)。
        const finite = (n: unknown): boolean => typeof n === "number" && Number.isFinite(n);
        if (!t) {
            fails.push("ok: tokens null (usage missing or drifted)");
        } else if (!(finite(t.input_tokens) && t.input_tokens > 0 && finite(t.output_tokens) && t.output_tokens > 0)) {
            fails.push("ok: input/output tokens not positive numbers");
        } else if (!(finite(t.cached_input_tokens) && finite(t.reasoning_output_tokens))) {
            fails.push("ok: cached/reasoning tokens not finite numbers");
        }
        const err = JSON.parse(parse("codex-exec-error.jsonl", "test/fixtures/codex-exec-error.stderr.txt"));
        if (typeof err.error_reason !== "string" || !err.error_reason.includes("invalid_request_error")) {
            fails.push("error: error_reason missing server message");
        }
        // xhigh 档输出结构一样:答案照常解析;思考过程不单独发消息,只体现在用量计数里(样本里是正数)
        const xh = JSON.parse(parse("codex-exec-xhigh.jsonl", "test/fixtures/codex-exec-xhigh.stderr.txt"));
        if (!xh.agent_text) {
            fails.push("xhigh: empty agent_text");
        }
        if (!xh.tokens || !(xh.tokens.reasoning_output_tokens > 0)) {
            fails.push("xhigh: reasoning_output_tokens not > 0");
        }
        // 恢复对话会回到原来那次:resume 样本恢复的正是 ok 样本那一轮,所以对话编号必须逐字相同
        const rs = JSON.parse(parse("codex-exec-resume.jsonl", "test/fixtures/codex-exec-resume.stderr.txt"));
        if (!rs.session_id || rs.session_id !== ok.session_id) {
            fails.push("resume: session_id != resumed thread");
        }
        const rss = JSON.parse(parse("codex-exec-resume-stdin.jsonl", "test/fixtures/codex-exec-resume-stdin.stderr.txt"));
        if (!rss.agent_text || !rss.session_id) {
            fails.push("resume-stdin: missing agent_text or session_id");
        }
        // 去重锁:ok 样本里 2 条命令各自"开始/做完"出现两次,只收"做完"那条 → 正好 2 条
        const cmdLines = String(ok.trace ?? "").match(/\[codex ran\] /g)?.length ?? 0;
        if (cmdLines !== 2) {
            fails.push(`ok: ${cmdLines} trace command lines, want 2 (item.started dedup broken?)`);
        }
        if (ok.malformed_lines !== 0) {
            fails.push("ok: malformed_lines != 0");
        }
    } catch (e) {
        fails.push(`parse output not JSON — ${(e as Error).message}`);
    }
    return {
        name: "codex fixtures parse (adapter ⟺ real JSONL)",
        ok: fails.length === 0,
        note: fails.length ? fails.join("; ") : undefined,
    };
}

function main(): void {
    const results: GateResult[] = [];
    for (const gate of TOOL_GATES) {
        results.push(gate());
    }
    // 事实读取必须晚于构建门,理由见 buildContext 的说明
    const ctx = buildContext();
    for (const gate of FACT_GATES) {
        results.push(gate(ctx));
    }

    process.stdout.write("\n=== check ===\n");
    for (const r of results) {
        process.stdout.write(`  [${r.ok ? "✓" : "✗"}] ${r.name}${r.note ? ` — ${r.note}` : ""}\n`);
    }
    const allOk = results.every((r) => r.ok);
    process.stdout.write(allOk ? "\nALL PASS\n" : "\nFAILED\n");
    process.exit(allOk ? 0 : 1);
}

if (import.meta.main) {
    main();
}
