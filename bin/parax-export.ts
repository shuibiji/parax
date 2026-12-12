#!/usr/bin/env bun
/**
 * @fileoverview 将可见的项目索引正文单向导出到标准输出
 */
import {indexedDocuments} from "./parax-search";

if (import.meta.main) {
    try {
        const [table, id, ...extra] = process.argv.slice(2);
        if (!table || !id || extra.length) {
            throw new Error("Usage: parax export <source_table> <source_id>");
        }
        const [document] = indexedDocuments([table, id]);
        if (!document) {
            throw new Error("Document not found");
        }
        process.stdout.write(document.content);
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
    }
}
