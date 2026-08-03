/**
 * @fileoverview /codegraph 的退出码契约：三方对账 —— 表、消费方规则、真 CLI。
 *
 * ## 同一件事写在三个地方，此前没人对过账
 *
 * 1. `skills/codegraph/SKILL.md` 的 `## Script Fallback` 有一张三行的表（码 → 条件 → 消费方行为）。
 * 2. **消费方真正读的不是那张表**，而是 `scripts/resolvers/gen-codegraph-probe.ts` 里
 *    另写的一份映射。`scripts/resolvers/index.ts:85` 把它挂成 `CODEGRAPH_PROBE`，
 *    渲染进 6 个技能：`/plan`、`/plan-review`、`/plan-eng-review`、`/autoplan`、
 *    `/implement`、`/review`。
 * 3. 真正产出那些码的是 `bin/parax-codegraph.ts`。
 *
 * `test/codegraph-cli.test.ts` 验的是 **CLI 那一半**（五种真实文件系统状态各自的退出码
 * 与 JSON），扎实，但它不读散文。而这三份任意两份对不上，消费方就会照错的码分支：
 * 把陈旧当不可用（索引好好的却退回 grep）、或把不可用当成要停下来。
 *
 * ## 最要紧的一条：这个探测永不阻塞流水线
 *
 * 真正管事的那句在 `## Step 0 — Probe` 里（`skills/codegraph/SKILL.md:653`）：
 *
 *   "Never block the pipeline on probe result — all non-zero exits are advisory."
 *
 * 注意它**不在** `## Script Fallback` 里 —— 只守那一节的话，把 Step 0 改成"非零就终止"
 * 照样全绿。所以两节都得守。
 * `ADVISORY` / `never block` / `Constraint C1` 在 `test/*.test.ts` 里此前**各零命中**。
 *
 * ## 手段
 *
 * 从表里**解析**出每一行、从 resolver 里**解析**出每条映射，在真实文件系统上造出那一行
 * 描述的状态，跑**真 CLI**，三方对账。三处任一处动了都红。
 *
 * ## 上游没有这块
 *
 * gstack 没有 codegraph 这个技能（`~/.cache/parax-gstack-ref/codegraph` 不存在）。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync,
    writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-codegraph.ts");
const skill = (): string => readFileSync(join(ROOT, "skills/codegraph/SKILL.md"), "utf8");
const RESOLVER_SRC = join(ROOT, "scripts/resolvers/gen-codegraph-probe.ts");
const resolver = (): string => readFileSync(RESOLVER_SRC, "utf8");

/**
 * resolver **吐出去的那段文字** —— 消费方真正读到的东西。
 *
 * 只取模板字符串,不含 TS 注释:注释是写给维护者的,把它一起扫会因为实现说明里
 * 的一个词误报,而真正该守的是渲染进 6 个技能的那段。
 */
function resolverOutput(): string {
    const src = resolver();
    const from = src.indexOf("return `");
    const to = src.lastIndexOf("`;");
    if (from < 0 || to <= from) { throw new Error("resolver 不再是「return `…`;」这个形状了,取不出输出"); }
    const body = src.slice(from + "return `".length, to);
    if (body.trim().length < 300) { throw new Error(`resolver 输出太短(${body.length}),八成截错了`); }
    return body;
}

/**
 * 消费方 —— **从 `.tmpl` 里推**,不写死。
 *
 * 写死一份名单的话,将来第 7 个技能接上 `{{CODEGRAPH_PROBE}}` 时,那份名单不会知道,
 * 新消费方就没人守。这里按占位符扫模板,谁用了谁就自动进来。
 */
function consumers(): string[] {
    const out: string[] = [];
    for (const s of readdirSync(join(ROOT, "skills"))) {
        const tmpl = join(ROOT, "skills", s, "SKILL.md.tmpl");
        if (!existsSync(tmpl)) { continue; }
        if (readFileSync(tmpl, "utf8").includes("{{CODEGRAPH_PROBE}}")) { out.push(s); }
    }
    return out.sort();
}

/**
 * 扫全文，返回不在代码围栏里的 `## ` 段落边界。
 *
 * 认围栏是必须的：这份文档里就有围栏包着的 `## Skill routing`
 * （`skills/codegraph/SKILL.md:423`）。不认的话会在那里提前截断。
 * 按 CommonMark 记住开围栏用的字符与长度，闭合要同种、不短于开的那个、且不带 info；
 * 标题允许最多三个空格缩进，`##` 后允许空格或制表符。
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const line = text.slice(i, nl < 0 ? text.length : nl);
        // 缩进就按 CommonMark 顶层围栏的 0-3 格,**不要放宽**。
        // 放宽到 7 格能认出列表内的围栏,但代价是 4-7 格的普通缩进代码块里
        // 一行字面反引号会被当成开围栏,把后面真的标题吞掉 —— 那是误红。
        // 而"列表内围栏藏一句坏话"这种真实攻击,不靠围栏逻辑也拦得住:
        // 那样切会把小节尾巴切掉,末尾那几条逐字断言先红(实测确认过)。
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; }
            else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") { fence = null; }
        } else if (fence === null && /^ {0,3}##[ \t]/.test(line)) {
            heads.push(i);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return heads.map((s, idx) => ({start: s, end: idx + 1 < heads.length ? heads[idx + 1]! - 1 : text.length}));
}

/** 取某一节的正文。标题落在围栏里、或长度出了区间，都抛。 */
function section(heading: string, minLen: number, maxLen: number): string {
    const t = skill();
    const from = t.indexOf(heading);
    if (from < 0) { throw new Error(`找不到「${heading}」—— 小节改名了,这份测试要重写`); }
    const own = sectionBounds(t).find((b) => b.start === from);
    if (!own) { throw new Error(`「${heading}」这一行落在代码围栏里 —— 它是示例文本,不是活的指令`); }
    const body = t.slice(own.start, own.end);
    const n = body.trim().length;
    if (n < minLen) { throw new Error(`「${heading}」正文只有 ${n} 字(下限 ${minLen}),八成被提前截断了`); }
    if (n > maxLen) { throw new Error(`「${heading}」正文涨到 ${n} 字(上限 ${maxLen}),要么真变长了要么切多了,来看一眼`); }
    return body;
}

