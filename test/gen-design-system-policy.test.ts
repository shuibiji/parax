/**
 * @fileoverview 验证设计系统模式、严格读取和最终发布确认，并真跑生成的发布命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {renderDesignSystemInput} from "../lib/design/design-system-artifact.ts";
import {genDesignSystemPolicy} from "../scripts/resolvers/gen-design-system-policy.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
const SYSTEM = {
    project: "Sample Queue", product_context: "Lab operators recover blocked samples.",
    aesthetic_direction: "Compact workbench with visible recovery.", typography: "Display and body: IBM Plex Sans.",
    color: "Primary #006D77; text #163044.", spacing: "4px base unit.", layout: "Sidebar and table.",
    motion: "120ms focus transitions.",
    decision: {date: "2026-09-10", decision: "Keep the compact workbench", rationale: "Make blocked work easy to recover"},
};
const DECISION_ROW = "| 2026-09-10 | Keep the compact workbench | Make blocked work easy to recover |";
const roots: string[] = [];

/**
 * 提取唯一命中的生成命令块
 * @param text 生成正文
 * @param marker 命令标记
 */
function block(text: string, marker: string): string {
    const matches = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!).filter((value) => value.includes(marker));
    expect(matches, marker).toHaveLength(1);
    return matches[0]!;
}

/**
 * 准备隔离仓库、状态目录和选定的 Plan
 * @param withImageApproval 是否准备本轮获批图片及其批准记录
 */
