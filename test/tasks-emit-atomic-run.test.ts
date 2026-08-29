/**
 * @fileoverview 验证阶段任务产物由 TypeScript 锁和原子写入器发布
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
function text(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

describe("phase task atomic publication", () => {
    test("production code locks the Plan and artifact family before atomic publication", () => {
        const source = text("bin/parax-phase-tasks.ts");
        const planLock = source.indexOf('withFileLock(planPath, "parax phase tasks plan read"');
        const familyLock = source.indexOf('withFileLock(join(directory, ".phase-tasks")');
        const publication = source.indexOf("writeFileAtomic(allocated.path, content)");
        const readback = source.indexOf("readArtifact(allocated.path, directory)");
        expect(planLock).toBeGreaterThanOrEqual(0);
        expect(familyLock).toBeGreaterThan(planLock);
        expect(publication).toBeGreaterThan(familyLock);
        expect(readback).toBeGreaterThan(publication);
    });

    test("production code never appends to or renames a durable JSONL path by hand", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).not.toContain("appendFileSync");
        expect(source).not.toContain("renameSync");
        expect(source).not.toContain("writeFileSync(allocated.path");
    });

    test("the consumer ignores only the atomic writer temp pattern", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain("ATOMIC_TEMP_BASENAME");
        expect(source).toContain("invalid phase task candidate");
        expect(source).toContain("artifact must use LF and exactly one final newline");
    });
});
