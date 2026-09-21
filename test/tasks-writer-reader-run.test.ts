/**
 * @fileoverview 验证阶段任务从计划节点到严格聚合写回的生产链路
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

/**
 * 断言标记按顺序出现
 * @param source 待检查正文
 * @param markers 有序标记
 */
function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker);
        expect(current, `${marker} missing`).toBeGreaterThan(previous);
        previous = current;
    }
}

describe("phase task producer to consumer lineage", () => {
    test("publisher validates design task input separately from the published Plan", () => {
        const source = text("bin/parax-phase-tasks.ts");
        const reader = source.slice(source.indexOf("function tasksFromSource"), source.indexOf("function allocateArtifact"));
        expectOrder(
            reader,
            'if (phase === "plan-design-review")',
            "readImplementationTaskDrafts(sourcePath)",
            'replaceImplementationTasks("# Plan\\n", input.tasks, input.placeholder)',
            'body = readText(sourcePath, "Plan")',
            "checkPlanArtifactShape(body)",
            "extractImplementationTasks(body)",
        );
        expect(reader).toContain("Plan task has an invalid planning review source");
        const publisher = source.slice(source.indexOf("function publishArtifact"), source.indexOf("function selectTasks"));
        expectOrder(
            publisher,
            'withFileLock(planPath, "parax phase tasks plan identity"',
            'withFileLock(sourcePath, "parax phase tasks source read"',
            'checkPlanArtifactShape(readText(planPath, "Plan"))',
            "const tasks = tasksFromSource(sourcePath, phase)",
            "const plan = basename(planPath)",
            "const commit = currentCommit(root)",
            "writeFileAtomic(path, content, 0o600)",
            "readArtifact(path, directory)",
        );
    });

    test("aggregator strictly parses the whole family before filtering", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expectOrder(
            source,
            "function readArtifactFamily",
            "readArtifact(join(directory, name), directory)",
            "function selectTasks",
            "function aggregateArtifacts",
        );
        const aggregate = source.slice(
            source.indexOf("function aggregateArtifacts"),
            source.indexOf("function aggregateIntoPlan"),
        );
        expect(aggregate).toContain("readArtifactFamily(directory)");
        expectOrder(
            source.slice(source.indexOf("function selectTasks"), source.indexOf("function aggregateArtifacts")),
            "artifact.metadata.plan === plan",
            "commits.has(artifact.metadata.commit)",
        );
        expect(source).not.toContain("artifact.metadata.branch === branch");
        expect(source).not.toContain("metadata.run_id");
        expect(source).not.toContain("source_id");
    });

    test("Autoplan consumes the strict phase family through the supported Plan writer", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain('"replace-tasks"');
        expect(source).not.toContain('"merge-tasks"');
        expect(source).toContain("phase task aggregate could not update staged Plan");
        const autoplan = text("skills/autoplan/SKILL.md");
        expect(autoplan).toContain("parax-phase-tasks.ts aggregate-staged");
        expect(autoplan).toContain("reads the published phase JSONL family");
        expect(autoplan).not.toContain('find "$TASKS_DIR"');
        expect(autoplan).not.toContain("jq -Rc 'fromjson?");
    });
});
