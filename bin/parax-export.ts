#!/usr/bin/env bun
/**
 * @fileoverview 将可见的项目索引正文单向导出到标准输出
 */
import {indexedDocuments} from "./parax-search";

if (import.meta.main) {
    const [table, id, ...extra] = process.argv.slice(2);
    if (!table || !id || extra.length) {
        console.error("Usage: parax export <source_table> <source_id>");
        process.exitCode = 1;
    } else {
        try {
            const [document] = indexedDocuments([table, id]);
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