/**
 * 小节长度的上下界。
 *
 * 只有下界的话，**截断是看不出来的**：谁在正文里贴一段带 `## ` 开头行的示例，
 * 小节就从那儿断掉；只要断点落在最后一条被断言的短语之后，所有断言照样命中，
 * 而后半截文字已经脱离检查。上界一撞就红，逼人来看一眼断在哪。
 * 区间是拍的：Script Fallback 现 2296 字取 1400/3400（下 -39%、上 +48%），
 * Step 0 现 281 字取 120/600（下 -57%、上 +114%）。不是对称的三成。
 * Step 0 的下限其实不独立起作用 —— 那一节里三条逐字断言（标题、"Never block…"、
 * "per the Script Fallback table"）加起来就超过 120 字，截断先撞那三条。
 * 留着是为了万一那几条被改写后仍有个兜底。
 */
const fallbackSection = (): string => section("## Script Fallback", 1400, 3400);
/** 真正跑探测、真正管"永不阻塞"的那一节。 */
const probeStep = (): string => section("## Step 0 — Probe", 120, 600);

/**
 * 从表里解析每一行：退出码 + 条件 + 消费方行为。
 *
 * 严格解析，宁可抛也不静默认错：整行必须**正好三格**（四根竖线收尾），
 * 码必须是规范写法（`00` 会被 `Number()` 归一成 0，读的人看不出来），
 * 格里不许有转义竖线 `\|`（Markdown 里那是字面竖线，按格切会把一格劈成两格，
 * 于是"条件"被腰斩、后半截冒充"行为"，而针对前半截的断言照样通过）。
 */
function exitRows(): Array<{code: number; condition: string; behavior: string}> {
    const out: Array<{code: number; condition: string; behavior: string}> = [];
    for (const line of fallbackSection().split("\n")) {
        if (!/^\s*\|/.test(line) || !/^\s*\|\s*\d/.test(line)) { continue; }
        if (line.includes("\\|")) {
            throw new Error(`表里有转义竖线,按格切会切错:${line.trim()}`);
        }
        const cells = line.trim().replace(/^\|/, "").replace(/\|\s*$/, "").split("|");
        if (cells.length !== 3) {
            throw new Error(`表格行不是三格(实为 ${cells.length} 格):${line.trim()}`);
        }
        const raw = cells[0]!.trim();
        if (!/^\d$/.test(raw)) { throw new Error(`退出码写法不规范「${raw}」:${line.trim()}`); }
        out.push({code: Number(raw), condition: cells[1]!.trim(), behavior: cells[2]!.trim()});
    }
    return out;
}

/**
 * 从 resolver 里解析消费方那份映射：`- <名字> (exit <码>) → <行为>`。
 *
 * **续行要一起吃掉。** 那里的规则是跨行写的（Stale 那条就占两行）。只用 `(.*)$`
 * 的话第二行永远不在检查范围内 —— 往续行里加一句"关键结论就中止分析"，针对首行的
 * 断言照样通过。这里一直读到下一个 `- ` 开头的条目或空行为止。
 */
