/**
 * @fileoverview 对账 Codegraph 文档、动态规则和真实 CLI 的降级合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
    utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {genCodegraphProbe} from "../scripts/resolvers/gen-codegraph-probe.ts";
import {RESOLVERS} from "../scripts/resolvers";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {getHostConfig} from "../hosts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-codegraph.ts");

/**
 * 读取 Codegraph Skill 生成正文
 * @returns Skill 正文
 */
const skill = (): string => readFileSync(join(ROOT, "skills/codegraph/SKILL.md"), "utf8");
const RESOLVER_SRC = join(ROOT, "scripts/resolvers/gen-codegraph-probe.ts");

/**
 * 读取 Codegraph 探测规则生成器源码
 * @returns 生成器源码
 */
const resolver = (): string => readFileSync(RESOLVER_SRC, "utf8");

/**
 * 生成消费方实际读取的 Codegraph 探测规则
 * @returns 动态构建后的规则正文
 */
function resolverOutput(): string {
    const out = genCodegraphProbe();
    if (out.trim().length < 300) {
        throw new Error(`Resolver output is unexpectedly short: ${out.length}`);
    }
    return out;
}

/**
 * 发现使用 CODEGRAPH_PROBE 的真实 Skill
 * @returns 按名称排序的 Skill
 */
function consumers(): string[] {
    const out: string[] = [];
    for (const s of readdirSync(join(ROOT, "skills"))) {
        const tmpl = join(ROOT, "skills", s, "SKILL.md.tmpl");
        if (!existsSync(tmpl)) {
            continue;
        }
        if (readFileSync(tmpl, "utf8").includes("{{CODEGRAPH_PROBE}}")) {
            out.push(s);
        }
    }
    return out.sort();
}

/**
 * 渲染指定宿主最终收到的 Skill 正文
 * @param tmpl Skill 模板正文
 * @param skillName Skill 名称
 * @param hostName 宿主名称
 * @returns 完整宿主产物
 */
function finalHostRender(tmpl: string, skillName: string, hostName: "claude" | "codex"): string {
    const host = getHostConfig(hostName);
    const expanded = renderTemplate(tmpl, skillName, host);
    // `buildExternalSkill()` 才走路径改写；Claude 产物不会经过这一步。
    return hostName === "codex" ? applyPathRewrites(expanded, host) : expanded;
}

// 已登记的阻塞式旧措辞，仅作为字面回归检查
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

/**
 * 查找正文中已登记的阻塞式旧措辞
 * @param text 待检查正文
 * @returns 命中的登记项
 */
function knownStopPhrasings(text: string): string[] {
    const lower = text.toLowerCase();
    return KNOWN_STOP_PHRASINGS.filter((p) => lower.includes(p.toLowerCase()));
}

/**
 * 查找代码围栏之外的二级标题边界
 * @param text Markdown 正文
 * @returns 标题起止位置
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const line = text.slice(i, nl < 0 ? text.length : nl);
        // 只识别 CommonMark 顶层围栏，避免把缩进代码块当成围栏
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}##[ \t]/.test(line)) {
            heads.push(i);
        }
        if (nl < 0) {
            break;
        }
        i = nl + 1;
    }
    return heads.map((s, idx) => ({start: s, end: idx + 1 < heads.length ? heads[idx + 1]! - 1 : text.length}));
}

/**
 * 按长度边界提取指定二级章节
 * @param heading 章节标题
 * @param minLen 最小正文长度
 * @param maxLen 最大正文长度
 * @returns 完整章节正文
 */
function section(heading: string, minLen: number, maxLen: number): string {
    const text = skill();
    const start = text.indexOf(heading);
    if (start < 0) {
        throw new Error(`Cannot find section ${JSON.stringify(heading)}`);
    }
    const own = sectionBounds(text).find((boundary) => boundary.start === start);
    if (!own) {
        throw new Error(`Section ${JSON.stringify(heading)} is inside a code fence`);
    }
    const body = text.slice(own.start, own.end);
    const length = body.trim().length;
    if (length < minLen) {
        throw new Error(`Section ${JSON.stringify(heading)} is too short: ${length} < ${minLen}`);
    }
    if (length > maxLen) {
        throw new Error(`Section ${JSON.stringify(heading)} is too long: ${length} > ${maxLen}`);
    }
    return body;
}

/**
 * 提取 Script Fallback 章节
 * @returns 完整章节正文
 */
const fallbackSection = (): string => section("## Script Fallback", 1400, 3400);

/**
 * 提取实际执行探测的章节
 * @returns 完整章节正文
 */
