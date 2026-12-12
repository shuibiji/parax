/**
 * @fileoverview 验证经验批量软删、索引回滚和并发追加
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {existsSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withProjectDb, withProjectDbReadOnly} from "../lib/db";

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
        cwd: home, env: {...process.env, HOME: home, PARAX_STATE_ROOT: root, PARAX_PROJECT_SLUG: "project"},
        stdin: new Blob([typeof value === "string" ? value : JSON.stringify(value)]), stdout: "pipe", stderr: "pipe",
    });
    return {status: await child.exited, stdout: await new Response(child.stdout).text(), stderr: await new Response(child.stderr).text()};
}

/**
 * 核对经验与全文索引的对应关系
 */
function rows() {
    return withProjectDbReadOnly(root, "project", (db) => db.query(`SELECT l.insight, l.deleted_at IS NOT NULL AS removed,
        f.content FROM parax_learnings l LEFT JOIN parax_search_fts f ON f.source_id = l.id ORDER BY l.rowid`).all());
}

test("removes all matching rows and only their indexes", async () => {
    expect((await run("log", sample)).status).toBe(0);
    expect((await run("log", {...sample, type: "tool", insight: "keep"})).status).toBe(0);
    expect((await run("log", {...sample, insight: "last"})).status).toBe(0);
    expect(await run("remove", target)).toEqual({status: 0, stdout: "REMOVED: 2\n", stderr: ""});
    expect(rows()).toEqual([{insight: "first", removed: 1, content: null}, {insight: "keep", removed: 0, content: "keep"},
        {insight: "last", removed: 1, content: null}]);
    expect((await run("remove", target)).stdout).toBe("REMOVED: 0\n");
});

test("rejects malformed identities before creating either database", async () => {
    for (const input of ["{", {key: "stale"}, {...target, key: ""}, {...target, unexpected: true}]) {
        expect((await run("remove", input)).status).toBe(1);
    }
    expect(existsSync(root)).toBe(false);
});

test("rolls back the whole removal when index deletion fails", async () => {
    expect((await run("log", sample)).status).toBe(0);
    expect((await run("log", sample)).status).toBe(0);
    withProjectDb(root, "project", (db) => db.exec("DROP TABLE parax_search_fts"));
    const result = await run("remove", target);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("parax_search_fts");
    expect(result.stdout).toBe("");
    expect(JSON.parse((await run("stats", {})).stdout).rawCount).toBe(2);
});

test("serializes removal with a concurrent append", async () => {
    expect((await run("log", sample)).status).toBe(0);
    const [removed, logged] = await Promise.all([run("remove", target), run("log", {...sample, key: "other", insight: "keep"})]);
    expect(removed.status, removed.stderr).toBe(0);
    expect(logged.status, logged.stderr).toBe(0);
    expect(rows()).toEqual([{insight: "first", removed: 1, content: null}, {insight: "keep", removed: 0, content: "keep"}]);
});
