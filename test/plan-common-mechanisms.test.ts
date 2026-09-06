/**
 * @fileoverview 验证单个 Plan 对共享机制的接线顺序、宿主分支和严格 CLI 结果
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {getHostConfig} from "../hosts";
import {addTodo} from "../lib/todos-artifact.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import type {BuildContext} from "../scripts/resolvers";
import {genCaptureLearnings} from "../scripts/resolvers/gen-capture-learnings.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";
import {genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const PLAN_TEMPLATE = readFileSync(join(ROOT, "skills", "plan", "SKILL.md.tmpl"), "utf8");
const PLAN_WRITING = readFileSync(
    join(ROOT, "skills", "plan", "sections", "plan-writing.md.tmpl"),
    "utf8",
);

/**
 * 构建 Plan 的宿主上下文
 * @param hostName 宿主名称
 * @returns 动态构建上下文
 */
function context(hostName: "claude" | "codex"): BuildContext {
    return {
        skillName: "plan",
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin/",
        model: hostName,
        hostName,
    };
}

/**
 * 校验一组标记严格递增
 * @param text 待检查正文
 * @param markers 有序标记
 */
function expectOrder(text: string, markers: readonly string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const index = text.indexOf(marker);
        expect(index, `missing or reordered marker: ${marker}`).toBeGreaterThan(previous);
        previous = index;
    }
}

/**
 * 执行隔离夹具中的生产 CLI
 * @param root 夹具根目录
 * @param script CLI 文件名
 * @param args 命令参数
 * @param input 标准输入
 * @returns 子进程结果
 */
function runCli(root: string, script: string, args: string[], input = "") {
    return spawnSync("bun", [join(root, "bin", script), ...args], {
        cwd: root,
        encoding: "utf8",
        input,
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: root,
            PARAX_STATE_ROOT: join(root, ".parax"),
            TMPDIR: join(root, "tmp"),
        },
    });
}

