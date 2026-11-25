/**
 * @fileoverview 验证历史经验必须转化为可观察的实际工作
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";
import {genCompletionAudit} from "../scripts/resolvers/gen-review-completion-audit.ts";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 查找消费历史经验合同的 Skill 模板
 * @returns 模板相对路径
 */
function consumers(): string[] {
    return [...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})]
        .filter((relative) =>
            readFileSync(join(ROOT, relative), "utf8").includes("{{PRIOR_LEARNINGS}}")
        )
        .sort();
}

describe("prior learning application contract", () => {
    test("search alone cannot be reported as application", () => {
        const prose = genPriorLearnings("claude");
        expect(prose).toContain("A search result is not an applied learning");
        expect(prose).toContain("artifact, code change, case, or finding");
        expect(prose).toContain("include this completion line");
        expect(prose).toContain("Do not print `Prior learning applied`");
    });

    test("each consumer receives the application contract on both hosts", () => {
        const files = consumers();
        expect(files.length).toBeGreaterThan(0);
        for (const relative of files) {
            const template = readFileSync(join(ROOT, relative), "utf8");
            const skill = relative.split("/")[1]!;
            for (const hostName of ["claude", "codex"] as const) {
                const rendered = renderTemplate(template, skill, getHostConfig(hostName));
                expect(rendered, `${hostName}:${relative}`).toContain(
                    "A search result is not an applied learning",
                );
            }
        }
    });

    test("shared consumers do not rerun an unguarded learning search", () => {
        for (const relative of consumers().filter((file) => file !== "skills/learn/SKILL.md.tmpl")) {
            const template = readFileSync(join(ROOT, relative), "utf8");
            expect(template, relative).not.toContain("parax-learning.ts search");
        }
    });

    test("keeps learning failures scoped to the consuming operation", () => {
        const shipAdversarial = readFileSync(
            join(ROOT, "skills", "ship", "sections", "adversarial.md.tmpl"),
            "utf8",
        );
        expect(shipAdversarial).toContain("continue to the version bump and CHANGELOG steps");
        expect(shipAdversarial).toContain("report the actual error");
        expect(shipAdversarial).toContain("use none of the failed or partial output");
        expect(shipAdversarial).not.toContain("2>/dev/null || true");
        expect(shipAdversarial).toContain('parax-learning.ts" search');
        expect(shipAdversarial).not.toContain("|| exit $?");

        const completionAudit = genCompletionAudit("review");
        expect(completionAudit).toContain('parax-learning.ts" log');
        expect(completionAudit).toContain("Exit zero confirms that the learning was saved");
        expect(completionAudit.replace(/\s+/g, " ")).toContain(
            "If logging fails, report the actual error, skip this optional record, and continue independent work",
        );
    });

    test("keeps a selected checklist running when its learning lookup fails", () => {
        const checklistProse = genReviewParallelChecklists("review", "claude");
        expect(checklistProse).toContain('parax-learning.ts" search');
        expect(checklistProse).toContain("If none are found, continue silently.");
        expect(checklistProse).toContain("report the actual error, discard the partial output, and dispatch the checklist without learnings.");
    });
});
