#!/usr/bin/env bun
/**
 * @fileoverview 将可见的项目索引正文单向导出到标准输出
 */
import {indexedDocuments} from "../lib/db";
import {assertAbsoluteStateRoot, deriveSlug, paraxStateRoot} from "../lib/config/settings";

if (import.meta.main) {
    const [table, id, ...extra] = process.argv.slice(2);
    if (!table || !id || extra.length) {
        console.error("Usage: parax export <source_table> <source_id>");
        process.exitCode = 1;
    } else {
        try {
            assertAbsoluteStateRoot();
            const [document] = indexedDocuments(paraxStateRoot(), deriveSlug(), [table, id]);
            if (document) {
                process.stdout.write(document.content);
            } else {
                console.error("Document not found");
                process.exitCode = 1;
            }
        } catch (error) {
            console.error((error as Error).message);
            process.exitCode = 1;
        }
    }
}