describe("Plan common mechanism wiring", () => {
    test("keeps shared mechanisms at their current Plan phase boundaries", () => {
        expectOrder(PLAN_TEMPLATE, [
            "{{PRIOR_LEARNINGS}}",
            "## Phase 1: Context Gathering",
            "{{TODOS_POLICY:read}}",
            "{{SECTION_INDEX:plan}}",
            "## Phase 2: Requirement Clarification",
            "## Phase 2.5: Related Plan Discovery",
            "## Phase 2.75: External Practices",
            "## Phase 3: Premise Challenge",
            "{{PLAN_INDEPENDENT_REVIEW}}",
            "## Phase 4: Alternatives Generation",
            "## Phase 4.5: Plan Synthesis",
            "{{PLAN_SECTIONS}}",
            "{{SECTION:plan-writing}}",
            "{{CAPTURE_LEARNINGS}}",
        ]);
        expectOrder(PLAN_WRITING, [
            "## Phase 5: Formal Plan",
            "<parax-qid:plan-publication-approve>",
            "printf '%s' \"$PLAN_JSON\" | bun ${PARAX_ROOT}/bin/parax-plan.ts publish",
            "## Phase 6: Handoff",
        ]);
        expect(PLAN_TEMPLATE).toContain(
            "Before any external search, ask whether the user permits a search using generalized category terms",
        );
        expect(PLAN_TEMPLATE).toContain("without the project name or internal identifiers");
        expect(PLAN_TEMPLATE).toContain("Cite the source for every conclusion used later");
        expect(PLAN_TEMPLATE).toContain(
            "how those findings confirm or change the premises to challenge in Phase 3",
        );
        expect(PLAN_TEMPLATE).toContain(
            "Do not return a source list without explaining its effect on this Plan",
        );
        expect(PLAN_TEMPLATE).toContain(
            "When permission is declined or external search is unavailable, continue from user and repository evidence",
        );
        expect(PLAN_TEMPLATE).toContain("without presenting external conclusions");
    });

    test("keeps Plan-specific read, filter, and capture failure rules", () => {
        const prior = genPriorLearnings();
        const todos = genTodosPolicy("read");
        const capture = genCaptureLearnings("plan");

        expect(prior).toContain("A search result is not an applied learning");
        expect(prior).toContain("Only entries you stated yourself cross over");
        expect(prior).toContain("`true` → add `--cross-project`");
        expect(todos).toContain("consume the returned `content`, `open`, and `completed` fields");
        expect(todos).toContain("Completed records are history, not current work");
        expect(todos).toContain("Do not write, annotate, or complete any item in this mode");
        expect(capture).toContain('"skill":"plan"');
        expect(capture).toContain("A non-zero exit means no record was written");
        expect(capture).toContain("report the exact validation or ledger error and STOP");
    });

    test("generates one-review behavior for both Plan hosts without merging their branches", () => {
        const claude = genPlanIndependentReview(context("claude"));
        const codex = genPlanIndependentReview(context("codex"));

        for (const output of [claude, codex]) {
            expect(output).toContain("Keep at most one usable review result");
            expect(output).toContain("set `independentReviewEvidence` to `null`");
            expect(output).toContain("never treat the reviewer's opinion as the user's decision");
        }
        expect(claude).toContain("prefer one fresh Codex review");
        expect(claude).toContain("use one fresh Claude subagent");
        expect(codex).toContain("use one fresh Codex reviewer");
        expect(codex).toMatch(/use one\s+connected Claude reviewer/);
        expect(codex).not.toContain("use one fresh Claude subagent");
    });

    test("renders the current common mechanisms into Claude and Codex Plan products", () => {
        const claude = readFileSync(join(ROOT, "skills", "plan", "SKILL.md"), "utf8");
        const codex = buildExternalSkill(
            getHostConfig("codex"),
            "plan",
            join(ROOT, "skills", "plan", "SKILL.md.tmpl"),
            ROOT,
        ).files.find((file) => file.rel.endsWith("/SKILL.md"))?.content ?? "";

        for (const [host, output] of [["claude", claude], ["codex", codex]] as const) {
            expect(output, `${host} Plan still contains an unresolved template token`)
                .not.toMatch(/\{\{(?:PRIOR_LEARNINGS|TODOS_POLICY|PLAN_INDEPENDENT_REVIEW|CAPTURE_LEARNINGS)/);
            expect(output).toContain("parax-learning.ts search --limit 10");
            expect(output).toContain("parax-todos.ts check");
            expect(output).toContain("parax-learning.ts log");
            expect(output).toContain("Keep at most one usable review result");
        }
        expect(claude).toContain("prefer one fresh Codex review");
        expect(codex).toContain("use one fresh Codex reviewer");
    });
});

describe("Plan common mechanism CLI outcomes", () => {
    test("returns the fixed missing TODO state and a canonical non-empty snapshot", () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-plan-common-todos-",
        });
        mkdirSync(join(fx.root, "tmp"), {recursive: true});
        try {
            const missing = runCli(fx.root, "parax-todos.ts", ["check"]);
            expect(missing.status, missing.stderr).toBe(3);
            expect(JSON.parse(missing.stdout)).toMatchObject({status: "missing"});

            addTodo(join(fx.root, "TODOS.md"), {
                component: "Planning",
                title: "Preserve cache invalidation",
                what: "Keep explicit cache invalidation in the accepted Plan.",
                why: "A stale cache can return obsolete responses.",
                context: "Current Plan requirement.",
                effort: "S",
                priority: "P1",
                sourceKey: "plan:cache-invalidation",
            });
            const canonical = runCli(fx.root, "parax-todos.ts", ["check"]);
            expect(canonical.status, canonical.stderr).toBe(0);
            expect(JSON.parse(canonical.stdout)).toMatchObject({
                status: "canonical",
                open: [expect.objectContaining({title: "Preserve cache invalidation"})],
                completed: [],
            });
        } finally {
            fx.cleanup();
        }
    });

    test("writes one valid Plan learning and rejects an invalid capture without partial data", () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-plan-common-learning-",
        });
        mkdirSync(join(fx.root, "tmp"), {recursive: true});
        try {
            const valid = JSON.stringify({
                type: "pitfall",
                key: "cache-rejection-retry",
                insight: "evict a rejected cached fetch before retry",
                confidence: 9,
                source: "observed",
                skill: "plan",
                files: ["src/cache.ts"],
            });
            const logged = runCli(fx.root, "parax-learning.ts", ["log"], valid);
            expect(logged.status, logged.stderr).toBe(0);

            const invalid = JSON.stringify({
                type: "pitfall",
                key: "invalid-confidence",
                insight: "this record must not survive validation",
                confidence: 7.5,
                source: "observed",
                skill: "plan",
            });
            const rejected = runCli(fx.root, "parax-learning.ts", ["log"], invalid);
            expect(rejected.status).not.toBe(0);
            expect(rejected.stderr).toContain("confidence must be int 1-10");

            const searched = runCli(fx.root, "parax-learning.ts", ["search", "--limit", "10"]);
            expect(searched.status, searched.stderr).toBe(0);
            const rows = JSON.parse(searched.stdout) as Array<Record<string, unknown>>;
            expect(rows.map((row) => row["key"])).toEqual(["cache-rejection-retry"]);
        } finally {
            fx.cleanup();
        }
    });
});
