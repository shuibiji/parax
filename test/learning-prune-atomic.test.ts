/**
 * @fileoverview 验证经验批量删除、索引回滚和并发追加
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {existsSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withParaxDb, withProjectRead} from "../lib/db";

const CLI = join(import.meta.dir, "../bin/parax-learning.ts");
const target = {type: "pitfall", key: "stale"};
const sample = {...target, insight: "first", confidence: 8};
let home: string;
let root: string;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "prune-"));
    root = join(home, "state");
});
afterEach(() => rmSync(home, {recursive: true, force: true}));

/**
 * 通过标准输入执行经验命令
 * @param command 经验操作
 * @param value 待写入的内容
 */
async function run(command: string, value: unknown) {
    const child = Bun.spawn([process.execPath, CLI, command], {
        cwd: home, env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: root, PARAX_PROJECT_SLUG: "project"},
        stdin: new Blob([typeof value === "string" ? value : JSON.stringify(value)]), stdout: "pipe", stderr: "pipe",
    });
    return {status: await child.exited, stdout: await new Response(child.stdout).text(), stderr: await new Response(child.stderr).text()};
}

/**
 * 核对经验与全文索引的对应关系
 */
function rows() {
    return withProjectRead(root, "project", (db, id) => db.query(`SELECT l.insight, f.content FROM parax_learnings l
        FULL JOIN (SELECT * FROM parax_search_fts WHERE source_table = 'parax_learnings') f
            ON f.project_id = l.project_id AND f.source_id = l.id
        WHERE coalesce(l.project_id, f.project_id) = ? ORDER BY l.rowid`).all(id));
}

test("removes all matching rows and only their indexes", async () => {
    expect((await run("log", sample)).status).toBe(0);
    expect((await run("log", {...sample, type: "tool", insight: "keep"})).status).toBe(0);
    expect((await run("log", {...sample, insight: "last"})).status).toBe(0);
    expect(await run("remove", target)).toEqual({status: 0, stdout: "REMOVED: 2\n", stderr: ""});
    expect(rows()).toEqual([{insight: "keep", content: "keep"}]);
    expect(await run("remove", target)).toEqual({status: 0, stdout: "REMOVED: 0\n", stderr: ""});
});

test("rejects malformed identities before creating the database", async () => {
    const fields = "learning: remove identity must contain exactly type and key\n";
    for (const [input, stderr] of [
        ["{", "learning: invalid JSON\n"], [{key: "stale"}, fields],
        [{...target, key: ""}, "learning: remove type and key must be non-empty strings\n"],
        [{...target, unexpected: true}, fields],
    ] as const) {
        expect(await run("remove", input)).toEqual({status: 1, stdout: "", stderr});
    }
    expect(existsSync(root)).toBe(false);
});

test("rolls back index deletion when learning deletion fails", async () => {
    expect((await run("log", sample)).status).toBe(0);
    expect((await run("log", sample)).status).toBe(0);
    const before = rows();
    withParaxDb(root, (db) => db.run(`CREATE TRIGGER block_learning_delete BEFORE DELETE ON parax_learnings
        BEGIN SELECT RAISE(ABORT, 'blocked learning delete'); END`));
    const result = await run("remove", target);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("blocked learning delete");
    expect(result.stdout).toBe("");
    expect(JSON.parse((await run("stats", {})).stdout).rawCount).toBe(2);
    expect(rows()).toEqual(before);
});

test("keeps the learning and its index consistent after concurrent removal and append", async () => {
    expect((await run("log", sample)).status).toBe(0);
    const [removed, logged] = await Promise.all([run("remove", target), run("log", {...sample, key: "other", insight: "keep"})]);
    expect(removed.status, removed.stderr).toBe(0);
    expect(logged.status, logged.stderr).toBe(0);
    expect(rows()).toEqual([{insight: "keep", content: "keep"}]);
});
