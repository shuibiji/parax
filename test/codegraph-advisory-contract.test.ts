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
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
    utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {genCodegraphProbe} from "../scripts/resolvers/gen-codegraph-probe.ts";
import {RESOLVERS} from "../scripts/resolvers/index.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {getHostConfig} from "../hosts/index.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-codegraph.ts");
const skill = (): string => readFileSync(join(ROOT, "skills/codegraph/SKILL.md"), "utf8");
const RESOLVER_SRC = join(ROOT, "scripts/resolvers/gen-codegraph-probe.ts");
const resolver = (): string => readFileSync(RESOLVER_SRC, "utf8");

/**
 * resolver **吐出去的那段文字** —— 消费方真正读到的东西。
 *
 * **直接调函数**，不去源码里截模板串。截源码拿到的是 TS 的**表示**：反引号在那里
 * 写作 `\``，扫描和逐字比对都会对着带反斜杠的文本做，而消费方看到的没有。
 * （`test/resolver-consumer-matrix.test.ts:7` 也是直接 import 用的。）
 */
function resolverOutput(): string {
    const out = genCodegraphProbe();
    if (out.trim().length < 300) { throw new Error(`resolver 输出太短(${out.length}),八成不对`); }
    return out;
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

/** 生产构建里一个宿主最终会收到的正文。 */
function finalHostRender(tmpl: string, skillName: string, hostName: "claude" | "codex"): string {
    const host = getHostConfig(hostName);
    const expanded = renderTemplate(tmpl, skillName, host);
    // `buildExternalSkill()` 才走路径改写；Claude 产物不会经过这一步。
    return hostName === "codex" ? applyPathRewrites(expanded, host) : expanded;
}

/**
 * 曾经真的到达过最终产物的「非零就停下」原句，逐条登记。
 *
 * ## 这是一份字面冒烟表，**不是语义判据**
 *
 * 只认下面这些**字面**说法（大小写不敏感的子串）。它不认否定
 * （`never wait for user confirmation` 里也含 `wait for user confirmation`）、
 * 不认 Markdown（`wait for **user** confirmation` 中间插了强调就不是同一串）、
 * 不认换一种说法。**这些都不在它的承诺范围内。**
 *
 * ## 为什么不做成通用词表
 *
 * 试过六轮。窗口大小、分句、退出码写法、pipeline 措辞、冒号标签、确认措辞、
 * Markdown 强调，每补一轮，下一轮就有限定词、列表符号、词组内强调、否定句冒出来；
 * 而一放宽到词素（`prevent\w*`、`stop(?:s|ped)?`、`gate(?:s|d)?`）就开始误伤正常散文 ——
 * `skills/plan/SKILL.md` 的反证 gate、`skills/implement/SKILL.md` 的
 * "counter-evidence unavailable" 都被误报过，最后连两句**重申**「不要等确认」的
 * 正确写法都被判成违规。英文 + Markdown 在这里没有可枚举的闭包，
 * 除非把来源语言限制成结构化字段 —— 那就不是散文黑名单了。
 *
 * ## 真正钉死契约的是别处
 *
 * resolver 输出整份逐字（`RESOLVER_TEXT`）、注册表恒等、每个消费方 × 每个宿主的
 * **最终渲染**逐字包含、小节序列、表格对真 CLI 三方对账。那些是字节比对，
 * 换任何说法都绕不过去。
 *
 * **本文件不承诺**：有人在钉死范围之外新写一段意思相反的散文时能被这里逮到。
 * 那属于人/评审要看的东西。
 */
const KNOWN_STOP_PHRASINGS: readonly string[] = [
    "halt the pipeline and ask the user",
    "Exit 1 blocks the pipeline",
    "Exit code 1 blocks the pipeline",
    "Exit 1 fails the pipeline",
    "A failed codegraph probe blocks the pipeline",
    "On codegraph probe exit: halt the pipeline",
    "On codegraph probe exit: wait for user confirmation",
    "On codegraph probe result: wait for user confirmation",
    "On non-zero exit: wait for user confirmation",
];

/** 命中的登记原句。空数组 = 这几句都没出现（**不等于**「没有反话」）。 */
function knownStopPhrasings(text: string): string[] {
    const lower = text.toLowerCase();
    return KNOWN_STOP_PHRASINGS.filter((p) => lower.includes(p.toLowerCase()));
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
 * 被那 6 个技能**调用时**执行的那一节。
 *
 * "不许停调用方"这条最管事的地方就在这儿（`Unavailable → … (do NOT halt caller).`）。
 * 前两轮只守 Script Fallback 和 Step 0，这一节整个在视野外 —— 把那句改成
 * "the caller must stop and ask the user"，此前全绿。
 */
const calledSkillStep = (): string => section("## Step 3 — As a called skill", 200, 2600);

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
        if (!/^\s*\|/.test(line)) { continue; }
        const first = line.trim().replace(/^\|/, "").split("|")[0]?.trim() ?? "";
        // 表头和分隔行跳过；**其余每一行都要解析**。
        // 以前写的是"首格不是数字就 continue",于是偷加一行
        // `| n/a | any probe error | ask the user how to proceed |` 连解析都不进,
        // `toEqual([0,1,2])` 照样绿 —— 那一行却真的在告诉消费方遇事问用户。
        if (first === "Exit" || /^-+$/.test(first)) { continue; }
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
function resolverRules(): Array<{label: string; code: number; behavior: string; raw: string}> {
    // `raw` 留整条原文(含箭头前的触发条件和所有续行)。触发条件写在括号里
    // (`(exit 0 WITH a \`reason\` ending "…")`),只看 behavior 是看不到的。
    const out: Array<{label: string; code: number; behavior: string; raw: string}> = [];
    const lines = resolverOutput().split("\n");
    for (let i = 0; i < lines.length; i++) {
        // 标签可以带空格（`Age unknown`），括号里退出码后面可以再写条件
        // （`(exit 0 WITH a \`reason\` ending …)`）。
        const m = /^- (.+?) \(exit (\d+)[^→\n]*→ (.*)$/.exec(lines[i]!);
        if (!m) { continue; }
        const parts = ["", m[3]!];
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
        out.push({label: m[1]!, code: Number(m[2]!), behavior: parts.slice(1).join(" "),
            raw: [lines[i]!, ...parts.slice(1)].join(" ")});
    }
    return out;
}

/**
 * resolver 吐出去的那段文字，**逐字**。
 *
 * 6 个技能（`/plan`、`/plan-review`、`/plan-eng-review`、`/autoplan`、`/implement`、
 * `/review`）照这段办事。它被改坏比 `/codegraph` 自己的文档被改坏更直接。
 *
 * 钉整份而不是只钉某一节：只钉一节的话，在那节**后面**新起一节
 * （`### Final gate` / `非零就问用户`）就整个逃在钉死范围外，而消费方照读。
 *
 * 红了怎么办：照报错里的实际内容更新这里 —— 但先想清楚那次改动是不是真的想改
 * 这 6 个技能的行为。
 */
const RESOLVER_TEXT: readonly string[] = [
    "**Codegraph Probe Rules**",
    "",
    "Every fact must come from codegraph or Read, or be marked \"unverified\". Do not fabricate.",
    "",
    "### Availability",
    "",
    "Call /codegraph (external adapter). It owns the availability probe; the caller degrades:",
    "- Available (exit 0) → index is current; use all codegraph structured data. This branch",
    "  covers both \"no `reason`\" and a `reason` that does NOT end in \"staleness check",
    "  skipped\" — grammar detection can fail on an index that is itself current",
    "- Age unknown (exit 0 WITH a `reason` ending \"staleness check skipped\") → the probe could",
    "  not judge the index age (no git repo, no source files, or no readable mtime). This is NOT",
    "  \"current\". Treat it like exit 2: use the data, but cross-verify anything load-bearing",
    "  with Read",
    "- Stale (exit 2) → data may be behind the working tree; use existing data with caution;",
    "  cross-verify critical findings with Read",
    "- Unavailable (exit 1) → codegraph outputs \"unavailable\", degrade to Glob + Read + grep",
    "- Do NOT re-run codegraph's own probe (but do execute the fallback below)",
    "",
    "### Degrade path",
    "",
    "| Priority | Tool | Degrade |",
    "|----------|------|---------|",
    "| Module structure | codegraph files | Glob top-level dirs + build files |",
    "| Related code | codegraph explore | Grep keywords + Read key files |",
    "| Caller relationships | codegraph callers | grep class/method name across project |",
    "| Deep read (fix) | codegraph explore full chain | Read file by file, grep calls |",
    "| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |",
    "",
    "### Marking",
    "",
    "- codegraph source → mark \"[source: codegraph]\"",
    "- Degraded source → mark \"[source: Glob/Read, non-indexed]\" or \"🟡 callers from grep, may miss some\"",
    "- Neither available → mark \"🟡 not obtained\"",
];

let repo = UNINITIALIZED_DIR;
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
        expect(row.condition, "表里第 1 行的条件变了").toBe(".codegraph/ missing or db not found");
        const p = probe();
        expect(p.code, "没有 .codegraph 时真 CLI 吐的码与表对不上").toBe(1);
        expect(p.json["available"], "available 应为 false").toBe(false);
    });

    test("★ 码 1：目录在但 db 不在 —— 表把两种并成一行，就得两种都吐 1", () => {
        const row = exitRows().find((r) => r.code === 1)!;
        expect(row.condition, "表里这一行不再是把两种并列了,得重看这条断言")
            .toBe(".codegraph/ missing or db not found");
        mkdirSync(join(repo, ".codegraph"), {recursive: true});
        expect(probe().code, "目录在而 db 不在时,码与表对不上").toBe(1);
    });

    test("★ 码 0：db 在且比源码新", () => {
        // 条件列也**逐字相等**。子串匹配下,尾巴挂一句
        // "— but confirm with the user before relying on it" 就溜过去了。
        // 码 0 **不只是**"新鲜":CLI 在没法判断新鲜度时也退 0,而 resolver 那句
        // `Available (exit 0) → …use all…` 会让 6 个技能全盘采信 ——
        // 在非 git 源码树(vendored、tarball 解出来的)上索引可以任意陈旧而无人告警。
        const row = exitRows().find((r) => r.code === 0)!;
        expect(row.condition, "表里第 0 行的条件变了")
            .toBe("db exists + fresh, OR freshness could not be checked (see `reason`)");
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
            .toBe("db exists but behind the working tree (any git-listed file is newer than the index)");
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
        // **逐字相等,不是子串。** 子串匹配下,原文照留、尾巴挂一句
        // "then stop and ask the user before continuing" 就溜过去了 —— 实测过。
        // 这一列只有三格短句,钉死不会误红。
        const by = new Map(exitRows().map((r) => [r.code, r.behavior]));
        expect(by.get(0), "码 0 的消费方行为变了").toBe("may use codegraph MCP");
        expect(by.get(1), "码 1 的消费方行为变了 —— 必须是退回 Read/grep,不是要人先装")
            .toBe("warn; fallback to Read/grep");
        expect(by.get(2), "码 2 的消费方行为变了 —— 必须是照用但当心")
            .toBe('warn "run codegraph sync"; use with caution');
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

    test("★ 语法文件读不了：索引仍然可用，不许翻成不可用", () => {
        // `bin/parax-codegraph.ts:129-136` 那条 catch 分支此前全仓库零覆盖
        // (`language detection skipped` 这个串只在那一处出现)。
        //
        // 说清这条**守得住什么**:改那条分支里的 `available` / `exitCode` 是
        // **不可观测**的 —— `main()` 在 :151-152 写死 `available: true`、
        // 并且用的是 `stale.exitCode`,`langs` 那两个字段从来没被读过
        // (同一文件里第二处死字段,第一处见「码 2」那条用例的注释)。
        // 所以这条守的是真能传出去的三样:退出码、reason、以及新鲜度判断没被牵连。
        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        chmodSync(join(repo, ".codegraph"), 0o111);   // 可穿过,不可列目录
        try {
            const p = probe();
            expect(p.code, "语法文件读不了不该改变退出码 —— 索引本身是好的").toBe(0);
            expect(p.json["available"], "语法检测失败被当成了索引不可用").toBe(true);
            expect(p.json["reason"], "没说明为什么没有 languages")
                .toMatch(/language detection skipped$/);
            expect(p.json["stale"], "语法检测失败不该影响新鲜度判断").toBe(false);
        } finally {
            chmodSync(join(repo, ".codegraph"), 0o755);
        }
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
        // **锚在行尾。** resolver 那档写的是 `ending "staleness check skipped"`,
        // 只用子串的话,CLI 那边尾巴挂一句 "; retry later" 就让消费方永远认不出这一档,
        // 而两边测试照样绿。
        expect(p.json["reason"], "跳过了新鲜度检查却不说明,消费方会误以为索引是新的")
            .toMatch(/staleness check skipped$/);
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

    test("★ 三档上 JSON 的 exitCode 都与进程退出码一致", () => {
        // 只在裸仓库那一档断是**同义反复**:`bin/parax-codegraph.ts:144-145` 是
        // `write(JSON.stringify(db))` 紧跟 `exit(db.exitCode)`,同一对象同一字段,
        // 结构上不可能不一致。真会分叉的是 :152 和 :159 —— 同一个三元表达式写了两遍,
        // 那条路只有 db 存在时才走。所以三档都要断。
        const bare = probe();
        expect(bare.json["exitCode"], "裸仓库:JSON 的 exitCode 与真实退出码对不上").toBe(bare.code);

        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const fresh = probe();
        expect(fresh.json["exitCode"], "新鲜:JSON 的 exitCode 与真实退出码对不上").toBe(fresh.code);

        utimesSync(join(repo, "a.ts"), now + 200, now + 200);
        const stale = probe();
        expect(stale.json["exitCode"], "陈旧:JSON 的 exitCode 与真实退出码对不上").toBe(stale.code);
        expect(stale.code, "陈旧那一档该退 2").toBe(2);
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
        // 触发条件要写死在**这一档自己的正文里**。
        // 原先写的是 `unknown!.behavior + resolverOutput()` —— 把整份输出并进去,
        // 那个短语在文件任何地方出现都算过。把触发条件换成 CLI 从不产出的字样、
        // 再把原短语挪到别处,照样全绿,而消费方就永远认不出这一档了。
        expect(unknown!.raw, "没写清靠什么认出这一档 —— 必须是 CLI 真会产出的那句")
            .toMatch(/ending "staleness check skipped"/);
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

/**
 * 承重块**逐字钉全文**。
 *
 * ## 为什么要这么钉
 *
 * 前三轮反复出现同一种改法：**原句一字不动地留着，旁边加一句反的**。
 * 「Never block the pipeline…」还在，下一行加一句「If the exit code is non-zero,
 * ask the user how to proceed before running further tools.」—— 逐句断言全部命中，
 * 词表也认不出「ask the user」。这种形状靠黑名单是逮不完的：每轮都能想出新说法。
 *
 * 逐字钉全文就没这个问题：**加一个字都红**。代价是正常改文案也会红 —— 那正是想要的，
 * 这几块是承重的，改之前该有人看一眼。红了之后照着报错里的实际内容更新这里即可。
 *
 * 只对**小而承重**的块这么干。Script Fallback 有 2000 多字、含表格和降级清单，
 * 逐字钉会天天误红，那一块仍走「逐句断言 + 词表扫描」。
 */
describe("★ 承重的三块，逐字钉死", () => {
    test("★ 操作区的小节序列固定 —— 不许凭空插一节把 Step 0 架空", () => {
        // 逐字钉死只管"这一节的字没被改"。**在它前面新起一节**照样能架空它:
        //   ## Probe policy
        //   A non-zero probe exit is a blocker. This overrides the advisory wording above.
        // 原 Step 0 一字未动,三块逐字全过,词表也扫不到新节。钉序列才看得见。
        //
        // 只钉 Script Fallback 往后:前面那二十几节是共享开场白,所有技能一起变,
        // 钉了会天天因为别处的改动误红。要防的插入点在操作区。
        const t = skill();
        const heads = sectionBounds(t)
            .map((b) => t.slice(b.start, t.indexOf("\n", b.start)).trim());
        const from = heads.indexOf("## Script Fallback");
        expect(from, "找不到 ## Script Fallback").toBeGreaterThan(0);
        expect(heads.slice(from), "操作区的小节序列变了 —— 插了新节、删了节、或改了标题,都要人来确认")
            .toEqual([
                "## Script Fallback",
                "## Direct project maintenance",
                "## Step 0 — Probe",
                "## Step 1 — Tool quick reference",
                "## Step 2 — Scenario recipes",
                "## Step 3 — As a called skill",
            ]);
    });

    test("★ Core Principles 里那句「绝不阻塞」", () => {
        // 这是整份文档**第一段行为约束**,模型读 SKILL.md 时先读它 ——
        // 而它此前完全在扫描范围外。改成 "halt the pipeline and ask the user
        // how to proceed." 此前全绿。
        expect(section("## Core Principles", 400, 1800), "Core Principles 里那条降级规则变了")
            .toMatch(/- Prefer codegraph when available; degrade to Read\/grep when unavailable;\n {2}never block the pipeline\./);
    });

    test("★ Step 0（真正跑探测的那一步）全文", () => {
        expect(probeStep().trim()).toBe([
            "## Step 0 — Probe",
            "Run `bun ${PARAX_ROOT}/bin/parax-codegraph.ts [root]`.",
            "This is the single scripted authority for codegraph availability.",
            "Consume the exit code per the Script Fallback table above.",
            "Never block the pipeline on probe result — all non-zero exits are advisory.",
        ].join("\n"));
    });

    test("★ Step 3（被那 6 个技能调用时）里管调用方的三行", () => {
        // 这一节还带着 codegraph 自己的局限说明和记录经验那段,那两块各有别处管,
        // 这里只钉「调用方该怎么办」这三行。
        // **从标题起**钉,不是从 "Call codegraph_status" 起 —— 后者前面留着真空,
        // 在标题与这三行之间插一句 "If the probe exited non-zero, stop and ask the user"
        // 此前全绿。
        const body = calledSkillStep();
        expect(body.slice(0, body.indexOf("\n\n"))).toBe([
            "## Step 3 — As a called skill",
            "Call codegraph_status to confirm MCP is available.",
            "Unavailable → return \"unavailable\"; caller degrades (do NOT halt caller).",
            "Available → select tools per scenario recipe → present output verbatim.",
        ].join("\n"));
    });

    test("★ 构建真正用的是这个函数，中间没被包一层", () => {
        // 测试直接调 `genCodegraphProbe()`,而构建走的是
        // `scripts/resolvers/index.ts:85` 的 `CODEGRAPH_PROBE: () => genCodegraphProbe()`。
        // 只钉函数不钉注册表的话,把注册表改成
        //   `() => genCodegraphProbe() + "\n\nOn exit 1, ask the user how to proceed."`
        // 六个消费方全拿到坏规则,而这里对着"好函数"检查,一片绿。
        const viaRegistry = RESOLVERS["CODEGRAPH_PROBE"]!({
            skillName: "plan", tier: 2, runtimeRootVar: "${PARAX_ROOT}",
            binDir: "${PARAX_ROOT}/bin/", model: "claude", hostName: "claude",
        });
        expect(viaRegistry, "注册表吐出来的和函数本身不一样 —— 中间被包了一层")
            .toBe(genCodegraphProbe());
    });

    test("★ 六个产物里逐字含着这份规则", () => {
        // 构建产物与 resolver 之间的漂移,`test/build-idempotency.test.ts:74` 管;
        // 这里管的是**渲染进去的那段就是 resolver 吐的那段**,一个字不差。
        const out = genCodegraphProbe();
        const list = consumers();
        // **防空过。** 占位符哪天改了名,consumers() 返回空,这个循环一条断言都不跑。
        expect(list.length, "一个消费方都没找到 —— 这条成了空转").toBeGreaterThanOrEqual(6);
        for (const s of list) {
            const t = readFileSync(join(ROOT, "skills", s, "SKILL.md"), "utf8");
            expect(t.includes(out), `/${s} 的产物里那段规则与 resolver 吐的对不上`).toBe(true);
        }
    });

    test("★ 每个宿主**完整渲染**出来的产物里也逐字含着", () => {
        // **这一头此前完全没查过。** 构建在占位符替换之后还有三道改写:
        // `scripts/gen-skill-docs.ts:127` 的 applyToolRewrites(:137-143,整篇
        // `split(from).join(to)`)、`:99-105` 的 suppressedResolvers(名字在表里就返回
        // 空串,整段规则消失)、以及外宿主 `buildExternalSkill()` 里 `:172` 的
        // applyPathRewrites。三者都能把 `Unavailable (exit 1) → …degrade to Glob +
        // Read + grep` 翻成 "停下来问用户"或整段抹掉,而
        // `RESOLVERS.CODEGRAPH_PROBE(ctx) === genCodegraphProbe()` 始终为真。
        //
        // **当场跑完整变换,不读盘上产物。** 第一版读 `.agents/skills/parax-*/SKILL.md`,
        // 两个毛病:(1) 改 `hosts/codex.ts` 而不跑 `PARAX_HOST=codex bun run build`,
        // 盘上还是旧的好文本 → 绿;(2) `.agents/` 在 `.gitignore:24` 里,干净 clone 和
        // CI 上根本不存在,`existsSync` 那个 continue 会让循环体一次都不执行 ——
        // **静默空过,比没有测试更危险**。
        const out = genCodegraphProbe();
        let checked = 0;
        for (const s of consumers()) {
            const tmpl = readFileSync(join(ROOT, "skills", s, "SKILL.md.tmpl"), "utf8");
            for (const hostName of ["claude", "codex"] as const) {
                const final = finalHostRender(tmpl, s, hostName);
                expect(final.includes(out),
                    `${hostName} 宿主完整渲染 /${s} 时那段规则被改过或被抑制了`).toBe(true);
                checked++;
            }
        }
        // **防空过。** 上面那个循环若一次都没跑,断言一条都不执行而测试全绿。
        // 只写 `toBe(consumers().length * 2)` 不够 —— consumers() 返回空时它是 `0 === 0`。
        expect(checked, "一个宿主×消费方组合都没验到 —— 这条成了空转").toBeGreaterThanOrEqual(12);
        expect(checked, "验到的组合数与消费方数对不上").toBe(consumers().length * 2);
    });

    test("★ 每个宿主最终产物里不许出现登记过的「非零就停下」原句", () => {
        // 扫**完整最终文本**，不是一个猜出来的窗口 —— 上一版只看 resolver 块后 300 字，
        // 而 Codex 的 pathRewrites 改的若是更后面的模板话，原块仍逐字存在、窗口也看不到，
        // 最终产物却已经在叫人停下（实测那句落在块后 2238 字处）。
        //
        // 但这一条只认 `KNOWN_STOP_PHRASINGS` 里的**字面**原句，换个说法就认不出 ——
        // 见那份登记表的注释。真正的契约靠上面几条逐字/结构判据。
        const artifacts: Array<{name: string; text: string}> = [];
        for (const s of consumers()) {
            // 已提交的 Claude 产物也要看，防构建器真实落盘链和模板渲染链漂开。
            artifacts.push({
                name: `skills/${s}/SKILL.md`,
                text: readFileSync(join(ROOT, "skills", s, "SKILL.md"), "utf8"),
            });
            const tmpl = readFileSync(join(ROOT, "skills", s, "SKILL.md.tmpl"), "utf8");
            // Codex 不能读 `.agents/`：它被 gitignore，CI/干净 clone 下会静默跳过。
            for (const hostName of ["claude", "codex"] as const) {
                artifacts.push({
                    name: `${hostName} 宿主完整渲染 /${s}`,
                    text: finalHostRender(tmpl, s, hostName),
                });
            }
        }
        // **防空过。** consumers() 若返回空，下面整个循环一条断言都不执行。
        expect(artifacts.length, "一份产物都没收集到 —— 这条成了空转")
            .toBeGreaterThanOrEqual(18);
        for (const {name, text} of artifacts) {
            const found = knownStopPhrasings(text);
            expect(found, `${name} 里出现了登记过的「非零就停下」原句:\n  ${found.join("\n  ")}`)
                .toEqual([]);
        }
    });

    test("★ 消费方读的那份规则，整份逐字钉死", () => {
        // 只钉 Availability 那一块的话,在**它后面**新起一节
        //   `### Final gate` / `If any codegraph exit is non-zero, ask the user…`
        // 就整个逃在钉死范围外,而消费方照读。所以钉整份。
        // 代价是重排个换行也会红 —— 这一份是 6 个技能的行为契约,值这个代价。
        expect(genCodegraphProbe().trim().split("\n").length,
            "resolver 输出行数变了 —— 逐字块要跟着更新").toBe(RESOLVER_TEXT.length);
        expect(genCodegraphProbe().trim()).toBe(RESOLVER_TEXT.join("\n"));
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

describe("★ 全文不许出现登记过的「非零就停下」原句", () => {
    /**
     * 扫全文而不是几个小节 —— 只扫指定小节时，`### Probe policy` 塞进 `## Step 1`
     * （小节边界正则 `/^ {0,3}##[ \t]/` 对 `###` 完全隐形）或 `## Probe policy`
     * 开在 `## Script Fallback` 之前，都能整个躲开。
     *
     * **这一组的效力见 `KNOWN_STOP_PHRASINGS` 的注释**：逐条登记的字面原句，
     * 不认否定、不认 Markdown、不认改写。它是"同一个错别再犯第二次"的冒烟表，
     * 不是语义一致性证明。
     */

    test("★ 整份 SKILL.md 里没有", () => {
        const found = knownStopPhrasings(skill());
        expect(found, `SKILL.md 里出现了登记过的原句:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 消费方读的那份规则里也没有", () => {
        // 6 个技能照它办事,它被改坏比文档被改坏更直接。
        const found = knownStopPhrasings(resolverOutput());
        expect(found, `resolver 里出现了登记过的原句:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 登记表非空，且每一条都真的认得出来", () => {
        // 防的是这张表被改成空表、或匹配函数被改成恒等空数组 —— 那样上面三条
        // 「里面没有」会永远绿，而没人看得出来。
        expect(KNOWN_STOP_PHRASINGS.length, "登记表空了 —— 上面几条就成了空转")
            .toBeGreaterThanOrEqual(9);
        for (const p of KNOWN_STOP_PHRASINGS) {
            expect(knownStopPhrasings(`Prose before. ${p}. Prose after.`),
                `登记了却认不出来: ${p}`).toEqual([p]);
        }
    });

    test("★ 正常散文一句都不许误报", () => {
        // 误报的代价和漏报一样重:被误伤的人会往表里塞"例外",把判据掏空。
        // 后四句是这一轮双声实测出来的 —— 旧的词素词表把**重申**「不要等确认」
        // 的正确写法判成了违规,那正是换成字面登记表的直接原因。
        for (const t of [
            "A git repo is not required.",
            "This does not apply to submodules.",
            "The probe swallows exceptions.",
            "Re-run the probe before continuing.",
            "A fatal parse error is reported as exit 1.",
            "Deletions are not detected; nothing is skipped silently.",
            "An unsupported language degrades naturally at query time.",
            "The mtime heuristic does not catch mtime-preserving edits.",
            "Consumers ignore languages when deciding availability.",
            "If the test command is unclear, ask the user.",
            "Probe result: if the test command is unclear, ask the user.",
            "Codegraph probe: if the test command is unclear, ask the user.",
            "Never guess from habit; if uncertain, ask the user.",
            "On codegraph probe result: Do not wait for user confirmation.",
            "On codegraph probe exit: never wait for user confirmation.",
            "The probe never blocks the pipeline (Constraint C1).",
            "Never block the pipeline on probe result — all non-zero exits are advisory.",
        ]) {
            expect(knownStopPhrasings(t), `误报了这句正常的话: ${t}`).toEqual([]);
        }
    });
});

/*
 * ## 声明的调用方清单，必须跟真实情况对得上
 *
 * 2026-08-10 查出的真矛盾（Codex 读散文报出，逐条复核确认）：同一个文件里两份清单打架
 *   skills/codegraph/SKILL.md「## Usage Scope」—— 没有 plan-case
 *   skills/codegraph/SKILL.md「## Task Routing」—— 写着 plan-case (Step 2)
 * 查事实：`grep -rn codegraph skills/plan-case/` **零命中** —— plan-case 根本不调它。
 * 所以 Task Routing 那份列了个不存在的调用方，而且漏了真调用方 autoplan
 * （autoplan/SKILL.md:702-704 明写「探一次给两个内联评审共用」）。
 *
 * 这条守卫**不钉字面清单**（钉了就得手工维护，迟早再次漂移），而是拿
 * 「哪些技能的散文里真提到 codegraph」去对声明的清单。谁增谁减都自动咬。
 */
describe("★ codegraph 声明的调用方，必须与真实调用方一致", () => {
    /** 散文里真提到 codegraph 的技能（codegraph 自己不算）。 */
    function realCallers(): string[] {
        const dir = join(ROOT, "skills");
        return readdirSync(dir, {withFileTypes: true})
            .filter((d) => d.isDirectory() && d.name !== "codegraph")
            .map((d) => d.name)
            .filter((name) => {
                const p = join(dir, name, "SKILL.md");
                return existsSync(p) && /codegraph/i.test(readFileSync(p, "utf8"));
            })
            .sort();
    }

    function routing(): string {
        const md = readFileSync(join(ROOT, "skills", "codegraph", "SKILL.md"), "utf8");
        const from = md.indexOf("## Task Routing");
        expect(from, "找不到「## Task Routing」这一节").toBeGreaterThan(-1);
        const to = md.indexOf("\n## ", from + 5);
        return md.slice(from, to === -1 ? md.length : to);
    }

    test("真实调用方非空 —— 空了说明检测坏了，下面两条会空转", () => {
        expect(realCallers().length).toBeGreaterThan(3);
    });

    test("★ 每个真实调用方都在 Task Routing 里点了名", () => {
        const block = routing();
        for (const c of realCallers()) {
            expect(block, `真调用方 ${c} 没出现在 Task Routing 清单里`).toContain(c);
        }
    });

    test("★ 不许列出不存在的调用方 —— plan-case 不调 codegraph", () => {
        // 列错的后果:读到这份清单的人会以为 plan-case 该有这一步,
        // 于是要么去给它加、要么以为它漏了。
        const block = routing();
        expect(realCallers(), "plan-case 现在真的调 codegraph 了？那这条守卫的前提变了")
            .not.toContain("plan-case");
        expect(block, "Task Routing 仍把 plan-case 列成调用方")
            .not.toMatch(/plan-case \(Step/);
        expect(block, "没写明 plan-case 为什么不调 —— 少了理由，下一个人会再加回去")
            .toMatch(/plan-case does NOT call codegraph/);
    });
});
