/**
 * @fileoverview 验证计划设计评审的工作流和产物接线契约
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";
import {
    genPhaseTasksPublish,
    genTasksSectionEmit,
} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan-design-review", "SKILL.md.tmpl");
const SECTION_TEMPLATE = join(
    ROOT,
    "skills",
    "plan-design-review",
    "sections",
    "review-sections.md.tmpl",
);
const temporaryRoots: string[] = [];

/**
 * 读取存在的文件
 * @param path 文件路径
 * @returns 文件内容或空字符串
 */
function readIfPresent(path: string): string {
    return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/**
 * 压缩文本空白
 * @param text 原始文本
 * @returns 压缩后的文本
 */
function flat(text: string): string {
    return text.replace(/\s+/g, " ");
}

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("plan-design-review workflow contract", () => {
    test("the standalone skill requires one selected plan and exits cleanly for no UI scope", () => {
        const text = readIfPresent(TEMPLATE);
        expect(text).toContain("{{PLAN_SELECTION_POLICY:required}}");
        expect(flat(text)).toMatch(/no UI scope[\s\S]*do not create/i);
        for (const artifact of [
            "design run",
            "task JSONL",
            "review record",
            "Approved Mockups",
        ]) {
            expect(flat(text)).toContain(artifact);
        }
    });

    test("DESIGN.md is optional and never created by this workflow", () => {
        const text = flat(readIfPresent(TEMPLATE));
        expect(text).toContain("DESIGN.md");
        expect(text).toMatch(/if it exists|when present/i);
        expect(text).toMatch(/do not create|never create/i);
    });

    test("all seven technical review dimensions are present", () => {
        const section = readIfPresent(SECTION_TEMPLATE);
        for (const dimension of [
            "Information Architecture",
            "Interaction State Coverage",
            "User Journey & Emotional Arc",
            "AI Slop Risk",
            "Design System Alignment",
            "Responsive & Accessibility",
            "Unresolved Design Decisions",
        ]) {
            expect(section, `missing design dimension: ${dimension}`).toContain(dimension);
        }
    });

    test("the workflow has variants, host inspection, board feedback, and approval", () => {
        const text = flat(`${readIfPresent(TEMPLATE)}\n${readIfPresent(SECTION_TEMPLATE)}`);
        for (const term of [
            "variant-A",
            "variant-B",
            "variant-C",
            "pass | fail | unchecked",
            "comparison board",
            "feedback-pending.json",
            "feedback.json",
            "approved.json",
        ]) {
            expect(text, `missing visual workflow term: ${term}`).toContain(term);
        }
        expect(text).toContain("parax-design.ts feedback pending");
        expect(text).toContain("parax-design.ts feedback submitted");
        expect(text).toMatch(/Do not ask the user which image they chose/i);
    });

    test("the skill avoids persona, expert, role-play, and viewpoint framing", () => {
        const text = `${readIfPresent(TEMPLATE)}\n${readIfPresent(SECTION_TEMPLATE)}`;
        expect(text.trim().length, "design review prose is missing").toBeGreaterThan(0);
        for (const forbidden of [
            /you are (?:an?|the) .*designer/i,
            /\bexpert\b/i,
            /\bpersona\b/i,
            /\brole[- ]?play/i,
            /\bviewpoint\b/i,
            /outside design voices/i,
        ]) {
            expect(text).not.toMatch(forbidden);
        }
    });

    test("standalone completion writes the plan, task artifact, ledger, report, and exit gate", () => {
        const text = flat(`${readIfPresent(TEMPLATE)}\n${readIfPresent(SECTION_TEMPLATE)}`);
        expect(text).toContain("TASKS_SECTION_EMIT:plan-design-review");
        expect(text).toContain("PARAX_REVIEW_LOG");
        expect(text).toContain("PLAN_FILE_REVIEW_REPORT");
        expect(text).toContain("EXIT_PLAN_MODE_GATE");
        expect(text).toContain("parax-plan.ts publish-revision");
    });
});

describe("initial design review artifact wiring", () => {
    test("design-review is an allowed task phase with a TypeScript publisher", () => {
        const staging = genTasksSectionEmit("plan-design-review");
        const publication = genPhaseTasksPublish("plan-design-review");
        expect(staging).toContain('"surfacedBy": "plan-design-review — specific finding text"');
        expect(staging).not.toContain("phase-complete");
        expect(publication).toContain("parax-phase-tasks.ts publish 'plan-design-review'");
        expect(publication).toContain("phase-complete");
        expect(publication).toContain("task_count:0");
    });

    test("the living-plan report has a Design Review row scoped to the current plan", () => {
        const text = flat(genPlanFileReviewReport());
        expect(text.includes("plan-design-review"), "report does not parse design review rows").toBe(true);
        expect(text.includes("| Design Review"), "report has no Design Review row").toBe(true);
        expect(
            /Design Review row[\s\S]*current plan basename/.test(text),
            "Design Review is not scoped to the selected plan",
        ).toBe(true);
        expect(
            /plan-design-review[\s\S]*unresolved/.test(text),
            "Design Review unresolved decisions are not aggregated",
        ).toBe(true);
    });

    test("the dashboard shows design evidence without granting ship clearance", () => {
        const text = flat(genReviewDashboard("plan-design-review"));
        expect(text.includes("plan-design-review"), "dashboard has no design row source").toBe(true);
        expect(
            /plan-design-review[\s\S]{0,500}informational/i.test(text),
            "dashboard does not mark design evidence informational",
        ).toBe(true);
        expect(
            /(?:design[- ]review|design evidence)[\s\S]{0,500}(does not|never|none).*clearance/i.test(text),
            "dashboard lets design review grant ship clearance",
        ).toBe(true);
    });

    test("the review-log CLI validates plan-design-review plan basenames", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-plan-design-review-log-"));
        temporaryRoots.push(root);
        const home = join(root, "home");
        const repo = join(root, "repo");
        mkdirSync(home);
        mkdirSync(repo);
        const env = {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: join(home, ".parax"),
        };
        /**
         * 运行夹具仓库的 Git 命令
         * @param args Git 参数
         * @returns 子进程结果
         */
        const git = (...args: string[]) => spawnSync("git", args, {
            cwd: repo,
            env,
            encoding: "utf8",
            timeout: 15_000,
        });
        for (const args of [
            ["init", "-b", "main"],
            ["config", "user.name", "plan design fixture"],
            ["config", "user.email", "plan-design@fixture.invalid"],
        ]) {
            const result = git(...args);
            expect(result.status, result.stderr).toBe(0);
        }
        writeFileSync(join(repo, "README.md"), "fixture\n");
        expect(git("add", "README.md").status).toBe(0);
        expect(git("commit", "-m", "fixture").status).toBe(0);

        /**
         * 写入计划设计评审台账
         * @param plan 计划文件名
         * @returns 子进程结果
         */
        const run = (plan: string) => spawnSync(
            "bun",
            [join(ROOT, "bin", "parax-review-log.ts"), "write"],
            {
                cwd: repo,
                env,
                encoding: "utf8",
                timeout: 20_000,
                input: JSON.stringify({
                    type: "plan-design-review",
                    plan,
                    status: "clean",
                    unresolved: 0,
                    issues_found: 0,
                    visual_status: "unchecked",
                    design_review_run_id: "design-run-1",
                    approved_mockup_run_ids: [],
                }),
            },
        );

        const invalid = run("../wrong-plan.md");
        expect(invalid.status).toBe(1);
        expect(invalid.stderr).toContain("valid plan basename");
        const valid = run("author-main-plan-20260822-000000.md");
        expect(valid.status, valid.stderr).toBe(0);
    });
});
