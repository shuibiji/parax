#!/usr/bin/env bun
/**
 * @fileoverview 检索项目全文索引和当前工作树的待办及设计系统
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import type {SearchFtsRow} from "../lib/db";
import {ACTIVE_DECISION} from "../lib/decision-log";
import {inspectDesignSystem} from "../lib/design/design-system-artifact";
import {readPlanning} from "../lib/artifacts/plan-artifact";
import {paraxStateRoot} from "../lib/config/settings";
import {inspectTodos} from "../lib/artifacts/todos-artifact";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug";

// 搜索结果沿用项目内的五个公开字段
type Document = Omit<SearchFtsRow, "project_id">;

/**
 * 按关键词检索或按来源精确取出可导出的文档，私有存档只对本人可见
 * @param query 查询文本或来源表和主键
 */
export function indexedDocuments(query: string | [string, string]): Document[] {
    assertAbsoluteStateRoot();
    return readPlanning(paraxStateRoot(), deriveSlug(), (db, projectId, user) => {
        const search = typeof query === "string";
        const where = search ? "parax_search_fts MATCH ?" : "source_table = ? AND source_id = ?";
        return db.query<Document, string[]>(`SELECT source_table, source_id, title, content, tags
            FROM parax_search_fts f WHERE f.project_id = ? AND ${where}
            AND CASE source_table
                WHEN 'parax_plans' THEN EXISTS (SELECT 1 FROM parax_plans WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_plan_directions' THEN EXISTS (SELECT 1 FROM parax_plan_directions
                    WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_decisions' THEN EXISTS (SELECT 1 FROM parax_decisions d
                    WHERE d.project_id = f.project_id AND d.id = f.source_id AND ${ACTIVE_DECISION})
                WHEN 'parax_learnings' THEN EXISTS (SELECT 1 FROM parax_learnings WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_cases' THEN EXISTS (SELECT 1 FROM parax_cases WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_qa_runs' THEN EXISTS (SELECT 1 FROM parax_qa_runs
                    WHERE project_id = f.project_id AND id = f.source_id AND report IS NOT NULL)
                WHEN 'parax_designs' THEN EXISTS (SELECT 1 FROM parax_designs
                    WHERE project_id = f.project_id AND id = f.source_id AND content <> '')
                WHEN 'parax_test_plans' THEN EXISTS (SELECT 1 FROM parax_test_plans
                    WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_context_checkpoints' THEN EXISTS (SELECT 1 FROM parax_context_checkpoints
                    WHERE project_id = f.project_id AND id = f.source_id AND user_id = ?)
            END ORDER BY rank`)
            .all(projectId, ...(search ? [`"${query.replaceAll('"', '""')}"`] : query), user);
    }) ?? [];
}

/**
 * 在当前仓库根目录检索两份受版本控制的文档
 * @param query 查询文本
 */
function worktreeDocuments(query: string): Document[] {
    const git = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {stdout: "pipe", stderr: "pipe"});
    if (git.exitCode !== 0) {
        return [];
    }
    const root = git.stdout.toString().trim();
    const path = join(root, "TODOS.md");
    const todos = inspectTodos(path);
    const design = inspectDesignSystem(join(root, "DESIGN.md"));
    const results: Document[] = [];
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
    const [query, ...extra] = process.argv.slice(2);
    if (!query?.trim() || extra.length) {
        console.error("Usage: parax search <query>");
        process.exitCode = 1;
    } else {
        try {
            console.log(JSON.stringify([...indexedDocuments(query), ...worktreeDocuments(query)]));
        } catch (error) {
            console.error((error as Error).message);
            process.exitCode = 1;
        }
    }
}
