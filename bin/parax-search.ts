#!/usr/bin/env bun
/**
 * @fileoverview 检索项目全文索引和当前工作树的待办及设计系统
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {readUserProject} from "../lib/context-checkpoint";
import type {SearchFtsRow} from "../lib/db";
import {inspectDesignSystem} from "../lib/design-system-artifact";
import {paraxStateRoot} from "../lib/project-settings";
import {inspectTodos} from "../lib/todos-artifact";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug";

/**
 * 按关键词检索或按来源精确取出可导出的文档，私有存档只对本人可见
 * @param query 查询文本或来源表和主键
 */
export function indexedDocuments(query: string | [string, string]): SearchFtsRow[] {
    assertAbsoluteStateRoot();
    return readUserProject(paraxStateRoot(), deriveSlug(), (db, projectId, user) => {
        const search = typeof query === "string";
        const where = search ? "parax_search_fts MATCH ?" : "source_table = ? AND source_id = ?";
        return db.query<SearchFtsRow, (string | null)[]>(`SELECT * FROM parax_search_fts WHERE ${where}
            AND CASE source_table
                WHEN 'parax_plans' THEN (SELECT project_id FROM parax_plans WHERE id = source_id AND deleted_at IS NULL)
                WHEN 'parax_plan_directions' THEN (SELECT project_id FROM parax_plan_directions WHERE id = source_id AND deleted_at IS NULL)
                WHEN 'parax_decisions' THEN (SELECT project_id FROM parax_decisions WHERE id = source_id AND deleted_at IS NULL)
                WHEN 'parax_learnings' THEN (SELECT project_id FROM parax_learnings WHERE id = source_id AND deleted_at IS NULL)
                WHEN 'parax_cases' THEN (SELECT project_id FROM parax_cases WHERE id = source_id AND deleted_at IS NULL)
                WHEN 'parax_checkpoints' THEN (SELECT project_id FROM parax_checkpoints
                    WHERE id = source_id AND deleted_at IS NULL AND created_by = ?)
            END = ? ORDER BY rank`)
            .all(...(search ? [`"${query.replaceAll('"', '""')}"`] : query), user, projectId);
    }) ?? [];
}

/**
 * 在当前仓库根目录检索两份受版本控制的文档
 * @param query 查询文本
 */
function worktreeDocuments(query: string): SearchFtsRow[] {
    const git = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {stdout: "pipe", stderr: "pipe"});
    if (git.exitCode !== 0) {
        return [];
    }
    const root = git.stdout.toString().trim();
    const path = join(root, "TODOS.md");
    const todos = inspectTodos(path);
    const design = inspectDesignSystem(join(root, "DESIGN.md"));
    const results: SearchFtsRow[] = [];
    for (const [title, document] of [["TODOS.md", todos], ["DESIGN.md", design]] as const) {
        if (document.status === "invalid") {
            console.error(`${title}: ${document.errors.join("; ")}`);
            process.exitCode = 1;
        } else if (document.status === "canonical") {
            const content = "design" in document ? document.design.content : readFileSync(path, "utf8");
            if (content.toLowerCase().includes(query.toLowerCase())) {
                results.push({source_table: "worktree", source_id: title, title, content, tags: ""});
            }
        }
    }
    return results;
}

if (import.meta.main) {
    try {
        const [query, ...extra] = process.argv.slice(2);
        if (!query?.trim() || extra.length) {
            throw new Error("Usage: parax search <query>");
        }
        console.log(JSON.stringify([...indexedDocuments(query), ...worktreeDocuments(query)]));
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
    }
}