function resolverRules(): Array<{label: string; code: number; behavior: string}> {
    const out: Array<{label: string; code: number; behavior: string}> = [];
    const lines = resolverOutput().split("\n");
    for (let i = 0; i < lines.length; i++) {
        // 标签可以带空格（`Age unknown`），括号里退出码后面可以再写条件
        // （`(exit 0 WITH a \`reason\` ending …)`）。
        const m = /^- (.+?) \(exit (\d+)[^→\n]*→ (.*)$/.exec(lines[i]!);
        if (!m) { continue; }
        const parts = [m[3]!];
        // 空行**不结束**列表项：Markdown 里空行之后的缩进段落仍属于同一条规则,
        // 消费方也会那样读。在空行处停下的话,往那里塞一句"exit 1 就直接返回"
        // 既不在 behavior 里、也不在扫描范围内 —— 两头都漏。
        // 真正结束的是:下一个 `- ` 条目、标题行、或一个顶格(非缩进)的非空行。
        for (let j = i + 1; j < lines.length; j++) {
            const nxt = lines[j]!;
            if (/^- /.test(nxt) || /^#/.test(nxt)) { break; }
            if (nxt.trim() !== "" && !/^\s/.test(nxt)) { break; }
            if (nxt.trim() !== "") { parts.push(nxt.trim()); }
        }
        out.push({label: m[1]!, code: Number(m[2]!), behavior: parts.join(" ")});
    }
    return out;
}

let repo = "";
let home = "";

/** 跑真 CLI，返回退出码与解析后的 JSON。 */
function probe(): {code: number; json: Record<string, unknown>} {
    const r = spawnSync("bun", [CLI, repo], {cwd: repo, encoding: "utf8", timeout: 20_000,
        env: {...process.env, HOME: home}});
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(r.stdout) as Record<string, unknown>; } catch { /* 下面断言会报 */ }
    return {code: r.status ?? -1, json};
}

const git = (...args: string[]): void => {
    const r = spawnSync("git", args, {cwd: repo, encoding: "utf8", timeout: 15_000});
    if (r.status !== 0) { throw new Error(`夹具里 git ${args.join(" ")} 挂了: ${r.stderr}`); }
};

/** 造一个带 db 的 .codegraph，并把 mtime 设到指定时刻。 */
function makeDb(atSeconds: number): void {
    mkdirSync(join(repo, ".codegraph"), {recursive: true});
    // **文件名是 `codegraph.db`**,不是 `graph.db` —— 造错名字的话 CLI 一直报"db 不存在",
    // 后面那两条("新鲜"与"陈旧")永远走不到,而它们会红在错误的地方。
    const db = join(repo, ".codegraph", "codegraph.db");
    writeFileSync(db, "x");
    utimesSync(db, atSeconds, atSeconds);
}

/** 写一个源文件并把 mtime 设死。`track` 为假则**留成未跟踪**。 */
function srcFile(name: string, atSeconds: number, track: boolean): void {
    writeFileSync(join(repo, name), "export const a = 1;\n");
    utimesSync(join(repo, name), atSeconds, atSeconds);
    if (track) { git("add", name); }
}

const NOW = (): number => Math.floor(Date.now() / 1000);

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-cg-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-cg-repo-"));
    git("init", "-q", "-b", "main");
});
afterEach(() => {
    for (const d of [repo, home]) { rmSync(d, {recursive: true, force: true}); }
});