const probeStep = (): string => section("## Step 0 — Probe", 120, 600);

/**
 * 提取被其他 Skill 调用时执行的章节
 * @returns 完整章节正文
 */
const calledSkillStep = (): string => section("## Step 3 — As a called skill", 200, 2600);

/**
 * 解析 Script Fallback 表格中的退出码合同
 * @returns 退出码、条件和消费方行为
 */
function exitRows(): Array<{code: number; condition: string; behavior: string}> {
    const out: Array<{code: number; condition: string; behavior: string}> = [];
    for (const line of fallbackSection().split("\n")) {
        if (!/^\s*\|/.test(line)) {
            continue;
        }
        const first = line.trim().replace(/^\|/, "").split("|")[0]?.trim() ?? "";
        // 表头和分隔行不属于数据行
        if (first === "Exit" || /^-+$/.test(first)) {
            continue;
        }
        if (line.includes("\\|")) {
            throw new Error(`Fallback table contains an escaped pipe: ${line.trim()}`);
        }
        const cells = line.trim().replace(/^\|/, "").replace(/\|\s*$/, "").split("|");
        if (cells.length !== 3) {
            throw new Error(`Fallback table row has ${cells.length} cells: ${line.trim()}`);
        }
        const raw = cells[0]!.trim();
        if (!/^\d$/.test(raw)) {
            throw new Error(`Fallback table has an invalid exit code ${JSON.stringify(raw)}`);
        }
        out.push({code: Number(raw), condition: cells[1]!.trim(), behavior: cells[2]!.trim()});
    }
    return out;
}

/**
 * 解析消费方探测规则中的状态映射
 * @returns 标签、退出码和完整行为正文
 */
function resolverRules(): Array<{label: string; code: number; behavior: string; raw: string}> {
    // raw 保留触发条件和全部续行
    const out: Array<{label: string; code: number; behavior: string; raw: string}> = [];
    const lines = resolverOutput().split("\n");
    for (let i = 0; i < lines.length; i++) {
        // 标签可含空格，退出码后可带附加触发条件
        const match = /^- (.+?) \(exit (\d+)[^→\n]*→ (.*)$/.exec(lines[i]!);
        if (!match) {
            continue;
        }
        const parts = ["", match[3]!];
        // 空行后的缩进段落仍属于当前 Markdown 列表项
        for (let j = i + 1; j < lines.length; j++) {
            const next = lines[j]!;
            if (/^- /.test(next) || /^#/.test(next)) {
                break;
            }
            if (next.trim() !== "" && !/^\s/.test(next)) {
                break;
            }
            if (next.trim() !== "") {
                parts.push(next.trim());
            }
        }
        out.push({
            label: match[1]!,
            code: Number(match[2]!),
            behavior: parts.slice(1).join(" "),
            raw: [lines[i]!, ...parts.slice(1)].join(" "),
        });
    }
    return out;
}

// 消费方实际读取的完整 Codegraph 探测规则
const RESOLVER_TEXT: readonly string[] = [
    "**Codegraph Probe Rules**",
    "",
    "Every code claim must come from Codegraph or current repository evidence, or be marked \"unverified\". Do not fabricate.",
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
    "  against the current working tree",
    "- Stale (exit 2) → data may be behind the working tree; use existing data with caution;",
    "  cross-verify critical findings against the current working tree",
    "- Unavailable (exit 1) → codegraph outputs \"unavailable\"; continue through the fallback ladder below",
    "- Do NOT re-run codegraph's own probe (but do execute the fallback below)",
    "",
    "### Fallback ladder",
    "",
    "1. When Context Mode is available and the source or output is large, use it to search,",
    "   filter, aggregate, or extract only the needed evidence without loading all raw bytes.",
    "2. Use host-native repository search and exact file access for current source and edits.",
    "3. Use shell search only when the higher-capability repository tools are unavailable.",
    "",
    "Do not stop after one matching file. Follow imports, registrations, callers, and direct",
    "dependencies until the claim has enough evidence for the task.",
    "",
    "### Required non-indexed evidence",
    "",
    "| Question | Evidence required |",
    "|----------|-------------------|",
    "| Module and build structure | Project manifests, top-level modules, and build entry points |",
    "| Related code | Symbol and file matches plus current source |",
    "| Call relationships | Callers, importers, registrations, and direct dependencies |",
    "| Fix or refactor scope | Current source for every affected boundary and consumer |",
    "| Critical claim | Cross-verification through a second search path or exact source |",
    "",
    "### Marking",
    "",
    "- Current codegraph source → mark \"[source: codegraph, current]\"",
    "- Stale or age-unknown codegraph source verified against current files → mark \"[source: codegraph, cross-verified against working tree]\"",
    "- Non-indexed repository evidence → mark \"[source: repository search, non-indexed]\"",
    "- Incomplete caller evidence → mark \"[confidence: partial call graph]\"",
    "- Neither available → mark \"[source: not obtained]\"",
];

// 当前隔离仓库和 HOME
let repo = UNINITIALIZED_DIR;
let home = "";

/**
 * 在隔离仓库中执行真实 Codegraph 探测命令
 * @returns 进程退出码和 JSON 输出
 */
function probe(): {code: number; json: Record<string, unknown>} {
    const result = spawnSync("bun", [CLI, repo], {
        cwd: repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: home},
    });
    let json: Record<string, unknown> = {};
    try {
        json = JSON.parse(result.stdout) as Record<string, unknown>;
    } catch {
        // 调用方断言会报告无效输出
    }
    return {code: result.status ?? -1, json};
}

