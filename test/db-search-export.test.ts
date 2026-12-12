/**
 * @fileoverview 验证项目全文检索、工作树冷搜、私有存档和单向导出
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {writeContextCheckpoint, renderContextCheckpoint} from "../lib/context-checkpoint";
import {ensureProject, withAccountDb, withProjectDbReadOnly, type SearchFtsRow} from "../lib/db";
import {renderDesignSystemInput} from "../lib/design-system-artifact";

const bin = join(import.meta.dir, "../bin");
let home: string;
let root: string;
let cwd: string;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "search-"));
    root = join(home, "state");
    cwd = join(home, "nested");
    mkdirSync(cwd);
    expect(Bun.spawnSync(["git", "init", "-q", "-b", "main"], {cwd: home}).exitCode).toBe(0);
});
afterEach(() => rmSync(home, {recursive: true, force: true}));

/**
 * 在工作树子目录运行生产入口
 * @param args 命令参数
 * @param input 标准输入
 * @param slug 项目代号
 */
function run(args: string[], input?: object, slug = "fixture") {
    const child = Bun.spawnSync([process.execPath, join(bin, args[0]!), ...args.slice(1)], {
        cwd, env: {...process.env, HOME: home, PARAX_STATE_ROOT: root, PARAX_PROJECT_SLUG: slug},
        stdin: input ? Buffer.from(JSON.stringify(input)) : "ignore", stdout: "pipe", stderr: "pipe",
    });
    return {code: child.exitCode, out: child.stdout.toString(), err: child.stderr.toString()};
}

/**
 * 解析公共搜索命令的命中记录
 * @param query 查询文字
 */
function search(query: string): SearchFtsRow[] {
    const result = run(["parax.ts", "search", query]);
    expect(result.code, result.err).toBe(0);
    return JSON.parse(result.out);
}

test.each([".", "..", "..."])("cold search and export reject the dot-only slug %s", (slug) => {
    const error = {code: 1, out: "", err: "Invalid project slug\n"};
    expect(run(["parax.ts", "search", "missing"], undefined, slug)).toEqual(error);
    expect(run(["parax.ts", "export", "parax_plans", "missing"], undefined, slug)).toEqual(error);
    expect(existsSync(root)).toBe(false);
});

test("cold reads search both worktree documents without creating state", () => {
    expect(search("missing")).toEqual([]);
    expect(run(["parax.ts", "export", "parax_plans", "missing"]).code).toBe(1);
    expect(run(["parax-context-recovery.ts"]).code).toBe(0);
    writeFileSync(join(home, "TODOS.md"), "# TODOS\n\n## Completed\n");
    writeFileSync(join(home, "DESIGN.md"), renderDesignSystemInput({
        project: "Fixture", product_context: "Completed", aesthetic_direction: "Simple", typography: "Sans",
        color: "Blue", spacing: "8px", layout: "Grid", motion: "None",
        decision: {date: "2026-01-01", decision: "Use blue", rationale: "Contrast"},
    }).content);
    expect(search("completed").map((row) => row.source_id)).toEqual(["TODOS.md", "DESIGN.md"]);
    expect(existsSync(root)).toBe(false);
});

test("a linked project directory does not expose another project's index", () => {
    const saved = run(["parax-decision.ts", "write"], {decision: "Private roadmap"}, "other");
    expect(saved.code, saved.err).toBe(0);
    withAccountDb(root, (db) => ensureProject(db, {slug: "fixture"}));
    symlinkSync("other", join(root, "projects/fixture"), "dir");
    expect(search("roadmap")).toEqual([]);
    expect(run(["parax.ts", "export", "parax_decisions", JSON.parse(saved.out).id]))
        .toEqual({code: 1, out: "", err: "Document not found\n"});
});

test("redact and supersede preserve another linked project's decision, its index and local reference events", () => {
    const saved = run(["parax-decision.ts", "write"], {decision: "Private roadmap"}, "other");
    expect(saved.code, saved.err).toBe(0);
    const id = JSON.parse(saved.out).id;
    symlinkSync("other", join(root, "projects/fixture"), "dir");
    const redaction = run(["parax-decision.ts", "redact", id]);
    expect(redaction.code, redaction.err).toBe(0);
    const referenceId = JSON.parse(redaction.out).id;
    expect(run(["parax-decision.ts", "supersede", id], {decision: "Local choice"}).code).toBe(0);
    expect(run(["parax-decision.ts", "redact", referenceId]).code).toBe(0);
    expect(withProjectDbReadOnly(root, "other", (db) => db.query(`SELECT d.id, d.action, d.deleted_at, f.content
        FROM parax_decisions d LEFT JOIN parax_search_fts f ON f.source_table = 'parax_decisions' AND f.source_id = d.id
        WHERE d.id IN (?, ?) ORDER BY d.rowid`).all(id, referenceId))).toEqual([
        {id, action: "decide", deleted_at: null, content: "Private roadmap"},
        {id: referenceId, action: "redact", deleted_at: null, content: null},
    ]);
});