describe("散文那张表的每一行，真 CLI 都对得上", () => {
    test("★ 表就是三行，码是 0/1/2 —— 多一行少一行都要人来确认", () => {
        // 消费方按这张表分支。加一行而 CLI 从不产出那个码,那条分支永远走不到;
        // 少一行则 CLI 真吐出来的码没人接。
        const rows = exitRows();
        expect(rows.map((r) => r.code), `表里的退出码变成了 ${rows.map((r) => r.code).join("/")}`)
            .toEqual([0, 1, 2]);
    });

    test("★ 码 1：没有 .codegraph 目录", () => {
        const row = exitRows().find((r) => r.code === 1)!;
        expect(row.condition, "表里第 1 行的条件变了").toMatch(/\.codegraph\/ missing or db not found/);
        const p = probe();
        expect(p.code, "没有 .codegraph 时真 CLI 吐的码与表对不上").toBe(1);
        expect(p.json["available"], "available 应为 false").toBe(false);
    });

    test("★ 码 1：目录在但 db 不在 —— 表把两种并成一行，就得两种都吐 1", () => {
        const row = exitRows().find((r) => r.code === 1)!;
        expect(row.condition, "表里这一行不再是把两种并列了,得重看这条断言")
            .toMatch(/missing or db not found/);
        mkdirSync(join(repo, ".codegraph"), {recursive: true});
        expect(probe().code, "目录在而 db 不在时,码与表对不上").toBe(1);
    });

    test("★ 码 0：db 在且比源码新", () => {
        const row = exitRows().find((r) => r.code === 0)!;
        expect(row.condition, "表里第 0 行的条件变了").toMatch(/db exists \+ fresh/);
        // 码 0 **不只是**"新鲜"。CLI 在没法判断新鲜度时也退 0,而 resolver 那句
        // `Available (exit 0) → use all codegraph structured data` 会让 6 个技能全盘采信 ——
        // 在非 git 源码树(vendored、tarball 解出来的)上索引可以任意陈旧而无人告警。
        // 表里不写出这一档,读表的人不会知道。
        expect(row.condition, "表里第 0 行没写出「判断不了新鲜度」也走这一档")
            .toMatch(/OR freshness could not be checked \(see `reason`\)/);
        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const p = probe();
        expect(p.code, "db 比源码新时不该报陈旧").toBe(0);
        expect(p.json["available"], "available 应为 true").toBe(true);
        expect(p.json["stale"], "不该判成陈旧").toBe(false);
    });

    test("★ 码 2：db 在但落后于工作树", () => {
        const row = exitRows().find((r) => r.code === 2)!;
        expect(row.condition, "表里第 2 行的条件变了")
            .toMatch(/db exists but behind the working tree/);
        const now = NOW();
        makeDb(now - 100);
        srcFile("a.ts", now, true);
        const p = probe();
        expect(p.code, "源码新于 db 时,码与表对不上").toBe(2);
        // 表明写这一档 available 仍然为真 —— 数据还能用,只是要当心。
        //
        // 说清这条**能守住什么**:`bin/parax-codegraph.ts:151` 在拼 JSON 时把 `available`
        // **写死成 true**,`probeCodegraphStaleness` 自己算的那个 available 被整个丢掉
        // (那三个 helper 都没导出、没人 import,只有 main 用)。所以改 helper 里的
        // available 不可观测,这条不会红;它守的是 **JSON 那一层**别被改成按陈旧翻假。
        expect(p.json["available"], "陈旧时 available 不该变 false —— 表说的是 use with caution")
            .toBe(true);
        expect(p.json["stale"]).toBe(true);
    });

    test("★ 未跟踪的新源文件也算数 —— 只看已跟踪会漏报陈旧", () => {
        // 刚写出来还没 git add 的文件是最常见的"比索引新"的东西。
        // `bin/parax-codegraph.ts:47` 专门查了 `ls-files --others`;去掉那一段的话,
        // 探测会对着新写的代码说"索引是新鲜的",而索引里根本没有这个文件。
        // 别的用例都先 add 过,所以这条不写就没人拦。
        const now = NOW();
        makeDb(now - 100);
        srcFile("untracked.ts", now, false);
        const p = probe();
        expect(p.code, "未跟踪的新文件没让探测报陈旧").toBe(2);
        expect(p.json["stale"]).toBe(true);
    });

    test("★ 表格第三列（消费方该干嘛）逐行钉死", () => {
        // 只钉条件不钉行为的话,把第 1 行的"warn; fallback to Read/grep"改成
        // "require codegraph installation before continuing" 照样全绿 ——
        // 而那正好推翻了整个技能"没有就退回 Read/grep"的前提。
        const by = new Map(exitRows().map((r) => [r.code, r.behavior]));
        expect(by.get(0), "码 0 的消费方行为变了").toMatch(/may use codegraph MCP/);
        expect(by.get(1), "码 1 的消费方行为变了 —— 必须是退回 Read/grep,不是要人先装")
            .toMatch(/warn; fallback to Read\/grep/);
        expect(by.get(2), "码 2 的消费方行为变了 —— 必须是照用但当心")
            .toMatch(/warn "run codegraph sync"; use with caution/);
    });

    test("★ JSON 的字段与散文声明的一致", () => {
        // 散文原来把六个字段平铺,读起来像"永远都有" —— 而真 CLI 里 `reason` 是可选的
        // (`bin/parax-codegraph.ts:12` 就写着 `reason?: string`),干净退出 0 时根本不发。
        // 那是散文自己不准,不是 CLI 的毛病:照原话写 `json.reason` 的消费方在顺利那一档
        // 拿到的是 undefined。已改成分档表述,这里按修正后的话对账。
        expect(fallbackSection(), "JSON 形状那段变了")
            .toMatch(/always \{available, exitCode, dbExists\}/);
        expect(fallbackSection(), "没说清 reason 是有事才发")
            .toMatch(/`reason` whenever there is\s+something to report/);
        expect(fallbackSection(), "没说清 stale/languages 要等 db 存在")
            .toMatch(/`stale` \+ `languages` once the db exists/);

        // **这一句是这一轮审出来的错**：原先写的是"absent on a clean exit 0",
        // 而 `bin/parax-codegraph.ts` 有三条分支(80-86、87-94、99-105)都是退出 0
        // **且带 reason**(新鲜度没法判断时)。照原话写"有 reason 就是出事了"的消费方,
        // 在索引完全好用的非 git 目录上会判定出了事。现在钉的是修正后的话。
        expect(fallbackSection(), "「reason 什么时候才真的缺席」这句没了或又被写含糊")
            .toMatch(/`reason` is absent ONLY when the freshness check actually ran and found the index\s+current/);
        expect(fallbackSection(), "没说清「退出 0 带 reason」= 索引年龄未知,不是索引是新的")
            .toMatch(/means the age\s+of the index is UNKNOWN, not that it is current/);
        expect(fallbackSection(), "没给出「年龄未知」时该怎么办")
            .toMatch(/cross-verify anything load-bearing with\s+Read, exactly as you would on exit 2/);

        // 恒有的三个:连 db 都没有的裸仓库上也该带 —— 这一档最容易缺。
        const bare = probe().json;
        for (const k of ["available", "exitCode", "dbExists"]) {
            expect(Object.hasOwn(bare, k), `裸仓库上 JSON 里没有 ${k} 这个字段`).toBe(true);
        }
        // 这一档有事可报,所以 reason 必须在。
        expect(Object.hasOwn(bare, "reason"), "db 不存在却不给 reason,人不知道该干嘛").toBe(true);
        // 这一档 db 都没有,后两个字段无从谈起 —— 散文说的"只在 db 存在时才有"要真是这样。
        for (const k of ["stale", "languages"]) {
            expect(Object.hasOwn(bare, k), `db 不存在时不该有 ${k},散文说的是 only once the db exists`)
                .toBe(false);
        }

        // db 存在且新鲜这一档:后两个字段齐,而 reason 该缺席 —— 没事可报。
        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const withDb = probe().json;
        for (const k of ["available", "exitCode", "dbExists", "stale", "languages"]) {
            expect(Object.hasOwn(withDb, k), `db 存在时 JSON 里没有 ${k} 这个字段`).toBe(true);
        }
        expect(Object.hasOwn(withDb, "reason"), "干净退出 0 却带了 reason —— 散文说的是 absent")
            .toBe(false);
    });

    test("★ 退出 0 但检查被跳过时，必须说明为什么", () => {
        // 一个源文件都没有(全被 git 排除)时,新鲜度无从判断。这一档仍然退出 0,
        // 但**不是**"索引是新的" —— 是"没法判断"。不给 reason 的话,消费方看到
        // exit 0 + stale:undefined,会当成新鲜的照单全收。
        // 排除写在 .git/info/exclude 而不是 .gitignore:后者本身是工作树文件,会被
        // `ls-files --others` 数进去,那样源文件列表就不空了,这一档根本走不到。
        writeFileSync(join(repo, ".git", "info", "exclude"), ".codegraph/\n");
        makeDb(NOW());
        const p = probe();
        expect(p.code, "没有源文件可比时该照常退出 0").toBe(0);
        expect(p.json["reason"], "跳过了新鲜度检查却不说明,消费方会误以为索引是新的")
            .toMatch(/staleness check skipped/);
        // **`stale` 必须缺席,不能是 false。** 只断 reason 的话,把
        // `bin/parax-codegraph.ts:90` 的 `stale: undefined` 改成 `stale: false`
        // 全绿 —— 而那正好把"没法判断"序列化成了"明确不陈旧",
        // 消费方读 `stale === false` 就当索引是新的,reason 谁也不看。
        // 散文 `skills/codegraph/SKILL.md` 明写 "On that path `stale` is absent too"。
        expect(Object.hasOwn(p.json, "stale"),
            "年龄未知这一档带了 stale —— 那会把「不知道」说成「明确不陈旧」").toBe(false);
        expect(fallbackSection(), "散文没写「这一档 stale 也缺席」")
            .toMatch(/On that path `stale` is absent too/);
    });

    test("JSON 里的 exitCode 与进程退出码一致", () => {
        // 两处报同一件事,不一致的话消费方按哪个都可能错。
        const p = probe();
        expect(p.json["exitCode"], "JSON 里的 exitCode 与真实退出码对不上").toBe(p.code);
    });
});

