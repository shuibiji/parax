/**
 * @fileoverview 验证设计系统产物的解析、冲突和批准写入规则
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {createDesignRun, importGeneratedImage, writeDesignApproval} from "../lib/design-artifact.ts";
import {
    designSystemDigest,
    inspectDesignSystem,
    parseDesignSystem,
    resolveDesignSystemSources,
    writeDesignSystem,
} from "../lib/design-system-artifact.ts";
import {
    checkPlanArtifactShape,
    extractApprovedDesignDirection,
    extractProposedDesign,
    replaceApprovedDesignDirection,
    replaceProposedDesign,
} from "../lib/plan-artifact.ts";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];
/**
 * 创建设计系统测试目录
 * @returns 测试路径
 */
function fixture(): {root: string; stateRoot: string; target: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-system-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state"), target: join(root, "DESIGN.md")};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 构建设计系统正文
 * @param project 项目名称
 * @param primary 主色
 * @returns 设计系统正文
 */
function system(project: string, primary = "#0F766E"): string {
    return [
        `# Design System — ${project}`,
        "",
        "## Product Context",
        "- **What this is:** 一个用于整理项目决策的本地工具。",
        "- **Who it's for:** 需要清晰交付记录的开发者。",
        "- **Space/industry:** Developer tools",
        "- **Project type:** Dashboard",
        "",
        "## Aesthetic Direction",
        "- **Direction:** Industrial/Utilitarian",
        "- **Decoration level:** Intentional",
        "- **Mood:** 克制、清晰、可信。",
        "- **Reference sites:** None",
        "",
        "## Typography",
        "- **Display/Hero:** Satoshi — geometric warmth",
        "- **Body:** DM Sans — readable",
        "- **UI/Labels:** DM Sans",
        "- **Data/Tables:** JetBrains Mono — tabular numbers",
        "- **Code:** JetBrains Mono",
        "- **Loading:** Self-hosted",
        "- **Scale:** 48px / 32px / 24px / 16px / 14px",
        "",
        "## Color",
        "- **Approach:** Restrained",
        `- **Primary:** ${primary} — primary actions`,
        "- **Secondary:** #D97706 — warnings",
        "- **Neutrals:** #FAFAFA to #18181B",
        "- **Semantic:** success #16A34A, warning #D97706, error #DC2626, info #2563EB",
        "- **Dark mode:** Redesign surfaces and reduce saturation",
        "",
        "## Spacing",
        "- **Base unit:** 4px",
        "- **Density:** Comfortable",
        "- **Scale:** 2xs(2px) xs(4px) sm(8px) md(16px) lg(24px) xl(32px)",
        "",
        "## Layout",
        "- **Approach:** Grid-disciplined",
        "- **Grid:** 12 columns at large widths, 1 column on mobile",
        "- **Max content width:** 1200px",
        "- **Border radius:** sm:4px, md:8px, lg:12px, full:9999px",
        "",
        "## Motion",
        "- **Approach:** Minimal-functional",
        "- **Easing:** enter(ease-out) exit(ease-in) move(ease-in-out)",
        "- **Duration:** micro(75ms) short(150ms) medium(250ms) long(400ms)",
        "",
        "## Decisions Log",
        "| Date | Decision | Rationale |",
        "|------|----------|-----------|",
        "| 2026-08-24 | Initial system | Approved consultation direction |",
        "",
    ].join("\n");
}

/**
 * 创建已批准的设计运行
 * @param stateRoot 隔离状态根
 * @returns 运行目录
 */
function approvedRun(stateRoot: string): string {
    const created = createDesignRun({
        stateRoot,
        slug: "owner-repo",
        screen: "Design system",
        branch: "main",
        kind: "consultation",
        input: {type: "description", value: "Define the project design system"},
        runId: "consultation-system",
        now: new Date("2026-08-24T10:00:00.000Z"),
    });
    const image = join(stateRoot, "approved-preview.png");
    writeFileSync(image, TINY_PNG);
    const variant = importGeneratedImage({
        runDir: created.runDir,
        label: "A",
        savedPath: image,
        inspection: {status: "pass", issues: ""},
    });
    writeDesignApproval(created.runDir, {
        runId: created.session.runId,
        revision: 1,
        screen: created.session.screen,
        imagePath: variant.path,
        direction: "Use the approved system",
        branch: "main",
        approvedAt: "2026-08-24T10:05:00.000Z",
    });
    return created.runDir;
}

describe("design system artifact", () => {
    test("validates the fixed English structure while preserving semantic language", () => {
        const parsed = parseDesignSystem(system("示例项目"));
        expect(parsed.project).toBe("示例项目");
        expect(parsed.sections.get("Product Context")).toContain("一个用于整理项目决策的本地工具");
        expect(parsed.sections.get("Decisions Log")).toContain("Approved consultation direction");

        const fx = fixture();
        writeFileSync(fx.target, system("示例项目"));
        expect(inspectDesignSystem(fx.target)).toMatchObject({status: "canonical"});
        writeFileSync(fx.target, system("示例项目").replace("## Typography", "## Type"));
        expect(inspectDesignSystem(fx.target)).toMatchObject({status: "invalid", errors: expect.arrayContaining([
            expect.stringMatching(/Typography/),
        ])});
    });

    test("reads and replaces unique Plan sections outside fenced examples", () => {
        const original = [
            "# Plan",
            "",
            "```markdown",
            "## Proposed DESIGN.md",
            "fake",
            "## Approved Design Direction",
            "fake",
            "```",
            "",
            "## Implementation Tasks",
            "- Build the screen.",
            "",
        ].join("\n");
        const withProposal = replaceProposedDesign(original, system("Plan Project"));
        const complete = replaceApprovedDesignDirection(withProposal, [
            "- **Run ID:** consultation-system",
            "- **Direction:** Use the compact dashboard",
        ].join("\n"));
        expect(extractProposedDesign(complete)).toBe(system("Plan Project"));
        expect(extractApprovedDesignDirection(complete)).toContain("consultation-system");
        expect(complete.indexOf("## Proposed DESIGN.md")).toBeLessThan(complete.indexOf("## Implementation Tasks"));
        expect(complete.match(/## Proposed DESIGN\.md/g)).toHaveLength(2);
        expect(checkPlanArtifactShape(complete)).toEqual([]);
    });

    test("detects root and Plan conflicts without selecting the newest source", () => {
        const fx = fixture();
        writeFileSync(fx.target, system("Root Project", "#0F766E"));
        const plan = replaceProposedDesign("# Plan\n", system("Root Project", "#1D4ED8"));
        expect(resolveDesignSystemSources({rootPath: fx.target, planText: plan})).toMatchObject({
            status: "conflict",
            root: expect.objectContaining({project: "Root Project"}),
            proposed: expect.objectContaining({project: "Root Project"}),
        });
        expect(resolveDesignSystemSources({
            rootPath: fx.target,
            planText: replaceProposedDesign("# Plan\n", system("Root Project", "#0F766E")),
        })).toMatchObject({status: "match"});
    });

    test("writes only from an approved run and makes replacement identity explicit", () => {
        const fx = fixture();
        const runDir = approvedRun(fx.stateRoot);
        const first = writeDesignSystem({
            target: fx.target,
            content: system("Approved Project"),
            approvalRunDir: runDir,
        });
        expect(first).toMatchObject({changed: true, approvalRunId: "consultation-system"});
        const before = readFileSync(fx.target, "utf8");
        expect(writeDesignSystem({target: fx.target, content: before, approvalRunDir: runDir})).toMatchObject({changed: false});

        expect(() => writeDesignSystem({
            target: fx.target,
            content: system("Approved Project", "#1D4ED8"),
            approvalRunDir: runDir,
        })).toThrow(/conflict|digest/i);
        expect(readFileSync(fx.target, "utf8")).toBe(before);

        expect(() => writeDesignSystem({
            target: fx.target,
            content: system("Approved Project", "#1D4ED8"),
            approvalRunDir: runDir,
            expectedCurrentDigest: designSystemDigest(before),
        })).toThrow(/append.*Decisions Log/i);

        const updated = system("Approved Project", "#1D4ED8").replace(
            "| 2026-08-24 | Initial system | Approved consultation direction |",
            [
                "| 2026-08-24 | Initial system | Approved consultation direction |",
                "| 2026-08-28 | Primary color | Approved the blue primary palette |",
            ].join("\n"),
        );
        const replaced = writeDesignSystem({
            target: fx.target,
            content: updated,
            approvalRunDir: runDir,
            expectedCurrentDigest: designSystemDigest(before),
        });
        expect(replaced.changed).toBe(true);
        expect(readFileSync(fx.target, "utf8")).toContain("#1D4ED8");
        expect(readFileSync(fx.target, "utf8")).toContain("Initial system");
        expect(readFileSync(fx.target, "utf8")).toContain("Primary color");
    });

    test("serializes approved updates around the digest check and write", async () => {
        const fx = fixture();
        const runDir = approvedRun(fx.stateRoot);
        writeDesignSystem({
            target: fx.target,
            content: system("Concurrent Project"),
            approvalRunDir: runDir,
        });
        const before = readFileSync(fx.target, "utf8");
        const updated = system("Concurrent Project", "#1D4ED8").replace(
            "| 2026-08-24 | Initial system | Approved consultation direction |",
            [
                "| 2026-08-24 | Initial system | Approved consultation direction |",
                "| 2026-08-28 | Primary color | Approved the blue primary palette |",
            ].join("\n"),
        );
        const candidate = join(fx.root, "candidate.md");
        writeFileSync(candidate, updated);
        const lockPath = `${fx.target}.lock`;
        mkdirSync(lockPath);
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "design-system-test",
            createdAt: Date.now(),
        })}\n`);
        const runner = join(fx.root, "write-design-system.ts");
        writeFileSync(runner, `
import {readFileSync} from "node:fs";
import {writeDesignSystem} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "design-system-artifact.ts"))};
const [target, candidate, approvalRunDir, expectedCurrentDigest] = process.argv.slice(2);
writeDesignSystem({
    target: target!,
    content: readFileSync(candidate!, "utf8"),
    approvalRunDir: approvalRunDir!,
    expectedCurrentDigest,
});
`);
        const child = Bun.spawn([
            process.execPath,
            runner,
            fx.target,
            candidate,
            runDir,
            designSystemDigest(before),
        ], {
            cwd: fx.root,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        const error = new Response(child.stderr).text();
        try {
            const state = await Promise.race([
                child.exited.then(() => "exited" as const),
                Bun.sleep(100).then(() => "waiting" as const),
            ]);
            expect(state).toBe("waiting");
        } finally {
            rmSync(lockPath, {recursive: true, force: true});
        }
        expect(await child.exited, await error).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toBe(updated);
    });

    test("refuses missing approval and duplicate live Plan sections", () => {
        const fx = fixture();
        expect(() => writeDesignSystem({
            target: fx.target,
            content: system("No Approval"),
            approvalRunDir: join(fx.root, "missing-run"),
        })).toThrow(/approval|session/i);
        const duplicate = [
            "# Plan",
            "",
            "## Proposed DESIGN.md",
            "one",
            "",
            "## Proposed DESIGN.md",
            "two",
            "",
        ].join("\n");
        expect(() => extractProposedDesign(duplicate)).toThrow(/appears 2 times/i);
        expect(checkPlanArtifactShape(duplicate)).toContain("Proposed DESIGN.md appears 2 times");
    });
});
