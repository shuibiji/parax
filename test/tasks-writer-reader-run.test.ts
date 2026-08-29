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
    test("publisher derives records from one strictly parsed durable Plan", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expectOrder(
            source,
            "function tasksFromPlan",
            "checkPlanArtifactShape(body)",
            "extractImplementationTasks(body)",
            "function publishArtifact",
            "const tasks = tasksFromPlan(planPath, phase)",
            "writeFileAtomic(allocated.path, content)",
            "readArtifact(allocated.path, directory)",
        );
        expect(source).toContain("Plan task T${index + 1} must be surfaced by ${phase} with a finding");
    });

    test("aggregator strictly parses the whole family before filtering", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expectOrder(
            source,
            "function readArtifactFamily",
            "readArtifact(join(directory, name), directory)",
            "function selectTasks",
            "artifact.metadata.plan === plan",
            "artifact.metadata.branch === branch",
            "commits.has(artifact.metadata.commit)",
            "function aggregateArtifacts",
            "readArtifactFamily(directory)",
        );
    });

    test("typed aggregation reaches the Plan merge writer without shell parsing", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain('"implementation-tasks-merge-staged"');
        expect(source).toContain("phase task aggregate could not update staged Plan");
        const autoplan = text("skills/autoplan/SKILL.md");
        expect(autoplan).toContain("parax-phase-tasks.ts aggregate-staged");
        expect(autoplan).not.toContain('find "$TASKS_DIR"');
        expect(autoplan).not.toContain("jq -Rc 'fromjson?");
    });
});