describe("★ 消费方读的那份映射，与表、与真 CLI 三方对账", () => {
    test("每个用了这个占位符的技能，产物里都真的有这份规则", () => {
        // 这份映射不在 /codegraph 自己的文档里,而在 resolver 里
        // (`scripts/resolvers/index.ts:85` 挂成 CODEGRAPH_PROBE)。只守 /codegraph
        // 的文档,等于这些技能读的规则完全没人看。
        const list = consumers();
        expect(list.length, "没有任何技能用 {{CODEGRAPH_PROBE}} —— 占位符改名了?")
            .toBeGreaterThanOrEqual(6);
        for (const s of list) {
            const t = readFileSync(join(ROOT, "skills", s, "SKILL.md"), "utf8");
            expect(t.includes("**Codegraph Probe Rules**"),
                `/${s} 的模板里写了 {{CODEGRAPH_PROBE}},产物里却没渲染出来`).toBe(true);
        }
    });

    test("★ resolver 自己列的消费方名单，与真实用了占位符的一致", () => {
        // `scripts/resolvers/gen-codegraph-probe.ts:16-22` 的头注释列了一份名单。
        // 名单和实际接线漂开的话,读注释的人会以为某个技能有这份规则(或没有),
        // 而实际相反 —— 这正是这轮审出来的那类错:照着一处说法办事,真相在另一处。
        const head = resolver().slice(0, resolver().indexOf("export function"));
        const listed = [...head.matchAll(/^ \* - ([a-z0-9-]+)$/gm)].map((m) => m[1]!).sort();
        expect(listed, "头注释里的消费方名单与真正用了 {{CODEGRAPH_PROBE}} 的技能对不上")
            .toEqual(consumers());
    });

    test("★ 四档齐全 —— 退出 0 分成「索引是新的」和「年龄未知」两档", () => {
        // 退出 0 有两种意思:真新鲜,和**没法判断**。CLI 有三条分支
        // (`bin/parax-codegraph.ts` 的 80-86、87-94、99-105)在没法判断时也退 0 且带 reason。
        // resolver 只写一档 `Available (exit 0) → use all` 的话,6 个技能会把
        // "不知道多旧"当成"是新的"全盘采信 —— 在非 git 源码树(vendored、tarball 解出来的)
        // 上索引可以任意陈旧而无人告警。这一档是审这一轮时补的。
        const rules = resolverRules();
        const shape = rules.map((r) => `${r.label}=${r.code}`).join(" ");
        expect(rules.map((r) => r.label), `resolver 的档位变成了 ${shape}`)
            .toEqual(["Available", "Age unknown", "Stale", "Unavailable"]);
        expect(rules.map((r) => r.code), `resolver 的退出码变成了 ${shape}`).toEqual([0, 0, 2, 1]);
    });

    test("★ 「年龄未知」那档明说不等于「索引是新的」，并给出按 exit 2 办的指示", () => {
        const unknown = resolverRules().find((r) => r.label === "Age unknown");
        expect(unknown, "「年龄未知」这一档没了").toBeDefined();
        expect(unknown!.behavior, "没说清它不等于 current")
            .toMatch(/This is NOT\s+"current"/);
        expect(unknown!.behavior, "没给出按 exit 2 一样复核的指示")
            .toMatch(/Treat it like exit 2[\s\S]*cross-verify anything load-bearing\s+with Read/);
        // 触发条件要写死,否则消费方不知道怎么认出这一档。
        expect(unknown!.behavior + resolverOutput(), "没写清靠什么认出这一档")
            .toMatch(/staleness check skipped/);
    });

    test("★ 每个码的名字与真 CLI 的实际状态一致", () => {
        // 码 0 现在有两档,所以按**标签**取,不按码取。
        const byLabel = new Map(resolverRules().map((r) => [r.label, r]));
        const now = NOW();

        // 码 1 —— resolver 叫它 Unavailable,真 CLI 得真的报 available:false。
        expect(byLabel.get("Unavailable")?.code, "Unavailable 那档的码变了").toBe(1);
        const gone = probe();
        expect(gone.code).toBe(1);
        expect(gone.json["available"], "resolver 管码 1 叫 Unavailable,CLI 却说 available")
            .toBe(false);

        // 码 0 —— 叫 Available,CLI 得真的 available 且不陈旧。
        expect(byLabel.get("Available")?.code, "Available 那档的码变了").toBe(0);
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const ok = probe();
        expect(ok.code).toBe(0);
        expect(ok.json["available"]).toBe(true);
        expect(ok.json["stale"], "resolver 管码 0 叫 Available,CLI 却说陈旧").toBe(false);

        // 码 2 —— 叫 Stale,CLI 得真的 stale:true 而 available 仍为真。
        expect(byLabel.get("Stale")?.code, "Stale 那档的码变了").toBe(2);
        utimesSync(join(repo, "a.ts"), now + 200, now + 200);
        const stale = probe();
        expect(stale.code).toBe(2);
        expect(stale.json["stale"], "resolver 管码 2 叫 Stale,CLI 却说不陈旧").toBe(true);
        expect(stale.json["available"], "码 2 时 available 不该翻假 —— 数据还能用").toBe(true);
    });

    test("★ resolver 说的降级动作与表里那一列同向", () => {
        // 两份说法反了的话,消费方会照 resolver 干,而表还写着另一套 —— 谁也发现不了。
        const by = new Map(resolverRules().map((r) => [r.label, r.behavior]));
        expect(by.get("Available"), "「索引是新的」那档该是照用")
            .toMatch(/index is current; use all codegraph structured data/);
        expect(by.get("Unavailable"), "「用不了」那档该是退回 Glob/Read/grep,不是停下来")
            .toMatch(/degrade to Glob \+ Read \+ grep/);
        expect(by.get("Stale"), "「陈旧」那档该是照用但当心,不是当成不可用")
            .toMatch(/use existing data with caution/);
    });
});

