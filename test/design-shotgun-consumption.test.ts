/**
 * @fileoverview 验证 Shotgun 的输入顺序、历史候选、批准交接与写回选择
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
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

describe("Design Shotgun entry consumption", () => {
    test.each(["claude", "codex"])("wires entry, source confirmation, Revisit and the two handoffs on %s", (host) => {
        const main = render("SKILL.md.tmpl", host);
        const inputs = render("sections/exploration.md.tmpl", host);
        const finish = render("sections/feedback-and-approval.md.tmpl", host);
        ordered(main, "## Step 0", "only the image capability check", "### Design Setup", 'parax-browser.ts" status',
            "parax-decision.ts", "## Capture Decisions", "### User Behavior Rules", "## Step 1");
        expect(main.match(/### User Behavior Rules/g)).toHaveLength(1);
        ordered(inputs, "approval read", "## Revisit", "even without `approved.json`", "nonempty comparison list",
            "## Exact Input and Context", "Skip collection", "read-published", "`direction` and `notes`",
            "same question", "taste show", "at most ten prior approvals", "two concept revision rounds",
            "## Source-image Improvement", 'parax-browser.ts" goto', 'parax-browser.ts" snapshot', 'parax-browser.ts" screenshot',
            'cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png"', "Read `$_DESIGN_DIR/current.png`",
            "every confirmed brief", "Reconfirm changed", "explicitly switch to text exploration");
        ordered(finish, "show each actual retained image", "### Generate and Inspect", "### Comparison Board",
            "### Confirm and Save Approval", "## Approved Result", "skip the standalone question", "- A:", "- B:", "- C:", "- D:",
            "Only for C", "candidate-listing branch", "PARAX_PLAN_CANDIDATE_LIST_BEGIN", "prepare-revision", 'parax-plan.ts" read-revision',
            'parax-plan.ts" replace-mockups', 'parax-plan.ts" read-revision', 'parax-plan.ts" publish-revision', 'parax-plan.ts" read-published',
            "full list matches", "CASE", "Learning and handoff");
        expect(main).toContain("first unfinished step");
        expect(main).toContain("as\nunsaved");
    });

    test("a blocked Plan input directory reports failure without emitting an empty reservation", () => {
        const state = mkdtempSync(join(tmpdir(), "shotgun-writeback-"));
        try {
            writeFileSync(join(state, "tmp"), "occupied");
            const text = render("sections/feedback-and-approval.md.tmpl", "claude");
            const block = [...text.matchAll(/```bash\n([\s\S]*?)\n```/g)].find(match => match[1]!.includes("approved-mockups.XXXXXXXX.json"))![1]!;
            const result = Bun.spawnSync(["bash", "-c", block], {env: {...process.env, PARAX_STATE_ROOT: state}, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr.toString()).toContain("mkdir");
            expect(result.stdout.toString()).toBe("");
        } finally {
            rmSync(state, {recursive: true, force: true});
        }
    });

    test("discovers five entry candidates and ten preference candidates in reverse path order", () => {
        const root = mkdtempSync(join(tmpdir(), "shotgun-candidates-"));
        try {
            const designRoot = join(root, ".parax/projects/sample/designs");
            const block = render("sections/exploration.md.tmpl", "claude").match(/```bash\n(DESIGNS=[\s\S]*?)\n```/)![1]!;
            /**
             * 执行生成文档里的历史发现命令
             * @param limit 本步骤需要的候选上限
             */
            const discover = (limit: number) => Bun.spawnSync(["bash", "-c", block], {
                env: {...process.env, HOME: root, PARAX_STATE_ROOT: undefined, SLUG: "sample", LIMIT: String(limit)},
                stdout: "pipe", stderr: "pipe",
            });
            const empty = discover(5);
            expect(empty.exitCode, empty.stderr.toString()).toBe(0);
            expect(empty.stdout.toString()).toBe("");
            const paths = Array.from({length: 12}, (_, n) => join(designRoot, `queue-202609${String(n + 1).padStart(2, "0")}`));
            for (const dir of [...paths, join(designRoot, "unrelated")]) {
                mkdirSync(dir, {recursive: true});
                writeFileSync(join(dir, "approved.json"), "{}");
            }
            for (const limit of [5, 10]) {
                const result = discover(limit);
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                expect(result.stdout.toString().trim().split("\n")).toEqual(paths.slice(-limit).reverse().map(dir => join(dir, "approved.json")));
            }
            rmSync(designRoot, {recursive: true});
            writeFileSync(designRoot, "not a directory");
            const failed = discover(5);
            expect(failed.exitCode).not.toBe(0);
            expect(failed.stderr.toString()).toContain("ENOTDIR");
            expect(failed.stdout.toString()).toBe("");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