/**
 * 在隔离仓库中执行 Git 命令
 * @param args Git 参数
 */
const git = (...args: string[]): void => {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8", timeout: 15_000});
    if (result.status !== 0) {
        throw new Error(`Fixture git ${args.join(" ")} failed: ${result.stderr}`);
    }
};

/**
 * 创建带指定修改时间的 Codegraph 数据库
 * @param atSeconds 数据库修改时间
 */
function makeDb(atSeconds: number): void {
    mkdirSync(join(repo, ".codegraph"), {recursive: true});
    const db = join(repo, ".codegraph", "codegraph.db");
    writeFileSync(db, "x");
    utimesSync(db, atSeconds, atSeconds);
}

/**
 * 创建带指定修改时间的源码文件
 * @param name 文件名
 * @param atSeconds 文件修改时间
 * @param track 是否加入 Git 索引
 */
function srcFile(name: string, atSeconds: number, track: boolean): void {
    writeFileSync(join(repo, name), "export const a = 1;\n");
    utimesSync(join(repo, name), atSeconds, atSeconds);
    if (track) {
        git("add", name);
    }
}

/**
 * 返回当前 Unix 秒数
 * @returns Unix 秒数
 */
const NOW = (): number => Math.floor(Date.now() / 1000);

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-cg-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-cg-repo-"));
    git("init", "-q", "-b", "main");
});
afterEach(() => {
    for (const dir of [repo, home]) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("fallback table rows match the real CLI", () => {
    test("the table has exactly exit codes 0 1 and 2", () => {
        /**
         * 退出码集合必须与消费方分支和 CLI 输出完整对应
         */
        const rows = exitRows();
        expect(rows.map((r) => r.code), `Fallback table exit codes changed to ${rows.map((row) => row.code).join("/")}`)
            .toEqual([0, 1, 2]);
    });

    test("exit 1 covers a missing .codegraph directory", () => {
        const row = exitRows().find((r) => r.code === 1)!;
        expect(row.condition, "Exit 1 table condition changed").toBe(".codegraph/ missing or db not found");
        const p = probe();
        expect(p.code, "Missing .codegraph exit does not match the table").toBe(1);
        expect(p.json["available"], "available must be false").toBe(false);
    });

    test("exit 1 also covers a missing database", () => {
        const row = exitRows().find((r) => r.code === 1)!;
        expect(row.condition, "Exit 1 table row no longer combines both missing states")
            .toBe(".codegraph/ missing or db not found");
        mkdirSync(join(repo, ".codegraph"), {recursive: true});
        expect(probe().code, "Missing database exit does not match the table").toBe(1);
    });

    test("exit 0 covers a database newer than source files", () => {
        /**
         * 逐字固定 exit 0 的新鲜和年龄未知条件，避免将未检查新鲜度误作当前索引
         */
        const row = exitRows().find((r) => r.code === 0)!;
        expect(row.condition, "Exit 0 table condition changed")
            .toBe("db exists + fresh, OR freshness could not be checked (see `reason`)");
        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const p = probe();
        expect(p.code, "A newer database was reported stale").toBe(0);
        expect(p.json["available"], "available must be true").toBe(true);
        expect(p.json["stale"], "Fresh index was reported stale").toBe(false);
    });

    test("exit 2 covers a database behind the working tree", () => {
        const row = exitRows().find((r) => r.code === 2)!;
        expect(row.condition, "Exit 2 table condition changed")
            .toBe("db exists but behind the working tree (any git-listed file is newer than the index)");
        const now = NOW();
        makeDb(now - 100);
        srcFile("a.ts", now, true);
        const p = probe();
        expect(p.code, "Newer source did not produce exit 2").toBe(2);
        /**
         * 陈旧索引仍可谨慎使用，JSON 的 available 字段必须保持 true
         */
        expect(p.json["available"], "Stale data must remain available for cautious use")
            .toBe(true);
        expect(p.json["stale"]).toBe(true);
    });

    test("new untracked source files make the index stale", () => {
        /**
         * 未跟踪的新源码也必须参与新鲜度判断
         */
        const now = NOW();
        makeDb(now - 100);
        srcFile("untracked.ts", now, false);
        const p = probe();
        expect(p.code, "New untracked source did not make the index stale").toBe(2);
        expect(p.json["stale"]).toBe(true);
    });

    test("each table row fixes its consumer behavior", () => {
        /**
         * 逐字固定每个退出码的消费行为，防止失败状态变成阻塞
         */
        const by = new Map(exitRows().map((r) => [r.code, r.behavior]));
        expect(by.get(0), "Exit 0 consumer behavior changed").toBe("may use codegraph MCP");
        expect(by.get(1), "Exit 1 must use the repository evidence fallback")
            .toBe("warn; use repository evidence fallback");
        expect(by.get(2), "Exit 2 must use existing data with caution")
            .toBe('warn "run codegraph sync"; use with caution');
    });

    test("CLI JSON fields match the prose contract", () => {
        /**
         * reason 仅在有状态需要说明时出现，stale 和 languages 仅在数据库存在时出现
         */
        expect(fallbackSection(), "JSON shape contract changed")
            .toMatch(/always \{available, exitCode, dbExists\}/);
        expect(fallbackSection(), "Conditional reason field is not explained")
            .toMatch(/`reason` whenever there is\s+something to report/);
        expect(fallbackSection(), "stale and languages are not scoped to an existing database")
            .toMatch(/`stale` \+ `languages` once the db exists/);

        /**
         * exit 0 可能携带新鲜度检查跳过的 reason，此时索引年龄未知
         */
        expect(fallbackSection(), "The exact condition for an absent reason is missing")
            .toMatch(/`reason` is absent ONLY when the freshness check actually ran and found the index\s+current/);
        expect(fallbackSection(), "Exit 0 with a reason is not identified as age unknown")
            .toMatch(/means the age\s+of the index is UNKNOWN, not that it is current/);
        expect(fallbackSection(), "Age-unknown verification guidance is missing")
            .toMatch(/cross-verify anything load-bearing against\s+the current working tree, exactly as you would on exit 2/);

        // 恒有的三个:连 db 都没有的裸仓库上也该带 —— 这一档最容易缺。
        const bare = probe().json;
        for (const k of ["available", "exitCode", "dbExists"]) {
            expect(Object.hasOwn(bare, k), `Bare repository JSON is missing ${k}`).toBe(true);
        }
        // 这一档有事可报,所以 reason 必须在。
        expect(Object.hasOwn(bare, "reason"), "Missing database did not provide a reason").toBe(true);
        // 这一档 db 都没有,后两个字段无从谈起 —— 散文说的"只在 db 存在时才有"要真是这样。
        for (const k of ["stale", "languages"]) {
            expect(Object.hasOwn(bare, k), `Missing database unexpectedly included ${k}`)
                .toBe(false);
        }

        // db 存在且新鲜这一档:后两个字段齐,而 reason 该缺席 —— 没事可报。
        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const withDb = probe().json;
        for (const k of ["available", "exitCode", "dbExists", "stale", "languages"]) {
            expect(Object.hasOwn(withDb, k), `Existing database JSON is missing ${k}`).toBe(true);
        }
        expect(Object.hasOwn(withDb, "reason"), "Clean exit 0 unexpectedly included a reason")
            .toBe(false);
    });

    test("unreadable grammar files do not make the index unavailable", () => {
        /**
         * 语法检测失败只影响 reason，不得改变退出码、可用性或新鲜度
         */
        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        chmodSync(join(repo, ".codegraph"), 0o111);   // 可穿过,不可列目录
        try {
            const p = probe();
            expect(p.code, "Unreadable grammar directory changed the exit code").toBe(0);
            expect(p.json["available"], "Grammar detection failure made the index unavailable").toBe(true);
            expect(p.json["reason"], "Missing languages reason was not reported")
                .toMatch(/language detection skipped$/);
            expect(p.json["stale"], "Grammar detection failure changed staleness").toBe(false);
        } finally {
            chmodSync(join(repo, ".codegraph"), 0o755);
        }
    });

    test("exit 0 explains when freshness checking was skipped", () => {
        /**
         * 没有可比较源码时无法判断索引年龄，仍退出 0 并提供明确 reason
         */
        writeFileSync(join(repo, ".git", "info", "exclude"), ".codegraph/\n");
        makeDb(NOW());
        const p = probe();
        expect(p.code, "No comparable source files should still exit 0").toBe(0);
        /**
         * reason 必须以消费方识别的固定后缀结束
         */
        expect(p.json["reason"], "Skipped freshness check did not report a reason")
            .toMatch(/staleness check skipped$/);
        /**
         * 年龄未知时 stale 必须缺席，不能序列化为明确的 false
         */
        expect(Object.hasOwn(p.json, "stale"),
            "Age-unknown result must omit stale").toBe(false);
        expect(fallbackSection(), "Prose does not state that stale is absent for age unknown")
            .toMatch(/On that path `stale` is absent too/);
    });

    test("JSON exitCode matches process status in every state", () => {
        /**
         * JSON exitCode 与进程状态必须在数据库缺失、新鲜和陈旧三种状态下保持一致
         */
        const bare = probe();
        expect(bare.json["exitCode"], "Bare repository JSON exitCode differs from process status").toBe(bare.code);

        const now = NOW();
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const fresh = probe();
        expect(fresh.json["exitCode"], "Fresh-index JSON exitCode differs from process status").toBe(fresh.code);

        utimesSync(join(repo, "a.ts"), now + 200, now + 200);
        const stale = probe();
        expect(stale.json["exitCode"], "Stale-index JSON exitCode differs from process status").toBe(stale.code);
        expect(stale.code, "Stale state must exit 2").toBe(2);
    });
});

describe("consumer mapping matches the table and real CLI", () => {
    test("every template consumer contains the generated rule", () => {
        /**
         * 消费方读取 resolver 生成的 Codegraph 探测规则，而不是 Codegraph Skill 自身文档
         */
        const list = consumers();
        expect(list.length, "No Skill uses {{CODEGRAPH_PROBE}}")
            .toBeGreaterThanOrEqual(6);
        for (const s of list) {
            const t = readFileSync(join(ROOT, "skills", s, "SKILL.md"), "utf8");
            expect(t.includes("**Codegraph Probe Rules**"),
                `/${s} template uses {{CODEGRAPH_PROBE}} but its product omits the rule`).toBe(true);
        }
    });

    test("resolver documentation lists the real consumers", () => {
        /**
         * 生成器文档中的消费方清单必须与模板接线一致
         */
        const head = resolver().slice(0, resolver().indexOf("export function"));
        const listed = [...head.matchAll(/^ \* - ([a-z0-9-]+)$/gm)].map((m) => m[1]!).sort();
        expect(listed, "Resolver documentation consumer list differs from template consumers")
            .toEqual(consumers());
    });

    test("exit 0 is split into current and age-unknown states", () => {
        /**
         * resolver 必须区分真正新鲜和无法判断年龄的两个 exit 0 状态
         */
        const rules = resolverRules();
        const shape = rules.map((r) => `${r.label}=${r.code}`).join(" ");
        expect(rules.map((r) => r.label), `Resolver states changed to ${shape}`)
            .toEqual(["Available", "Age unknown", "Stale", "Unavailable"]);
        expect(rules.map((r) => r.code), `Resolver exit codes changed to ${shape}`).toEqual([0, 0, 2, 1]);
    });

    test("age unknown is not current and follows exit 2 verification", () => {
        const unknown = resolverRules().find((r) => r.label === "Age unknown");
        expect(unknown, "Age unknown state is missing").toBeDefined();
        expect(unknown!.behavior, "Age unknown is not distinguished from current")
            .toMatch(/This is NOT\s+"current"/);
        expect(unknown!.behavior, "Exit 2 verification guidance is missing")
            .toMatch(/Treat it like exit 2[\s\S]*cross-verify anything load-bearing\s+against the current working tree/);
        /**
         * 年龄未知的触发条件必须位于该状态自己的正文中
         */
        expect(unknown!.raw, "Age-unknown trigger does not match real CLI output")
            .toMatch(/ending "staleness check skipped"/);
    });

    test("each status label matches the real CLI state", () => {
        // 码 0 现在有两档,所以按**标签**取,不按码取。
        const byLabel = new Map(resolverRules().map((r) => [r.label, r]));
        const now = NOW();

        // 码 1 —— resolver 叫它 Unavailable,真 CLI 得真的报 available:false。
        expect(byLabel.get("Unavailable")?.code, "Unavailable exit code changed").toBe(1);
        const gone = probe();
        expect(gone.code).toBe(1);
        expect(gone.json["available"], "Unavailable resolver state disagrees with CLI availability")
            .toBe(false);

        // 码 0 —— 叫 Available,CLI 得真的 available 且不陈旧。
        expect(byLabel.get("Available")?.code, "Available exit code changed").toBe(0);
        srcFile("a.ts", now - 100, true);
        makeDb(now);
        const ok = probe();
        expect(ok.code).toBe(0);
        expect(ok.json["available"]).toBe(true);
        expect(ok.json["stale"], "Available resolver state disagrees with CLI staleness").toBe(false);

        // 码 2 —— 叫 Stale,CLI 得真的 stale:true 而 available 仍为真。
        expect(byLabel.get("Stale")?.code, "Stale exit code changed").toBe(2);
        utimesSync(join(repo, "a.ts"), now + 200, now + 200);
        const stale = probe();
        expect(stale.code).toBe(2);
        expect(stale.json["stale"], "Stale resolver state disagrees with CLI staleness").toBe(true);
        expect(stale.json["available"], "Exit 2 must keep available true").toBe(true);
    });

    test("resolver degrade actions agree with the table", () => {
        // 两份说法反了的话,消费方会照 resolver 干,而表还写着另一套 —— 谁也发现不了。
        const by = new Map(resolverRules().map((r) => [r.label, r.behavior]));
        expect(by.get("Available"), "Current-index state must use all structured data")
            .toMatch(/index is current; use all codegraph structured data/);
        expect(by.get("Unavailable"), "Unavailable state must continue through the fallback ladder")
            .toMatch(/continue through the fallback ladder/);
        expect(resolverOutput(), "Large non-indexed inputs do not prefer Context Mode")
            .toMatch(/Context Mode[\s\S]*source or output is large/);
        expect(resolverOutput(), "Host-native repository evidence is missing")
            .toMatch(/host-native repository search and exact file access/);
        expect(resolverOutput(), "Shell is not the final fallback")
            .toMatch(/shell search only when the higher-capability repository tools are unavailable/);
        expect(by.get("Stale"), "Stale state must use existing data with caution")
            .toMatch(/use existing data with caution/);
    });
});

describe("load-bearing Codegraph prose remains exact", () => {
    test("operational section sequence prevents an overriding insertion", () => {
        /**
         * 操作区章节顺序必须固定，避免在既有规则之间插入覆盖性章节
         */
        const t = skill();
        const heads = sectionBounds(t)
            .map((b) => t.slice(b.start, t.indexOf("\n", b.start)).trim());
        const from = heads.indexOf("## Script Fallback");
        expect(from, "Script Fallback section is missing").toBeGreaterThan(0);
        expect(heads.slice(from), "Operational section sequence changed")
            .toEqual([
                "## Script Fallback",
                "## Direct project maintenance",
                "## Step 0 — Probe",
                "## Step 1 — Tool quick reference",
                "## Step 2 — Scenario recipes",
                "## Step 3 — As a called skill",
            ]);
    });

    test("Core Principles keeps the never-block rule", () => {
        /**
         * Core Principles 是最先出现的行为约束，必须保留 never-block 规则
         */
        expect(section("## Core Principles", 400, 1800), "Core Principles degrade rule changed")
            .toMatch(/- Prefer codegraph when available; use the repository evidence fallback when unavailable;\n {2}never block the pipeline\./);
    });

    test("Step 0 remains byte-exact", () => {
        expect(probeStep().trim()).toBe([
            "## Step 0 — Probe",
            "Run `bun ${PARAX_ROOT}/bin/parax-codegraph.ts [root]`.",
            "This is the single scripted authority for codegraph availability.",
            "Consume the exit code per the Script Fallback table above.",
            "Never block the pipeline on probe result — all non-zero exits are advisory.",
        ].join("\n"));
    });

    test("Step 3 keeps its caller behavior lines", () => {
        /**
         * Step 3 从标题开始固定调用方的三行行为，避免前置规则覆盖
         */
        const body = calledSkillStep();
        expect(body.slice(0, body.indexOf("\n\n"))).toBe([
            "## Step 3 — As a called skill",
            "Call codegraph_status to confirm MCP is available.",
            "Unavailable → return \"unavailable\"; caller degrades (do NOT halt caller).",
            "Available → select tools per scenario recipe → present output verbatim.",
        ].join("\n"));
    });

    test("the resolver registry returns the unwrapped function output", () => {
        /**
         * 注册表必须直接返回生成器正文，不能追加覆盖性规则
         */
        const viaRegistry = RESOLVERS["CODEGRAPH_PROBE"]!({
            skillName: "plan", tier: 2, runtimeRootVar: "${PARAX_ROOT}",
            binDir: "${PARAX_ROOT}/bin/", model: "claude", hostName: "claude",
        });
        expect(viaRegistry, "Resolver registry changed the function output")
            .toBe(genCodegraphProbe());
    });

    test("all six generated products contain the exact rule", () => {
        /**
         * 每个生成产物都必须逐字包含 resolver 输出
         */
        const out = genCodegraphProbe();
        const list = consumers();
        // 非空消费方断言防止循环静默通过
        expect(list.length, "No resolver consumer was discovered").toBeGreaterThanOrEqual(6);
        for (const s of list) {
            const t = readFileSync(join(ROOT, "skills", s, "SKILL.md"), "utf8");
            expect(t.includes(out), `/${s} product differs from the resolver output`).toBe(true);
        }
    });

    test("each host full render contains the exact rule", () => {
        /**
         * 完整宿主渲染必须覆盖 resolver 替换、工具改写、抑制规则和路径改写
         */
        const out = genCodegraphProbe();
        let checked = 0;
        for (const s of consumers()) {
            const tmpl = readFileSync(join(ROOT, "skills", s, "SKILL.md.tmpl"), "utf8");
            for (const hostName of ["claude", "codex"] as const) {
                const final = finalHostRender(tmpl, s, hostName);
                expect(final.includes(out),
                    `${hostName} full render for /${s} changed or suppressed the rule`).toBe(true);
                checked++;
            }
        }
        /**
         * 组合数量断言防止消费方发现为空时静默通过
         */
        expect(checked, "No host-consumer combination was checked").toBeGreaterThanOrEqual(12);
        expect(checked, "Checked combination count differs from consumer count").toBe(consumers().length * 2);
    });

    test("final host products omit registered blocking phrases", () => {
        /**
         * 登记短语必须扫描完整最终文本，不能依赖局部窗口
         */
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
                    name: `${hostName} full render /${s}`,
                    text: finalHostRender(tmpl, s, hostName),
                });
            }
        }
        // **防空过。** consumers() 若返回空，下面整个循环一条断言都不执行。
        expect(artifacts.length, "No final product was collected")
            .toBeGreaterThanOrEqual(18);
        for (const {name, text} of artifacts) {
            const found = knownStopPhrasings(text);
            expect(found, `${name} contains registered blocking phrases:\n  ${found.join("\n  ")}`)
                .toEqual([]);
        }
    });

    test("consumer resolver prose remains byte-exact", () => {
        /**
         * 整份 resolver 正文必须逐字固定，防止在受控段落外追加覆盖规则
         */
        expect(genCodegraphProbe().trim().split("\n").length,
            "Resolver line count changed").toBe(RESOLVER_TEXT.length);
        expect(genCodegraphProbe().trim()).toBe(RESOLVER_TEXT.join("\n"));
    });

});