function fixture(withImageApproval = false) {
    const root = mkdtempSync(join(tmpdir(), "gen-design-system-"));
    roots.push(root);
    const repo = join(root, "repo");
    const state = join(root, "state");
    symlinkSync(ROOT, join(root, "runtime with spaces"), "dir");
    const env: Record<string, string> = {...process.env as Record<string, string>, HOME: join(root, "home"), PARAX_STATE_ROOT: state,
        TMPDIR: join(root, "tmp"), PARAX_ROOT: join(root, "runtime with spaces"),
        GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
        GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"};
    for (const path of [repo, env.HOME!, env.TMPDIR!, join(state, "tmp")]) {
        mkdirSync(path, {recursive: true});
    }
    writeFileSync(join(repo, "README.md"), "Sample queue fixture\n");
    const git = spawnSync("bash", ["-c", "git init -q -b main && git add README.md && git commit -qm seed"], {cwd: repo, env, encoding: "utf8"});
    expect(git.status, git.stderr).toBe(0);
    env.SLUG = spawnSync("bun", [join(ROOT, "bin/parax-slug.ts")], {cwd: repo, env, encoding: "utf8"}).stdout.trim();
    env.PARAX_PROJECT_SLUG = env.SLUG;
    const project = join(state, "projects", env.SLUG);
    const design = join(project, "designs", "sample-queue-20260910");
    mkdirSync(withImageApproval ? design : project, {recursive: true});
    const plan = publishCasePlan(ROOT, repo, env, "Improve the sample queue.", "Keep keyboard navigation.");
    if (withImageApproval) {
        writeFileSync(join(design, "variant-A.png"), PNG);
        const approval = join(state, "tmp", "approval.json");
        writeFileSync(approval, JSON.stringify({approved_variant: "A", feedback: "Keep the compact recovery action", screen: "Sample queue"}));
        const approved = spawnSync("bun", [join(ROOT, "bin/parax-design.ts"), "approval", "write", design, approval], {cwd: repo, env, encoding: "utf8"});
        expect(approved.status, approved.stderr).toBe(0);
    }
    return {repo, state, design, plan, env};
}

/**
 * 在隔离仓库执行命令并要求成功退出
 * @param fx 隔离的测试环境
 * @param command 已提取的命令
 * @param env 本步骤的输入变量
 */
function ok(fx: ReturnType<typeof fixture>, command: string, env: Record<string, string> = {}): string {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", command], {
        cwd: fx.repo, env: {...fx.env, ...env}, encoding: "utf8", timeout: 30_000,
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return result.stdout;
}

/**
 * 取连续 JSON 输出的最后一行
 * @param output 实际输出
 */
function last(output: string) {
    return JSON.parse(output.trim().split("\n").at(-1)!);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("gen-design-system-policy", () => {

    test.each([undefined, "", "unknown", "constructor", "__proto__"])("rejects mode %s", (mode) => {
        expect(() => genDesignSystemPolicy(mode)).toThrow("DESIGN_SYSTEM_POLICY requires");
    });
    test.each(["consultation", "consumer", "review", "html"])("%s uses strict readers", (mode) => {
        const output = genDesignSystemPolicy(mode);
        expect(output).toContain('Exit zero with `status:"missing"` is the optional no-data state.');
        expect(output).toContain('status:"canonical"');
        expect(output.replace(/\s+/g, " ")).toContain("Report the actual error, leave the root file untouched, and continue work that does not need it.");
        expect(output).toContain("Do not read root `DESIGN.md` directly");
        expect(output).toContain("PLAN_SNAPSHOT.proposedDesign");
    });
    test("the consumer follows the current step and never writes", () => {
        const output = genDesignSystemPolicy("consumer");
        expect(output).toContain("Read the root design system when the current step calls for it");
        expect(output).toContain("visual briefs, UI planning or implementation, visual QA, and frontend design checks");
        expect(output).toContain("Skip this read in code review for changes with no visual impact unless the step explicitly requires it.");
        expect(output).toContain("Do not create or overwrite");
        expect(output).not.toContain("system write");
    });
    test("HTML only offers to create a missing root system", () => {
        expect(genDesignSystemPolicy("html")).toContain("only when root DESIGN.md is absent");
        const review = genDesignSystemPolicy("review");
        expect(review.indexOf("complete diff")).toBeGreaterThan(review.indexOf('parax-design.ts" system render'));
    });
    test("review skips the export offer after a failed setup read and continues the page audit", () => {
        const policy = genDesignSystemPolicy("review");
        expect(policy).toContain("If the initial system check failed, skip the export offer and continue the page audit and report.");
        expect(policy).toContain("With `missing` or `canonical`, offer to export the inferred system.");
    });
    test.each(["html", "review"])("%s compares the canonical target and content and keeps the delivery on export failure", (mode) => {
        const output = genDesignSystemPolicy(mode).replace(/\s+/g, " ");
        expect(output).toContain("compare its `target` and complete `content` with the approved preview");
        expect(output).toContain("keep the page or report and continue its independent delivery");
    });
    test("consultation confirms the entire document before preparing a Plan revision", () => {
        const output = genDesignSystemPolicy("consultation");
        const confirmation = output.indexOf("Obtain one final document confirmation before creating a Plan revision");
        expect(confirmation).toBeGreaterThan(0);
        const preview = output.slice(0, confirmation).replace(/\s+/g, " ");
        expect(preview).toContain("start from the validated `system check` result");
        expect(preview).toContain("show the exact `PLAN_FILE`");
        expect(preview).toContain("Decisions Log from that Plan's `proposedDesign`");
        expect(preview).toContain("the existing `approvedDesignDirection` stays unchanged");
        expect(output).toContain("DESIGN_APPROVAL_RUN_DIR");
        expect(output).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
        expect(output).toContain("Plan output leaves root DESIGN.md unchanged");
    });

    test("the writer renders the eight fixed sections from body-only input and keeps the Decisions Log", () => {
        const output = genDesignSystemPolicy("consultation").replace(/\s+/g, " ");
        expect(output).toContain("`Product Context`, `Aesthetic Direction`, `Typography`, `Color`, `Spacing`, `Layout`, `Motion`, and `Decisions Log` in that order");
        expect(output).toContain("Section values are semantic bodies, without formal headings.");
        expect(output).toContain("preserves every existing Decisions Log row in order, and appends the approved decision");
    });

    test.each(["consultation", "html", "review"])("%s lists the fields required by the renderer", (mode) => {
        const output = genDesignSystemPolicy(mode).replace(/\s+/g, " ");
        expect(output).toContain("these fields: `project`, `product_context`, `aesthetic_direction`, `typography`, `color`, `spacing`, `layout`, `motion`, and `decision`");
        expect(output).toContain("The nested `decision` object requires exactly `date`, `decision`, and `rationale`.");
        expect(output).toContain("Keep `project` and the three `decision` values on one line each, use a real `YYYY-MM-DD` date, and keep `|` out of the decision and rationale");
    });

    test("Plan output updates the approved direction only with an image approval from this round", () => {
        const output = genDesignSystemPolicy("consultation").replace(/\s+/g, " ");
        expect(output).toContain("Only when the final proposal adopts a valid image approval, stage nonempty semantic text at the managed `DESIGN_DIRECTION_INPUT`");
        expect(output).toContain("The text-only and HTML fallback paths preserve the existing image-direction node and create no new visual approval.");
    });

    test.each(["consultation", "html", "review"])("%s finishes only the readback after a confirmed write and checks an unconfirmed one first", (mode) => {
        const output = genDesignSystemPolicy(mode).replace(/\s+/g, " ");
        if (mode === "consultation") {
            expect(output).toContain("If a node write is unconfirmed, read the draft; if publication is unconfirmed, read the selected published Plan.");
            expect(output).toContain("If the proposal succeeded and the image direction is unfinished, finish only the direction.");
        }
        expect(output).toContain("If only readback is unfinished or the root write is unconfirmed, use `system check` without replaying the write.");
    });
});

describe("generated design system commands", () => {
    test("a failed optional root read leaves the selected Plan and approved image available", () => {
        const fx = fixture(true);
        const target = join(fx.repo, "DESIGN.md");
        writeFileSync(target, "# Team notes\n");
        const check = block(genDesignSystemPolicy("consumer"), 'parax-design.ts" system check');
        const result = spawnSync("bash", ["-c", check], {cwd: fx.repo, env: fx.env, encoding: "utf8"});
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("invalid DESIGN.md");
        expect(readFileSync(target, "utf8")).toBe("# Team notes\n");
        const plan = JSON.parse(ok(fx, 'bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE"', {PLAN_FILE: fx.plan}));
        expect(plan.planPath).toBe(fx.plan);
        const approved = JSON.parse(ok(fx, 'bun "${PARAX_ROOT}/bin/parax-design.ts" approval read "$DESIGN_DIR"', {DESIGN_DIR: fx.design}));
        expect(approved.approved_variant).toBe("A");
        expect(readFileSync(join(fx.design, "variant-A.png"))).toEqual(PNG);
    });
    test.each(["text", "image"])("consultation root output previews, writes with %s approval and reads back the same content", (approval) => {
        const fx = fixture(approval === "image");
        const output = genDesignSystemPolicy("consultation");
        const input = join(fx.state, "tmp", "system.json");
        writeFileSync(input, JSON.stringify(SYSTEM));
        const target = join(fx.repo, "DESIGN.md");
        const preview = JSON.parse(ok(fx, block(output, 'parax-design.ts" system render').replace("<managed-design-system-input.json>", input)));
        expect(preview).toMatchObject({status: "preview", target});
        expect(preview.content).toContain(DECISION_ROW);
        expect(existsSync(target)).toBe(false);
        const write = block(output, 'parax-design.ts" system write')
            .replace("<same-managed-design-system-input.json>", input)
            .replace('DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>"', approval === "image" ? `DESIGN_APPROVAL_RUN_DIR="${fx.design}"` : "DESIGN_SYSTEM_TEXT_APPROVED=true");
        expect(JSON.parse(ok(fx, write))).toEqual({changed: true, approvalMode: approval === "image" ? "run" : "text"});
        expect(JSON.parse(ok(fx, block(output, 'parax-design.ts" system check')))).toMatchObject({status: "canonical", target, content: preview.content});
    });

    test.each(["text", "text with history", "image"])("consultation Plan output with %s approval stages, reads back, then publishes only the selected Plan", (approval) => {
        const fx = fixture(approval === "image");
        const output = genDesignSystemPolicy("consultation");
        const history = {...SYSTEM, decision: {...SYSTEM.decision, decision: "Keep Plan history"}};
        const prior = approval === "text with history" ? renderDesignSystemInput(history) : null;
        const rootSystem = renderDesignSystemInput({...SYSTEM, decision: {...SYSTEM.decision, decision: "Keep root history"}});
        const rootFile = join(fx.repo, "DESIGN.md");
        const originalDirection = prior ? "Keep the earlier approved direction.\n" : null;
        const env: Record<string, string> = {PLAN_FILE: fx.plan,
            DESIGN_PROPOSAL_INPUT: join(fx.state, "tmp", "proposal.json"),
            DESIGN_DIRECTION_INPUT: join(fx.state, "tmp", "direction.txt")};
        const read = 'bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE"';
        /**
         * 从当前正式方案准备独立工作稿
         */
        function prepare() {
            const prepared = ok(fx, block(output, 'parax-plan.ts" prepare-revision'), env);
            env.PLAN_TEMP = prepared.match(/^PLAN_TEMP=(.+)$/m)![1]!;
        }
        if (prior && originalDirection) {
            writeFileSync(rootFile, rootSystem.content);
            prepare();
            writeFileSync(env.DESIGN_PROPOSAL_INPUT!, JSON.stringify(history));
            writeFileSync(env.DESIGN_DIRECTION_INPUT!, originalDirection);
            ok(fx, block(output, 'parax-plan.ts" replace-design-proposal'), env);
            ok(fx, block(output, 'parax-plan.ts" replace-design-direction'), env);
            expect(last(ok(fx, block(output, 'parax-plan.ts" publish-revision'), env)))
                .toMatchObject({planPath: fx.plan, proposedDesign: prior.content, approvedDesignDirection: originalDirection});
        }
        const originalPlan = ok(fx, read, env);
        prepare();
        writeFileSync(env.DESIGN_PROPOSAL_INPUT!, JSON.stringify(SYSTEM));
        expect(ok(fx, block(output, 'parax-plan.ts" replace-design-proposal'), env)).toBe("DESIGN_PROPOSAL_REPLACED\n");
        let direction = originalDirection;
        if (approval === "image") {
            direction = [fx.design, join(fx.design, "variant-A.png"), "Keep the compact recovery action.",
                SYSTEM.typography, SYSTEM.color, SYSTEM.spacing, "Keep keyboard navigation."].join("\n") + "\n";
            writeFileSync(env.DESIGN_DIRECTION_INPUT!, direction);
            expect(ok(fx, block(output, 'parax-plan.ts" replace-design-direction'), env)).toBe("DESIGN_DIRECTION_REPLACED\n");
        }
        const expected = {proposedDesign: renderDesignSystemInput(SYSTEM, prior).content, approvedDesignDirection: direction};
        expect(JSON.parse(ok(fx, block(output, 'parax-plan.ts" read-revision'), env))).toMatchObject(expected);
        expect(ok(fx, read, env)).toBe(originalPlan);
        const published = last(ok(fx, block(output, 'parax-plan.ts" publish-revision'), env));
        expect(published).toMatchObject({planPath: fx.plan, ...expected});
        if (prior) {
            expect(readFileSync(rootFile, "utf8")).toBe(rootSystem.content);
        } else {
            expect(existsSync(rootFile)).toBe(false);
        }
    });

    test.each(["html", "review"])("%s reads back the same root target and complete preview", (mode) => {
        const fx = fixture();
        const output = genDesignSystemPolicy(mode);
        const target = join(fx.repo, "DESIGN.md");
        if (mode === "review") {
            writeFileSync(target, renderDesignSystemInput({...SYSTEM, decision: {...SYSTEM.decision, decision: "Earlier decision"}}).content);
        }
        const input = join(fx.state, "tmp", "system.json");
        writeFileSync(input, JSON.stringify(SYSTEM));
        const preview = JSON.parse(ok(fx, block(output, 'parax-design.ts" system render').replace("<managed-system-input.json>", input)));
        expect(preview).toMatchObject({status: "preview", target});
        const published = last(ok(fx, block(output, 'parax-design.ts" system write').replace("<same-managed-system-input.json>", input)));
        expect(published).toMatchObject({status: "canonical", target, content: preview.content});
        expect(readFileSync(target, "utf8")).toBe(preview.content);
        if (mode === "review") {
            expect(published.content).toContain(`| 2026-09-10 | Earlier decision | Make blocked work easy to recover |\n${DECISION_ROW}`);
        }
    });

    test.each(["html", "review"])("%s publish block exits nonzero when the writer fails while the reader would succeed", (mode) => {
        const fx = fixture();
        const publish = block(genDesignSystemPolicy(mode), 'parax-design.ts" system write')
            .replace("<same-managed-system-input.json>", join(fx.state, "tmp", "missing-system.json"));
        expect(JSON.parse(ok(fx, publish.trim().split("\n").at(-1)!))).toMatchObject({status: "missing"});
        const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", publish], {cwd: fx.repo, env: fx.env, encoding: "utf8", timeout: 30_000});
        expect(result.status).toBeGreaterThan(0);
        expect(result.stdout).not.toContain('"status":"missing"');
        expect(existsSync(join(fx.repo, "DESIGN.md"))).toBe(false);
    });
});