test("updating a learning replaces its searchable and exportable version", () => {
    const learning = {type: "pattern", key: "format", confidence: 8};
    expect(run(["parax-learning.ts", "log"], {...learning, insight: "Use bronze"}).code).toBe(0);
    const [old] = search("bronze");
    expect(run(["parax-learning.ts", "log"], {...learning, insight: "Use silver"}).code).toBe(0);
    expect(search("bronze")).toEqual([]);
    expect(run(["parax.ts", "export", "parax_learnings", old!.source_id]))
        .toEqual({code: 1, out: "", err: "Document not found\n"});
    const [current] = search("silver");
    expect(current!.content).toBe("Use silver");
    expect(run(["parax.ts", "export", "parax_learnings", current!.source_id]))
        .toEqual({code: 0, out: "Use silver", err: ""});
});

test("search and export follow replacement, withdrawal and pruning in the index", () => {
    const learning = {type: "pattern", key: "query"};
    expect(run(["parax-learning.ts", "log"], {...learning, insight: "Quartz data", confidence: 8}).code).toBe(0);
    const first = run(["parax-decision.ts", "write"], {decision: "Quartz choice"});
    expect(first.code, first.err).toBe(0);
    const id = JSON.parse(first.out).id;
    expect(search("quartz").map((row) => row.source_table).sort()).toEqual(["parax_decisions", "parax_learnings"]);
    const replacement = run(["parax-decision.ts", "supersede", id], {decision: "Revised choice"});
    expect(replacement.code, replacement.err).toBe(0);
    expect(run(["parax.ts", "export", "parax_decisions", id]).code).toBe(1);
    expect(run(["parax-decision.ts", "redact", JSON.parse(replacement.out).id]).code).toBe(0);
    expect(search("choice")).toEqual([]);
    expect(search("quartz")).toHaveLength(1);
    expect(run(["parax-learning.ts", "remove"], learning).out).toBe("REMOVED: 1\n");
    expect(search("quartz")).toEqual([]);
});

test("only the creator can list, read, recover, search or export a checkpoint", () => {
    const saved = writeContextCheckpoint("fixture", {title: "Private", branch: "main", files_modified: [],
        summary: "Confidential progress", decisions_made: "None", remaining_work: "Review", notes: "None"},
    {PARAX_STATE_ROOT: root});
    const dir = join(root, "projects/fixture");
    const before = readdirSync(dir);
    chmodSync(dir, 0o555);
    chmodSync(root, 0o555);
    let args: string[];
    try {
        const [hit] = search("confidential");
        expect(hit!.source_table).toBe("parax_checkpoints");
        args = ["parax.ts", "export", hit!.source_table, hit!.source_id];
        expect(run(args)).toEqual({code: 0, out: renderContextCheckpoint(saved.checkpoint), err: ""});
        expect(run([...args, "import"]).code).toBe(1);
        expect(run(["parax-context-recovery.ts"]).out).toContain("Confidential progress");
        expect(readdirSync(dir)).toEqual(before);
    } finally {
        chmodSync(root, 0o700);
        chmodSync(dir, 0o700);
    }
    withAccountDb(root, (db) => db.run("UPDATE parax_sync_state SET state_value = 'peer' WHERE state_key = 'current_user_id'"));
    expect(search("confidential")).toEqual([]);
    expect(run(args)).toEqual({code: 1, out: "", err: "Document not found\n"});
    expect(JSON.parse(run(["parax-context-checkpoint.ts", "list", "--all"]).out).checkpoints).toEqual([]);
    expect(run(["parax-context-checkpoint.ts", "read", saved.path]).code).toBe(2);
    const recovery = run(["parax-context-recovery.ts"]);
    expect(recovery.code, recovery.err).toBe(0);
    expect(recovery.out).not.toContain("Checkpoint:");
});