describe("nonzero exits remain advisory and never block", () => {
    test("the probe step states that it never blocks", () => {
        /**
         * Step 0 是探测执行位置，必须直接保留 never-block 规则
         */
        expect(probeStep(), "Step 0 never-block sentence is missing")
            .toMatch(/Never block the pipeline on probe result — all non-zero exits are advisory\./);
        expect(probeStep(), "Step 0 no longer points to the fallback table").toMatch(/per the Script Fallback table/);
    });

    test("Script Fallback also labels nonzero exits ADVISORY", () => {
        // 两处都写,是因为两处都会被单独读到。
        expect(fallbackSection(), "Advisory never-block rule is missing")
            .toMatch(/All non-zero exits are ADVISORY — the probe never blocks the pipeline \(Constraint C1\)/);
    });

    test("every failure state has a degrade path", () => {
        // 没有退路的话,模型面对失败最可能的行为就是停下来。
        const s = fallbackSection();
        expect(s, "Missing .codegraph fallback is absent")
            .toMatch(/No \.codegraph\/ → prompt: run codegraph init; use repository evidence fallback/);
        expect(s, "Stale-index fallback does not preserve usable data")
            .toMatch(/Stale index[\s\S]{0,120}use existing data \(not broken\)/);
        expect(s, "Missing MCP tools fallback is absent")
            .toMatch(/codegraph MCP tools absent from session[\s\S]{0,100}use repository evidence fallback/);
        expect(s, "Incomplete-results fallback is absent")
            .toMatch(/Incomplete results[\s\S]{0,120}cross-verify critical call relationships against current repository source/);
        expect(s, "MCP startup retry guidance is absent").toMatch(/MCP startup latency[\s\S]{0,120}retry codegraph_status on subsequent turns/);
    });
});

