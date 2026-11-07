/**
 * @fileoverview 验证设计系统模式、严格读取和最终发布确认，并真跑生成的发布命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genDesignSystemPolicy} from "../scripts/resolvers/gen-design-system-policy.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
const BASE = "# Plan\n\n## Problem Statement\nImprove the sample queue.\n\n## Constraints\nKeep keyboard navigation.\n";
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
 * 创建带一次提交的仓库、隔离状态目录、选中的 Plan 和一份本轮图片批准
 */
function fixture() {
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
    const project = join(state, "projects", env.SLUG);
    const design = join(project, "designs", "sample-queue-20260910");
    mkdirSync(design, {recursive: true});
    writeFileSync(join(design, "variant-A.png"), PNG);
    const plan = join(project, `${env.SLUG}-main-plan-20260910-000000.md`);
    writeFileSync(plan, BASE);
    const approval = join(state, "tmp", "approval.json");
    writeFileSync(approval, JSON.stringify({approved_variant: "A", feedback: "Keep the compact recovery action", screen: "Sample queue"}));
    const approved = spawnSync("bun", [join(ROOT, "bin/parax-design.ts"), "approval", "write", design, approval], {cwd: repo, env, encoding: "utf8"});
    expect(approved.status, approved.stderr).toBe(0);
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
        expect(output.replace(/\s+/g, " ")).toContain("Any nonzero result means an existing candidate is malformed or unreadable: stop instead of treating it as absent.");
        expect(output).toContain("Do not read root `DESIGN.md` directly");
        expect(output).toContain("PLAN_SNAPSHOT.proposedDesign");
    });
    test("consumer never offers a writer", () => {
        const output = genDesignSystemPolicy("consumer");
        expect(output).toContain("Do not create or overwrite");
        expect(output).not.toContain("system write");
    });
    test("HTML only offers to create a missing root system", () => {
        expect(genDesignSystemPolicy("html")).toContain("only when root DESIGN.md is absent");
        expect(genDesignSystemPolicy("review")).toContain("complete diff");
    });
    test("consultation confirms the entire document before preparing a Plan revision", () => {
        const output = genDesignSystemPolicy("consultation");
        expect(output).toContain("Obtain one final document confirmation before creating a Plan revision");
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

    test.each(["consultation", "html", "review"])("%s states the one-line, date and separator rules for the decision input", (mode) => {
        expect(genDesignSystemPolicy(mode).replace(/\s+/g, " ")).toContain(
            "Keep `project` and the three `decision` values on one line each, use a real `YYYY-MM-DD` date, and keep `|` out of the decision and rationale; they become the title line and a Decisions Log table row.",
        );
    });

    test("Plan output updates the approved direction only with an image approval from this round", () => {
        const output = genDesignSystemPolicy("consultation").replace(/\s+/g, " ");
        expect(output).toContain("Only when this round obtained a valid image approval, stage nonempty semantic text at the managed `DESIGN_DIRECTION_INPUT`");
        expect(output).toContain("The text-only path preserves the existing image-direction node and creates no new visual approval.");
    });

    test.each(["consultation", "html", "review"])("%s finishes only the readback after a confirmed write and checks an unconfirmed one first", (mode) => {
        const output = genDesignSystemPolicy(mode).replace(/\s+/g, " ");
        expect(output).toMatch(/When only a reader is unfinished, finish it instead of replaying the writer|When the write succeeded and only the readback is unfinished, run only `system check`/);
        expect(output).toMatch(/check it with (the existing reader|`system check`) first and do not repeat (publication|the write) automatically/);
    });
});

describe("generated design system commands", () => {
    test.each(["text", "image"])("consultation root output previews, writes with %s approval and reads back the same content", (approval) => {
        const fx = fixture();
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

    test.each(["text", "image"])("consultation Plan output with %s approval stages, reads back, then publishes only the selected Plan", (approval) => {
        const fx = fixture();
        const output = genDesignSystemPolicy("consultation");
        const env: Record<string, string> = {PLAN_FILE: fx.plan};
        const prepared = ok(fx, block(output, 'parax-plan.ts" prepare-revision'), env);
        env.PLAN_TEMP = prepared.split("\n").find((line) => line.startsWith("PLAN_TEMP="))!.slice("PLAN_TEMP=".length);
        env.DESIGN_PROPOSAL_INPUT = join(fx.state, "tmp", "proposal.json");
        writeFileSync(env.DESIGN_PROPOSAL_INPUT, JSON.stringify(SYSTEM));
        const staged = last(ok(fx, block(output, 'parax-plan.ts" replace-design-proposal'), env));
        expect(staged.proposedDesign).toContain(DECISION_ROW);
        expect(staged.approvedDesignDirection).toBeNull();
        let direction: string | null = null;
        if (approval === "image") {
            direction = `${fx.design}\n${join(fx.design, "variant-A.png")}\nKeep the compact recovery action.\n`;
            env.DESIGN_DIRECTION_INPUT = join(fx.state, "tmp", "direction.txt");
            writeFileSync(env.DESIGN_DIRECTION_INPUT, direction);
            expect(last(ok(fx, block(output, 'parax-plan.ts" replace-design-direction'), env)).approvedDesignDirection).toBe(direction);
        }
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE);
        const published = last(ok(fx, block(output, 'parax-plan.ts" publish-revision'), env));
        expect(published).toMatchObject({planPath: fx.plan, proposedDesign: staged.proposedDesign, approvedDesignDirection: direction});
        expect(existsSync(join(fx.repo, "DESIGN.md"))).toBe(false);
    });

    test.each(["html", "review"])("%s publish block exits nonzero when the writer fails while the reader would succeed", (mode) => {
        const fx = fixture();
        const publish = block(genDesignSystemPolicy(mode), 'parax-design.ts" system write')
            .replace("<same-managed-system-input.json>", join(fx.state, "tmp", "missing-system.json"));
        expect(JSON.parse(ok(fx, publish.trim().split("\n").at(-1)!))).toMatchObject({status: "missing"});
        const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", publish], {cwd: fx.repo, env: fx.env, encoding: "utf8", timeout: 30_000});
        expect(result.status).not.toBe(0);
        expect(result.stdout).not.toContain('"status":"missing"');
        expect(existsSync(join(fx.repo, "DESIGN.md"))).toBe(false);
    });
});
