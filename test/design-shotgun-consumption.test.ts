/**
 * @fileoverview 验证 Shotgun 的输入顺序、历史候选、批准交接与写回选择
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {writeDesignApproval} from "../lib/design/design-records.ts";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";

const DIR = join(import.meta.dir, "../skills/design-shotgun");

/**
 * 展开指定宿主的入口或分段
 * @param file 模板路径
 * @param host 宿主名称
 */
function render(file: string, host: string): string {
    return renderTemplate(readFileSync(join(DIR, file), "utf8"), "design-shotgun", getHostConfig(host), 2);
}

/**
 * 核对实际生成的正文顺序
 * @param text 生成后的正文
 * @param steps 依次出现的步骤
 */
function ordered(text: string, ...steps: string[]): void {
    let previous = -1;
    for (const step of steps) {
        const index = text.indexOf(step, previous + 1);
        expect(index, step).toBeGreaterThan(previous);
        previous = index;
    }
}

test.each(["claude", "codex"])("reads optional Plan references, direction IDs and mapped mockups on %s", (host) => {
    const intake = renderTemplate(readFileSync(join(DIR, "../design-consultation/sections/intake-and-system.md.tmpl"), "utf8"),
        "design-consultation", getHostConfig(host), 2);
    const boundary = intake.indexOf("**Plan output requested");
    expect(boundary).toBeGreaterThan(0);
    const background = intake.slice(0, boundary);
    ordered(background, "skip Plan discovery", 'parax-plan.ts" list', "PLAN_CANDIDATE", 'parax-plan.ts" read-published', "relevance");
    expect(background).not.toContain("{user}--{branch}-plan-");
    const html = renderTemplate(readFileSync(join(DIR, "../design-html/sections/source-and-generation.md.tmpl"), "utf8"),
        "design-html", getHostConfig(host), 2);
    ordered(html, 'parax-plan-direction.ts" read "<id>"', 'parax-plan-direction.ts" latest', "PLAN_DIRECTION=<id>", 'read "<id>"', "PLAN_DIRECTION=none");
    for (const text of [html, render("sections/exploration.md.tmpl", host)]) {
        ordered(text, "`approvedMockups`", "mockupPaths(", "[row.path]", "PNG");
    }
});

describe("Design Shotgun entry consumption", () => {
    test.each(["claude", "codex"])("wires entry, source confirmation, Revisit and the two handoffs on %s", (host) => {
        const main = render("SKILL.md.tmpl", host);
        const inputs = render("sections/exploration.md.tmpl", host);
        const finish = render("sections/feedback-and-approval.md.tmpl", host);
        ordered(main, "## Step 0", "only the image capability check", host === "codex" ? "built-in `$imagegen`" : "command -v codex", 'parax-browser.ts" status',
            "parax-decision.ts", "## Capture Decisions", "### User Behavior Rules", "## Step 1");
        expect(finish).not.toContain("PARAX_PLAN_DEFAULT_SELECTION_BEGIN");
        expect((main.slice(main.indexOf("## Step 0"), main.indexOf("## Step 1")))).not.toContain("### Generate and Inspect");
        expect(main.match(/### User Behavior Rules/g)).toHaveLength(1);
        ordered(inputs, "first five applicable rows", "approval list", "## Revisit", "even without an approval", "nonempty comparison list",
            "## Exact Input and Context", "Skip collection", 'parax-plan.ts" list', "PLAN_CANDIDATE", 'parax-plan.ts" read-published', "`direction` and `notes`",
            "same question", "taste show", "at most ten prior approvals", "Reuse this run's approval list", "two concept revision rounds",
            "## Source-image Improvement", 'parax-browser.ts" goto', 'parax-browser.ts" snapshot', 'parax-browser.ts" screenshot',
            'cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png"', "Read `$_DESIGN_DIR/current.png`",
            "every confirmed brief", "Reconfirm changed", "switch to new exploration", "generate images from the confirmed text briefs", "skip image generation", "skips the Board");
        ordered(finish, "switched to new exploration", "generate from the confirmed text briefs without source analysis",
            "A text-only choice skips this section", "show each actual retained image", "### Generate and Inspect", "### Comparison Board",
            "### Confirm and Save Approval", "## Approved Result", "skip the standalone question", "- A:", "- B:", "- C:", "- D:",
            "Only for C", "candidate-listing branch", "PARAX_PLAN_CANDIDATE_LIST_BEGIN", "prepare-revision", 'parax-plan.ts" read-revision',
            'parax-plan.ts" replace-mockups', 'parax-plan.ts" read-revision', 'parax-plan.ts" publish-revision', 'parax-plan.ts" read-published',
            "full list matches", "CASE", "Learning and handoff");
        ordered(main, "## Step 3", "For a text-only result, return the confirmed briefs and constraints",
            "finish without an image or approval", "For an approved image, return the strict approval");
        expect(main).toContain("first unfinished step");
        expect(main).toMatch(/as\s+unsaved/);
    });

    test("a blocked Plan input directory reports failure without emitting an empty reservation", () => {
        const state = mkdtempSync(join(tmpdir(), "shotgun-writeback-"));
        try {
            writeFileSync(join(state, "tmp"), "occupied");
            const text = render("sections/feedback-and-approval.md.tmpl", "claude");
            const block = [...text.matchAll(/```bash\n([\s\S]*?)\n```/g)].find(match => match[1]!.includes("APPROVED_MOCKUPS_INPUT=$("))![1]!;
            const result = Bun.spawnSync(["bash", "-c", block], {env: {...process.env, PARAX_STATE_ROOT: state}, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr.toString()).toContain("mkdir");
            expect(result.stdout.toString()).toBe("");
        } finally {
            rmSync(state, {recursive: true, force: true});
        }
    });

    test("lists approvals once for entry and Taste and ignores unapproved PNGs", () => {
        const root = mkdtempSync(join(tmpdir(), "shotgun-candidates-"));
        try {
            const designRoot = join(root, ".parax/projects/sample/designs");
            const inputs = render("sections/exploration.md.tmpl", "claude");
            const commands = [...inputs.matchAll(/```bash\n([\s\S]*?)\n```/g)]
                .flatMap(([, code]) => [...code!.matchAll(/parax-design\.ts"\s+approval\s+list\b/g)]);
            expect(commands).toHaveLength(1);
            const block = commands[0]!.input!;
            /**
             * 执行入口的批准记录查询
             */
            const discover = () => Bun.spawnSync(["bash", "-c", block], {
                env: {...process.env, HOME: root, PARAX_ROOT: join(DIR, "../.."), PARAX_STATE_ROOT: undefined,
                    SLUG: "sample", PARAX_PROJECT_SLUG: "sample"},
                stdout: "pipe", stderr: "pipe",
            });
            const dir = join(designRoot, "queue-20260901");
            mkdirSync(dir, {recursive: true});
            writeFileSync(join(dir, "variant-A.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64"));
            const empty = discover();
            expect(empty.exitCode, empty.stderr.toString()).toBe(0);
            expect(JSON.parse(empty.stdout.toString())).toEqual({approvals: []});
            const approval = writeDesignApproval(dir, {approved_variant: "A", feedback: "Use A", screen: "Queue"}, "main");
            const found = discover();
            expect(found.exitCode, found.stderr.toString()).toBe(0);
            expect(JSON.parse(found.stdout.toString())).toEqual({approvals: [{designDir: dir, approval, mtimeMs: expect.any(Number)}]});
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