describe("probe limitations remain explicit", () => {
    test("all three mtime heuristic blind spots are named", () => {
        // 不写清的话,下游会把"不陈旧"当成"索引一定是对的"。
        const s = fallbackSection();
        expect(s, "mtime heuristic is not identified").toMatch(/mtime-based heuristic/);
        expect(s, "File deletion blind spot is missing").toMatch(/does\s+not catch file deletions/);
        expect(s, "mtime-preserving edit blind spot is missing")
            .toMatch(/mtime-preserving edits \(touch -r, archive\s*\n?\s*extraction\)/);
        expect(s, "Submodule blind spot is missing").toMatch(/submodule-internal files are not inspected/);
    });

    test("languages remains informational rather than a verdict", () => {
        // 写成判据的话,一个语法没被识别的项目会被判成"不可用",而查询本来会自然降级。
        const s = fallbackSection();
        expect(s, "languages was turned into an availability verdict")
            .toMatch(/reports `languages` \(detected grammars\) for information only; it does\s*not judge/);
        expect(s, "Unsupported-language fallback is not explained")
            .toMatch(/degrades naturally at query time \(codegraph MCP returns empty results → use the\s*repository evidence fallback\)/);
    });
});

describe("registered blocking phrases are absent from complete products", () => {

    test("the complete SKILL.md has none", () => {
        const found = knownStopPhrasings(skill());
        expect(found, `SKILL.md contains registered phrases:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("the consumer resolver output has none", () => {
        // resolver 输出是六个消费方的直接行为合同
        const found = knownStopPhrasings(resolverOutput());
        expect(found, `Resolver output contains registered phrases:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("the registry is non-empty and recognizes every phrase", () => {
        /**
         * 登记表和匹配函数都必须识别每个已知阻塞短语
         */
        expect(KNOWN_STOP_PHRASINGS.length, "Registered phrase list is empty")
            .toBeGreaterThanOrEqual(9);
        for (const p of KNOWN_STOP_PHRASINGS) {
            expect(knownStopPhrasings(`Prose before. ${p}. Prose after.`),
                `Registered phrase was not recognized: ${p}`).toEqual([p]);
        }
    });

    test("normal prose does not produce false positives", () => {
        /**
         * 正常散文和 never-block 重申必须保持零误报
         */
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
            expect(knownStopPhrasings(t), `Normal prose produced a false positive: ${t}`).toEqual([]);
        }
    });
});

describe("declared Codegraph callers match real callers", () => {
    /**
     * 发现模板中真实接入 Codegraph 探测规则的 Skill
     * @returns 按名称排序的 Skill
     */
    function realCallers(): string[] {
        const dir = join(ROOT, "skills");
        return readdirSync(dir, {withFileTypes: true})
            .filter((entry) => entry.isDirectory() && entry.name !== "codegraph")
            .map((entry) => entry.name)
            .filter((name) => {
                const path = join(dir, name, "SKILL.md.tmpl");
                return existsSync(path)
                    && readFileSync(path, "utf8").includes("{{CODEGRAPH_PROBE}}");
            })
            .sort();
    }

    /**
     * 提取 Codegraph 的 Task Routing 章节
     * @returns 路由章节正文
     */
    function routing(): string {
        const md = readFileSync(join(ROOT, "skills", "codegraph", "SKILL.md"), "utf8");
        const from = md.indexOf("## Task Routing");
        expect(from, "Task Routing section is missing").toBeGreaterThan(-1);
        const to = md.indexOf("\n## ", from + 5);
        return md.slice(from, to === -1 ? md.length : to);
    }

    test("the real caller set is non-empty", () => {
        expect(realCallers().length).toBeGreaterThan(3);
    });

    test("Task Routing names every real caller", () => {
        const block = routing();
        for (const c of realCallers()) {
            expect(block, `Real caller ${c} is missing from Task Routing`).toContain(c);
        }
    });

    test("Task Routing does not name nonexistent plan-case integration", () => {
        /**
         * Task Routing 不能为 plan-case 声明不存在的 Codegraph 接线
         */
        const block = routing();
        expect(realCallers(), "plan-case now calls Codegraph and this guard premise must change")
            .not.toContain("plan-case");
        expect(block, "Task Routing still names plan-case as a caller")
            .not.toMatch(/plan-case \(Step/);
        expect(block, "Task Routing does not explain why plan-case is excluded")
            .toMatch(/plan-case does NOT call codegraph/);
    });
});
