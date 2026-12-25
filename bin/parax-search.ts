#!/usr/bin/env bun
/**
 * @fileoverview 检索项目全文索引和当前工作树的待办及设计系统
 */
import {join} from "node:path";
import {indexedDocuments, type IndexedDocument} from "../lib/db";
import {inspectDesignSystem} from "../lib/design/design-system";
import {assertAbsoluteStateRoot, deriveSlug, paraxStateRoot} from "../lib/config/settings";
import {gitOutput} from "../lib/git-repo";
import {inspectTodos} from "../lib/services/todos";

/**
 * 在当前仓库根目录检索两份受版本控制的文档
 * @param query 查询文本
 */
function worktreeDocuments(query: string): IndexedDocument[] {
    const root = gitOutput(["rev-parse", "--show-toplevel"]);
    if (root === null) {
        return [];
    }
    const todos = inspectTodos(join(root, "TODOS.md"));
    const design = inspectDesignSystem(join(root, "DESIGN.md"));
    const results: IndexedDocument[] = [];
    for (const [title, document] of [["TODOS.md", todos], ["DESIGN.md", design]] as const) {
        if (document.status === "invalid") {
            console.error(`${title}: ${document.errors.join("; ")}`);
            process.exitCode = 1;
        } else if (document.status === "canonical") {
            const content = "design" in document ? document.design.content : document.snapshot.content;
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
            assertAbsoluteStateRoot();
            console.log(JSON.stringify([...indexedDocuments(paraxStateRoot(), deriveSlug(), query), ...worktreeDocuments(query)]));
        } catch (error) {
            console.error((error as Error).message);
            process.exitCode = 1;
        }
    }
}
