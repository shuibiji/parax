/**
 * @fileoverview 验证项目全文检索、工作树冷搜、私有存档和单向导出
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {writeContextCheckpoint, renderContextCheckpoint} from "../lib/services/context-checkpoint";
import {ensureProject, refreshFts, withParaxDb, withParaxDbReadOnly, type SearchFtsRow} from "../lib/db";
import {renderDesignSystemInput} from "../lib/design/design-system";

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
 * @param slug 项目代号
 */
function search(query: string, slug = "fixture"): Omit<SearchFtsRow, "project_id">[] {
    const result = run(["parax.ts", "search", query], undefined, slug);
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
    expect(run(["parax.ts", "export", "parax_plans", "missing"])).toEqual({code: 1, out: "", err: "Document not found\n"});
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

test("search and export isolate projects sharing a database", () => {
    const saved = run(["parax-decision.ts", "write"], {decision: "Private roadmap"}, "other");
    expect(saved.code, saved.err).toBe(0);
    expect(search("roadmap")).toEqual([]);
    expect(withParaxDbReadOnly(root, db => db.query("SELECT slug FROM parax_projects").all())).toEqual([{slug: "other"}]);
    withParaxDb(root, (db) => ensureProject(db, {slug: "fixture"}));
    expect(search("roadmap")).toEqual([]);
    expect(run(["parax.ts", "export", "parax_decisions", JSON.parse(saved.out).id]))
        .toEqual({code: 1, out: "", err: "Document not found\n"});
});

test("redact and supersede preserve another project's decision, its index and local reference events", () => {
    const saved = run(["parax-decision.ts", "write"], {decision: "Private roadmap"}, "other");
    expect(saved.code, saved.err).toBe(0);
    const id = JSON.parse(saved.out).id;
    const redaction = run(["parax-decision.ts", "redact", id]);
    expect(redaction.code, redaction.err).toBe(0);
    const referenceId = JSON.parse(redaction.out).id;
    expect(run(["parax-decision.ts", "supersede", id], {decision: "Local choice"}).code).toBe(0);
    expect(run(["parax-decision.ts", "redact", referenceId]).code).toBe(0);
    expect(search("roadmap", "other").map(row => row.source_id)).toEqual([id]);
    expect(search("choice", "other")).toEqual([]);
    expect(search("choice").map(row => row.content)).toEqual(["Local choice"]);
    expect(withParaxDbReadOnly(root, (db) => db.query(`SELECT d.id, d.action, d.decision, f.content
        FROM parax_decisions d JOIN parax_projects p ON p.id = d.project_id
        LEFT JOIN parax_search_fts f ON f.project_id = d.project_id AND f.source_table = 'parax_decisions' AND f.source_id = d.id
        WHERE (p.slug = 'other' AND d.id = ?) OR (p.slug = 'fixture' AND d.id = ?) ORDER BY d.rowid`).all(id, referenceId))).toEqual([
        {id, action: "decide", decision: "Private roadmap", content: "Private roadmap"},
        {id: referenceId, action: "redact", decision: null, content: null},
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
    // 保留旧索引项，检索和导出仍按引用关系排除旧决定
    withParaxDb(root, db => refreshFts(db, {project_id: ensureProject(db, {slug: "fixture"}).id,
        source_table: "parax_decisions", source_id: id, title: "Quartz choice", content: "Quartz choice", tags: ""}));
    expect(run(["parax.ts", "export", "parax_decisions", id])).toEqual({code: 1, out: "", err: "Document not found\n"});
    expect(run(["parax-decision.ts", "redact", JSON.parse(replacement.out).id]).code).toBe(0);
    expect(search("choice")).toEqual([]);
    expect(search("quartz")).toHaveLength(1);
    expect(run(["parax-learning.ts", "remove"], learning)).toEqual({code: 0, out: "REMOVED: 1\n", err: ""});
    expect(search("quartz")).toEqual([]);
});

test("search and export require live QA, design and test plan sources in the indexed project", () => {
    const expected: Record<string, string> = {parax_designs: "Quartz design", parax_qa_runs: "Quartz report", parax_test_plans: "Quartz tests"};
    const tables = Object.keys(expected);
    withParaxDb(root, db => {
        const project = ensureProject(db, {slug: "fixture"}).id;
        const other = ensureProject(db, {slug: "other"}).id;
        const columns = "id, created_by, created_at, updated_by, updated_at, project_id";
        const values = "'doc', 'u', 't', 'u', 't', ?";
        db.run(`INSERT INTO parax_qa_runs (${columns}, owner, commit_sha, source_dirty, report)
            VALUES (${values}, 'qa', 'rev', 0, 'Quartz report')`, [project]);
        db.run(`INSERT INTO parax_designs (${columns}, kind, run_key, content)
            VALUES (${values}, 'approval', 'r', 'Quartz design')`, [project]);
        db.run(`INSERT INTO parax_test_plans (${columns}, source, branch, repo, generated_on, content)
            VALUES (${values}, 'eng-review', 'main', 'fixture', 't', 'Quartz tests')`, [project]);
        for (const table of tables) {
            const column = table === "parax_qa_runs" ? "report" : "content";
            const {content} = db.query<{content: string}, []>(`SELECT ${column} AS content FROM ${table}`).get()!;
            for (const projectId of [project, other]) {
                refreshFts(db, {project_id: projectId, source_table: table, source_id: "doc", title: table, content, tags: ""});
            }
        }
    });
    const hits = search("Quartz");
    expect(hits.map(row => row.source_table).sort()).toEqual(tables);
    expect(search("Quartz", "other")).toEqual([]);
    for (const hit of hits) {
        const args = ["parax.ts", "export", hit.source_table, "doc"];
        const content = expected[hit.source_table]!;
        expect(hit.content).toBe(content);
        expect(run(args)).toEqual({code: 0, out: content, err: ""});
        expect(run(args, undefined, "other")).toEqual({code: 1, out: "", err: "Document not found\n"});
    }
    withParaxDb(root, db => db.run(`UPDATE parax_qa_runs SET report = NULL;
        UPDATE parax_designs SET content = ''; DELETE FROM parax_test_plans`));
    expect(search("Quartz")).toEqual([]);
    for (const table of tables) {
        expect(run(["parax.ts", "export", table, "doc"])).toEqual({code: 1, out: "", err: "Document not found\n"});
    }
});

test("only the owner can list, read, recover, search or export a checkpoint", () => {
    const saved = writeContextCheckpoint("fixture", {title: "Private", branch: "main", files_modified: [],
        summary: "Confidential progress", decisions_made: "None", remaining_work: "Review", notes: "None"},
    {PARAX_STATE_ROOT: root});
    // 让审计创建者和存档归属不同，验证读者按归属筛选
    withParaxDb(root, db => db.run("UPDATE parax_context_checkpoints SET created_by = 'peer' WHERE project_id = ?",
        [ensureProject(db, {slug: "fixture"}).id]));
    const before = readdirSync(root);
    chmodSync(root, 0o555);
    let args: string[];
    try {
        const [hit] = search("confidential");
        expect(hit!.source_table).toBe("parax_context_checkpoints");
        args = ["parax.ts", "export", hit!.source_table, hit!.source_id];
        expect(run(args)).toEqual({code: 0, out: renderContextCheckpoint(saved.checkpoint), err: ""});
        expect(run([...args, "import"])).toEqual({code: 1, out: "", err: "Usage: parax export <source_table> <source_id>\n"});
        expect(run(["parax-context-recovery.ts"]).out).toContain("Confidential progress");
        expect(readdirSync(root)).toEqual(before);
    } finally {
        chmodSync(root, 0o700);
    }
    withParaxDb(root, (db) => db.run("UPDATE parax_local_state SET state_value = 'peer' WHERE state_key = 'current_user_id'"));
    expect(search("confidential")).toEqual([]);
    expect(run(args)).toEqual({code: 1, out: "", err: "Document not found\n"});
    const list = run(["parax-context-checkpoint.ts", "list", "--all"]);
    expect(list.code, list.err).toBe(0);
    expect(JSON.parse(list.out)).toEqual({branch: "main", checkpoints: [], unreadable: []});
    expect(run(["parax-context-checkpoint.ts", "read", saved.path]))
        .toEqual({code: 2, out: "", err: `Context checkpoint not found: ${saved.path}\n`});
    const recovery = run(["parax-context-recovery.ts"]);
    expect(recovery.code, recovery.err).toBe(0);
    expect(recovery.out).not.toContain("Checkpoint:");
});