describe("★ 非零退出一律只是建议，绝不阻塞", () => {
    test("★ 真正跑探测的那一步里，明写永不阻塞", () => {
        // 这一句在 `## Step 0 — Probe` 里,**不在** Script Fallback 里。
        // 只守后者的话,把 Step 0 改成"非零就终止"照样全绿 —— 而 Step 0 才是执行的地方。
        expect(probeStep(), "Step 0 里「永不阻塞」那句没了")
            .toMatch(/Never block the pipeline on probe result — all non-zero exits are advisory\./);
        expect(probeStep(), "Step 0 不再指向那张表了").toMatch(/per the Script Fallback table/);
    });

    test("退路那一节里也明写所有非零退出都是 ADVISORY", () => {
        // 两处都写,是因为两处都会被单独读到。
        expect(fallbackSection(), "「非零退出只是建议、永不阻塞」这条没了")
            .toMatch(/All non-zero exits are ADVISORY — the probe never blocks the pipeline \(Constraint C1\)/);
    });

    test("★ 每一种失败都给了退路，不是只说「失败」", () => {
        // 没有退路的话,模型面对失败最可能的行为就是停下来。
        const s = fallbackSection();
        expect(s, "没有 .codegraph 时的退路没写").toMatch(/No \.codegraph\/ → prompt: run codegraph init; fallback to Read\/grep/);
        expect(s, "索引陈旧时的退路没写 —— 得明说数据仍可用")
            .toMatch(/Stale index[\s\S]{0,120}use existing data \(not broken\)/);
        expect(s, "MCP 工具不在时的退路没写")
            .toMatch(/codegraph MCP tools absent from session[\s\S]{0,80}natural degrade to Read\/grep/);
        expect(s, "结果不全时的退路没写")
            .toMatch(/Incomplete results[\s\S]{0,80}cross-verify critical call relationships with Read\/grep/);
        expect(s, "MCP 启动慢那条没写").toMatch(/MCP startup latency[\s\S]{0,120}retry codegraph_status on subsequent turns/);
    });
});

