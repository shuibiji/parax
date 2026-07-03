/**
 * @fileoverview 仓库一致性检查(dev 工具)。把提交前要手敲的几条合成一条:bun run check。
 * 多项一致性关:测试 / 类型 / lint / 构建+名册对账 / SKILL.md 同步 / 无死命令 / 流程符合性。
 * 触发:手动(提交前);将来有 CI 时由 workflow 调。非 hook、非后台。
 */
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {scanOrphanExports} from "./orphan-scan.ts";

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

/** 纯逻辑:bin 命令名里,没有任何 skill 内容以 `bin/<名>` 真实调用的 = 死命令。 */
// 注意:必须匹配真实路径 bin/<名>,不是裸名——否则会被 preamble 里 "e.g. slug" 这种提及骗到。
export function deadCommands(binNames: string[], skillContents: string[]): string[] {
    /** 基础设置类 bin,供 CLI 直接使用,不通过 skill 模板调用。 */
    const INFRA_BINS = new Set(["parax-config", "parax-hooks"]);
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
export function declarationOrderOffenders(files: { path: string; content: string }[]): string[] {
    const offenders: string[] = [];
    for (const {path, content} of files) {
        const stripped = content
            .replace(/\/\*[\s\S]*?\*\//g, "")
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

// 导出符号 vs 生产引用扫描:防"测试在测但实际没人用"的假活跃函数(孤儿方法)。
// 只扫 lib/(共享库最容易被测试骗),不扫 bin/(main() 就是消费方)。
export function orphanExports(): string[] {
    return scanOrphanExports(ROOT)
        .filter((s) => s.kind === "orphan" || s.kind === "test-only")
        .map((s) => `${s.file}:${s.name}`);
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
        if (path.endsWith("parax-codex.ts")) {
            continue;
        } // 适配器自身是唯一允许点
        // 命中独立的 `codex exec`(命令调用),不误伤说明行(行内反引号或 shell 注释)。
        // 仅匹配作为命令出现的 `codex exec`:直接搜子串即可,适配器已排除。
        if (/\bcodex exec\b/.test(content)) {
            out.push(path);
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

/** 跑一条子命令,继承 stdio,返回是否 exit 0。 */
function run(cmd: string[]): boolean {
    return Bun.spawnSync(cmd, {cwd: ROOT, stdout: "inherit", stderr: "inherit"}).exitCode === 0;
}

/** 安静跑(只看退出码,不打输出)。 */
function quiet(cmd: string[]): number {
    return Bun.spawnSync(cmd, {cwd: ROOT, stdout: "ignore", stderr: "ignore"}).exitCode;
}

function main(): void {
    const results: { name: string; ok: boolean; note?: string }[] = [];

    results.push({name: "typecheck (tsc --noEmit)", ok: run(["bunx", "tsc", "--noEmit"])});
    // lint:目前只强制一条 curly:all(所有控制语句带大括号),见 eslint.config.mjs。
    results.push({name: "lint (eslint)", ok: run(["bunx", "eslint", "."])});
    // build 内部已含名册对账 + 无残留占位符两道关;退出码即结论。
    results.push({name: "build + SC-6 reconcile", ok: run(["bun", "scripts/build-skills.ts"])});

    // ④ build 后 skills/ 若有改动 = 之前提交的是陈旧 SKILL.md(忘了 rebuild)。
    const dirty = quiet(["git", "diff", "--quiet", "--", "skills/"]) !== 0;
    results.push({
        name: "SKILL.md in sync with .tmpl",
        ok: !dirty,
        note: dirty ? "skills/ changed after rebuild — was stale; review & commit" : undefined,
    });

    // ⑤ 死命令:每个 bin/*.ts 是否被某个 skill 真实调用(不限文件名前缀)。
    const binNames = readdirSync(join(ROOT, "bin"))
        .filter((f) => f.endsWith(".ts"))
        .map((f) => f.replace(/\.ts$/, ""));
    const skillsDir = join(ROOT, "skills");
    const skillContents = readdirSync(skillsDir, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => {
            try {
                return readFileSync(join(skillsDir, d.name, "SKILL.md"), "utf8");
            } catch {
                return "";
            }
        });
    const dead = deadCommands(binNames, skillContents);
    results.push({
        name: "no dead commands",
        ok: dead.length === 0,
        note: dead.length ? `dead: ${dead.join(", ")}` : undefined
    });

    // 带名字的 skill 正文(读构建产物 SKILL.md),供 adapter 段落 / 顶层 version 两道关用。
    const skillEntries = readdirSync(skillsDir, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => {
            try {
                return {skill: d.name, content: readFileSync(join(skillsDir, d.name, "SKILL.md"), "utf8")};
            } catch {
                return {skill: d.name, content: ""};
            }
        });

    // ⑤c frontmatter 卫生:任何 skill 顶层 version 字段都不允许(应在 metadata 下)。
    const verOffenders = topLevelVersionOffenders(skillEntries);
    results.push({
        name: "no top-level version in frontmatter (use metadata.version)",
        ok: verOffenders.length === 0,
        note: verOffenders.length ? `offenders: ${verOffenders.join(", ")}` : undefined,
    });

    // tmpl 源文本(带 skill 名),供 preamble 接线 / 裸 codex exec 两道关用。
    const tmplEntries: { skill: string; content: string }[] = [];
    for (const d of readdirSync(skillsDir, {withFileTypes: true})) {
        if (!d.isDirectory()) {
            continue;
        }
        const tmpl = join(skillsDir, d.name, "SKILL.md.tmpl");
        try {
            tmplEntries.push({skill: d.name, content: readFileSync(tmpl, "utf8")});
        } catch { /* none */
        }
    }

    // ⑤d′ preamble 接线:tier 声明与 {{PREAMBLE}} 占位符必须成对且 token 恰一个。
    const wiringGaps = preambleWiringGaps(tmplEntries);
    results.push({
        name: "preamble wiring (tier ⟺ exactly one {{PREAMBLE}})",
        ok: wiringGaps.length === 0,
        note: wiringGaps.length ? wiringGaps.join(", ") : undefined,
    });

    // ⑤d″ preamble-tier ⟹ AskUserQuestion:带 preamble 的 skill 必授权 AUQ(升级检查会调它)。
    const auqGaps = preambleAuqGaps(tmplEntries);
    results.push({
        name: "preamble-tier grants AskUserQuestion",
        ok: auqGaps.length === 0,
        note: auqGaps.length ? `missing AUQ: ${auqGaps.join(", ")}` : undefined,
    });

    // ⑤d 不变量:除 parax-codex.ts 外不得裸调 codex exec(统一走适配器)。扫模板源 + 构建占位符源。
    const codexScanFiles: { path: string; content: string }[] = tmplEntries.map(
        (e) => ({path: `skills/${e.skill}/SKILL.md.tmpl`, content: e.content}),
    );
    try {
        codexScanFiles.push({
            path: "scripts/build-skills.ts",
            content: readFileSync(join(ROOT, "scripts/build-skills.ts"), "utf8")
        });
    } catch { /* none */
    }
    const rawExec = rawCodexExecOffenders(codexScanFiles);
    results.push({
        name: "no raw codex exec outside parax-codex.ts (use the unified adapter)",
        ok: rawExec.length === 0,
        note: rawExec.length ? `offenders: ${rawExec.join(", ")}` : undefined,
    });

    // ⑥ 流程符合性:主链 skill 是否仍调用其契约命令(防散文化/脱钩漂移)。
    const getContent = (skill: string): string => {
        try {
            return readFileSync(join(skillsDir, skill, "SKILL.md"), "utf8");
        } catch {
            return "";
        }
    };
    const gaps = missingRequiredCalls(SKILL_REQUIRED_CALLS, getContent);
    results.push({
        name: "flow conformance (skill→command matrix)",
        ok: gaps.length === 0,
        note: gaps.length ? gaps.map((g) => `${g.skill}:[${g.missing.join(",")}]`).join("; ") : undefined,
    });

    // ⑥a′ 基线占位符提供者:构建产物用了 <base> 的 skill 必须带基线探测命令调用。
    const baseGaps = basePlaceholderGaps(skillEntries);
    results.push({
        name: "base placeholder has provider (<base> ⟹ parax-base-branch call)",
        ok: baseGaps.length === 0,
        note: baseGaps.length ? `offenders: ${baseGaps.join(", ")}` : undefined,
    });

    // ⑥b 文档文件引用:skill 文档里提到的 bin/lib/scripts/*.ts 必须真实存在(防幽灵引用)。
    const refGaps = docFileRefOffenders(skillEntries, (p) => existsSync(join(ROOT, p)));
    results.push({
        name: "doc file refs exist (no phantom bin/lib paths)",
        ok: refGaps.length === 0,
        note: refGaps.length ? refGaps.map((g) => `${g.skill}:[${g.missing.join(",")}]`).join("; ") : undefined,
    });

    // ⑦ 注释三禁:递归扫 bin/lib/scripts/test 全部 .ts 的注释,有违禁 token 即红。
    // 必须递归:子目录(如 scripts/generators/)不递归就是盲区,禁令名存实亡。
    const banOffenders: string[] = [];
    for (const d of ["bin", "lib", "scripts"]) {
        for (const f of readdirSync(join(ROOT, d), {recursive: true}) as string[]) {
            if (!f.endsWith(".ts")) {
                continue;
            }
            if (d === "scripts" && f === "skill-check.ts") {
                continue; // 本文件定义禁令清单,必然含这些词,跳过自检
            }
            const hits = commentBanHits(readFileSync(join(ROOT, d, f), "utf8"));
            if (hits.length) {
                banOffenders.push(`${d}/${f}(${hits.length})`);
            }
        }
    }
    // .tmpl 正文禁外部项目引用 + 历史痕迹(规格编号是合法教学内容,不禁)
    const TMPL_BANS = COMMENT_BANS.slice(0, 2); // 只取外部引用 + 历史痕迹,不取规格编号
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
                    banOffenders.push(`skills/${f}`);
                    break;
                }
            }
        }
    }
    results.push({
        name: "comment bans (no external refs / history / spec phases)",
        ok: banOffenders.length === 0,
        note: banOffenders.length ? banOffenders.join(", ") : undefined,
    });

    // ⑧ 孤儿导出:lib/ 里有没有"测试在测但生产没人调"的假活跃符号。
    const orphans = orphanExports();
    results.push({
        name: "no orphan exports (lib symbols reachable from prod)",
        ok: orphans.length === 0,
        note: orphans.length ? orphans.join(", ") : undefined,
    });

    // ⑨ 生成器接线:每个 gen-*.ts 必须接进 index.ts 或 gen-preamble.ts,否则写了白写。
    const dangling = danglingGenerators();
    results.push({
        name: "generators wired (every gen-*.ts reachable from index.ts or gen-preamble.ts)",
        ok: dangling.length === 0,
        note: dangling.length ? dangling.join(", ") : undefined,
    });

    // ⑩ 顶层声明顺序:bin/lib/scripts 每个 .ts 的类型/常量都必须在函数之前。
    // scripts/ 带子目录(generators/preamble),必须递归;bin/lib 今天平铺,递归对其无副作用。
    const declFiles: { path: string; content: string }[] = [];
    for (const d of ["bin", "lib", "scripts"]) {
        for (const f of readdirSync(join(ROOT, d), {recursive: true}) as string[]) {
            if (f.endsWith(".ts")) {
                declFiles.push({path: `${d}/${f}`, content: readFileSync(join(ROOT, d, f), "utf8")});
            }
        }
    }
    const declOffenders = declarationOrderOffenders(declFiles);
    results.push({
        name: "declaration order (types & consts before functions)",
        ok: declOffenders.length === 0,
        note: declOffenders.length ? declOffenders.join(", ") : undefined,
    });

    // 汇总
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