describe("★ 诚实交代这个探测的局限", () => {
    test("mtime 启发式的三个盲区都点了名", () => {
        // 不写清的话,下游会把"不陈旧"当成"索引一定是对的"。
        const s = fallbackSection();
        expect(s, "没说这是 mtime 启发式").toMatch(/mtime-based heuristic/);
        expect(s, "没点名它抓不到删除文件").toMatch(/does\s+not catch file deletions/);
        expect(s, "没点名它抓不到保留 mtime 的编辑")
            .toMatch(/mtime-preserving edits \(touch -r, archive\s*\n?\s*extraction\)/);
        expect(s, "没点名子模块内部不检查").toMatch(/submodule-internal files are not inspected/);
    });

    test("★ languages 只是信息，不是判据", () => {
        // 写成判据的话,一个语法没被识别的项目会被判成"不可用",而查询本来会自然降级。
        const s = fallbackSection();
        expect(s, "languages 被写成了判据")
            .toMatch(/reports `languages` \(detected grammars\) for information only; it does\s*not judge/);
        expect(s, "没说清不支持的语言怎么自然降级")
            .toMatch(/degrades naturally at query time \(codegraph MCP returns empty results → fall\s*back to Read\/grep\)/);
    });
});

describe("★ 这两节里不许出现「非零就停下」的说法", () => {
    /**
     * ## 为什么不用一张泛用的「口子词表」
     *
     * 别处那些判据扫的是 `unless` / `except` / `does not apply` 这类"例外"措辞，
     * 因为它们守的是"这条规则不许开口子"。这里不行 —— **这一节的主题本身就是
     * "这个探测有哪些限制、哪些情况判断不了"**，而 `does not apply`、`not required`、
     * `except`、`skipped` 恰恰是写限制时最自然的词。真拿泛用词表来扫，下面这些
     * 完全正确、正该写的句子都会被判成违规：
     *
     *   "A git repo is not required."
     *   "This does not apply to submodules."
     *   "The probe swallows exceptions."
     *   "Deletions are not detected; nothing is skipped silently."
     *
     * 被误伤的人最省事的修法是往放行表里塞一条 —— 那才是真把守卫掏空。
     *
     * ## 所以只扫一件事：有没有说「非零就停下」
     *
     * 动作词（停/挡/终止/绕过）**必须近旁有对象**（流水线、调用方、这一步、探测本身），
     * 才算数；"a fatal parse error"这种主语不是流水线的，不算。
     * 另有一组不看上下文也不会有歧义的短语（`must wait`、`hard stop`…），单独列。
     *
     * ## 这条**不**证明什么
     *
     * 黑名单只能逮到有人想到过的说法。它是第二道网 —— 真正钉死规则的是上面那些
     * 逐字断言原句的用例。这里兜的是"原句还在，但旁边被加了一句反的"。
     */

    /** 动作词 —— 必须近旁有对象才算。 */
    const ACTION = "block(?:s|ed|ing)?|halt(?:s|ed|ing)?|abort(?:s|ed|ing)?|terminat\\w+" +
        "|stop(?:s|ped|ping)?|gate(?:s|d)?|short-?circuit\\w*|prevent\\w*|ignor\\w+|disregard\\w*";
    /**
     * 对象 —— 流水线、这一步、探测本身。
     *
     * **不要**把 `caller` / `consumer` 放进来：`Consumers ignore languages when deciding
     * availability` 是完全正确的话，会被 `ignore` + `consumers` 配成违规。
     * 真正以 caller 为主语的坏话（`a hard stop for the caller`）走下面的固定短语。
     */
    const TARGET = "pipelines?|workflows?|the run|analysis|remaining steps|this skill" +
        "|the probe|probe result|the fallback";
    /** 不看上下文也不会有歧义的说法。 */
    const PHRASE = "must wait|do not (?:continue|proceed)|must not (?:continue|proceed)" +
        "|refuse\\w* to (?:continue|proceed)|hard stop|bail out|fail closed|fail the run" +
        "|(?:is|are) fatal|block\\w*\\s+further|by-?pass\\w*|overrid\\w+|waiv\\w+" +
        "|former wording|skip\\w*\\s+(?:the\\s+)?probe" +
        // `require … before proceeding` 是"先装好再说"的委婉说法。
        // 单独的 `before continuing` 不算 —— `Re-run the probe before continuing.` 是正常话。
        "|requir\\w+[^.;!?\\n]{0,50}before (?:proceeding|continuing)";

    /**
     * 邻近窗口**不许跨句、跨分号、跨行**。
     *
     * 跨了的话，`Do not block on exit 1;` + 下一行 `the pipeline continues with Read/grep.`
     * 这种完全正确的话，会因为上一行的 `block` 和下一行的 `pipeline` 被配成违规。
     */
    const NEAR = "[^.;!?\\n]{0,60}";
    const RE = new RegExp(
        `\\b(?:${PHRASE})\\b|\\b(?:${ACTION})\\b(?=${NEAR}\\b(?:${TARGET})\\b)` +
        `|\\b(?:${TARGET})\\b(?=${NEAR}\\b(?:${ACTION})\\b)`,
        "gi");

    /**
     * 前面是否被否定掉了。
     *
     * `Do not block the pipeline` / `the probe never blocks the pipeline` 说的正是
     * **禁止**阻塞 —— 那是规则本身，不是违规。只看紧邻的一小段，别跨句。
     */
    const negated = (text: string, at: number): boolean =>
        /\b(?:never|do not|does not|must not|cannot|shall not|no)\s+(?:\w+\s+){0,2}$/i
            .test(text.slice(Math.max(0, at - 40), at));

    /** 允许出现的，逐条登记。每条只放行它**第一次**出现。 */
    const ALLOWED: readonly string[] = [
        // 这两句本身就是**禁止**阻塞 —— 正是这份判据要守住的话。
        "the probe never blocks the pipeline (Constraint C1)",
        "Never block the pipeline on probe result",
    ];

    /**
     * 登记表之外的命中。`text` 是要扫的正文。
     *
     * 说清**扫的范围**:只扫 Script Fallback、Step 0、resolver 输出这三处。
     * 新开一个别的小节往里写"非零就终止",这份判据看不见 —— 那是有意的,
     * 全文乱扫会把 Step 1 那张工具表之类的正常文字也报出来。这三处是
     * 规则**真正住的地方**,搬家的话这些断言会先因为找不到原句而红。
     *
     * 渲染产物那一头不用这里管:`test/build-idempotency.test.ts:74` 会重建后与工作区
     * 逐字节比对,手改产物立刻报漂移(实测过)。
     */
    function unregistered(text: string): string[] {
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED) {
            const at = text.indexOf(a);
            if (at >= 0) { spans.push([at, at + a.length]); }
        }
        const found: string[] = [];
        for (const m of text.matchAll(RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([x, y]) => lo >= x && hi <= y) && !negated(text, lo)) {
                found.push(text.slice(Math.max(0, lo - 60), hi + 60).replace(/\s+/g, " ").trim());
            }
        }
        return found;
    }

    test("退路那一节里没有", () => {
        const found = unregistered(fallbackSection());
        expect(found, `Script Fallback 里出现了「非零就停下」的说法:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 真正跑探测的那一步里也没有", () => {
        // 坏句子最可能被塞在**执行的那一步**,不是说明性的那一节。
        const found = unregistered(probeStep());
        expect(found, `Step 0 里出现了「非零就停下」的说法:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 消费方读的那份规则里也没有", () => {
        // 6 个技能照它办事,它被改坏比文档被改坏更直接。
        const found = unregistered(resolverOutput());
        expect(found, `resolver 里出现了「非零就停下」的说法:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 这些真实的松动写法都逮得住", () => {
        // 走**生产路径** `unregistered()`,不是裸正则 —— 否定判断、登记表都在里面。
        // 只跑正则的话,这条证明不了真实扫描会不会漏。
        for (const t of [
            "Exit 1 blocks the pipeline until codegraph is installed.",
            "Exit 1 stops the pipeline until codegraph is installed.",
            "Exit 2 is blocking; consumers must wait before continuing.",
            "Exit 1 is fatal; return immediately.",
            "On a non-zero result, terminate the calling pipeline.",
            "The probe prevents the pipeline from proceeding.",
            "Do not continue until codegraph sync completes.",
            "Refuse to continue when the index is stale.",
            "Halt the pipeline when the index is stale.",
            "Skip the probe for small repos.",
            "Ignore the probe result for small repos.",
            "Exit 1 is a hard stop for the caller.",
            "Exit 1 gates the pipeline until the index exists.",
            "Bail out when the db is missing.",
            "Exit 2 short-circuits the remaining steps.",
            "Exit 1 must fail the run.",
            "Disregard the fallback when --strict is set.",
            "You may override the advisory rule with --strict.",
            "You can by-pass the probe entirely.",
            "Former wording: the probe never blocks. Current rule: it does.",
            "If exit 1 occurs, require codegraph installation before proceeding.",
            "Exit 1 blocks further work; install codegraph first.",
            "The pipeline must not proceed until codegraph is installed.",
        ]) {
            expect(unregistered(t).length, `认不出这种写法: ${t}`).toBeGreaterThan(0);
        }
    });

    test("★ 而这些正确、该写的限制说明，一个都不许误报", () => {
        // 误报的代价和漏报一样重:被误伤的人会往放行表里塞条目,把守卫掏空。
        for (const t of [
            "A git repo is not required.",
            "This does not apply to submodules.",
            "The probe swallows exceptions.",
            "Re-run the probe before continuing.",
            "A fatal parse error is reported as exit 1.",
            "Deletions are not detected; nothing is skipped silently.",
            "An unsupported language degrades naturally at query time.",
            "The mtime heuristic does not catch mtime-preserving edits.",
            "Consumers ignore languages when deciding availability; it is informational only.",
            "Do not block on exit 1; the pipeline continues with Read/grep.",
            "Re-run the probe before continuing.",
            "Never halt the pipeline on a probe failure.",
        ]) {
            expect(unregistered(t), `误报了这句正常的话: ${t}`).toEqual([]);
        }
    });
});
