/**
 * @fileoverview 验证设计系统产物的解析、冲突和批准写入规则
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {writeDesignApproval} from "../lib/design-artifact.ts";
import {
    type DesignSystemInput,
    inspectDesignSystem,
    parseDesignSystem,
    parseDesignSystemInput,
    readDesignSystemInputFile,
    renderDesignSystemInput,
    writeDesignSystem,
    writeDesignSystemInput,
} from "../lib/design-system-artifact.ts";
import {
    checkPlanArtifactShape,
    extractApprovedDesignDirection,
    extractProposedDesign,
    replaceApprovedDesignDirection,
    replaceApprovedMockups,
    replaceFailureModes,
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
 * 构建设计系统结构化语义输入
 * @param project 项目名称
 * @param primary 主色
 * @param decision 决策记录
 * @returns 闭合语义输入
 */
function systemInput(
    project: string,
    primary = "#0F766E",
    decision: DesignSystemInput["decision"] = {
        date: "2026-08-24",
        decision: "Initial system",
        rationale: "Approved consultation direction",
    },
): DesignSystemInput {
    const parsed = parseDesignSystem(system(project, primary));
    return {
        project,
        product_context: parsed.sections.get("Product Context")!,
        aesthetic_direction: parsed.sections.get("Aesthetic Direction")!,
        typography: parsed.sections.get("Typography")!,
        color: parsed.sections.get("Color")!,
        spacing: parsed.sections.get("Spacing")!,
        layout: parsed.sections.get("Layout")!,
        motion: parsed.sections.get("Motion")!,
        decision,
    };
}

/**
 * 创建带有五字段批准记录的设计目录
 * @param stateRoot 隔离状态根
 * @returns 批准目录
 */
function approvedDirectory(stateRoot: string): string {
    const designDir = join(stateRoot, "projects/owner-repo/designs/design-system-20260824");
    mkdirSync(designDir, {recursive: true});
    writeFileSync(join(designDir, "variant-C.png"), TINY_PNG);
    writeDesignApproval(designDir, {
        approved_variant: "C",
        feedback: "Use the approved system",
        screen: "Design system",
    }, "main");
    return designDir;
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

    test("validates closed structured input fields and real decision dates", () => {
        expect(parseDesignSystemInput(systemInput("Input Project"))).toEqual(
            systemInput("Input Project"),
        );
        const rendered = renderDesignSystemInput(systemInput("Input Project"));
        expect(rendered.content).toBe(system("Input Project"));

        const {project, ...rest} = systemInput("Input Project");
        const invalid: unknown[] = [
            {...systemInput("Input Project"), extra: "value"},
            {...systemInput("Input Project"), motion: undefined},
            {...rest, project},
            {...systemInput("Input Project"), decision: {decision: "Initial system", date: "2026-08-24", rationale: "Approved consultation direction"}},
            {
                ...systemInput("Input Project"),
                decision: {
                    date: "2026-02-30",
                    decision: "Invalid date",
                    rationale: "Must not roll into March",
                },
            },
            {
                ...systemInput("Input Project"),
                decision: {
                    date: "2026-08-24",
                    decision: "Invalid | decision",
                    rationale: "Must not change table columns",
                },
            },
        ];
        const accepted: number[] = [];
        for (const [index, input] of invalid.entries()) {
            try {
                parseDesignSystemInput(input);
                accepted.push(index);
            } catch {
                // 无效结构化输入被拒绝即符合预期
            }
        }
        expect(accepted).toEqual([]);
    });

    test("reads a staged input file in any JSON layout but only with the fixed field order", () => {
        const fx = fixture();
        const input = systemInput("Input Project");
        const path = join(fx.root, "input.json");
        writeFileSync(path, JSON.stringify(input, null, 2).replaceAll("\n", "\r\n"));
        expect(readDesignSystemInputFile(path)).toEqual(input);
        const {project, ...rest} = input;
        writeFileSync(path, JSON.stringify({...rest, project}));
        expect(() => readDesignSystemInputFile(path)).toThrow("in this order");
        writeFileSync(path, JSON.stringify({...input, decision: {rationale: input.decision.rationale, date: input.decision.date, decision: input.decision.decision}}));
        expect(() => readDesignSystemInputFile(path)).toThrow("in this order");
    });

    test("rejects extra fixed-level sections and malformed formal disk bytes", () => {
        expect(() => parseDesignSystem(system("Extra").replace(
            "## Typography",
            "## Extra\nUnexpected.\n\n## Typography",
        ))).toThrow(/only the eight fixed sections/i);

        const mutations: Array<string | Buffer> = [
            system("Invalid").replaceAll("\n", "\r\n"),
            system("Invalid").slice(0, -1),
            `${system("Invalid")}\n`,
            system("Invalid").replace("## Motion", "## Motion\0"),
            system("Invalid").replace("## Product Context\n", "## Product Context\n\n"),
            system("Invalid").replace("\n\n## Aesthetic Direction", "\n## Aesthetic Direction"),
            system("Invalid").replace("2026-08-24", "2026-02-30"),
            system("Invalid").replace(
                "| 2026-08-24 | Initial system | Approved consultation direction |",
                "| 2026-08-24 | Initial system | Approved consultation direction | Extra |",
            ),
            Buffer.from([0xff, 0x0a]),
        ];
        const accepted: number[] = [];
        for (const [index, content] of mutations.entries()) {
            const fx = fixture();
            writeFileSync(fx.target, content);
            if (inspectDesignSystem(fx.target).status === "canonical") {
                accepted.push(index);
            }
        }
        expect(accepted).toEqual([]);
    });

    test("treats missing as optional but rejects linked and non-file candidates", () => {
        const fx = fixture();
        expect(inspectDesignSystem(fx.target)).toEqual({status: "missing"});
        const foreign = join(fx.root, "foreign.md");
        writeFileSync(foreign, system("Foreign"));
        symlinkSync(foreign, fx.target);
        expect(inspectDesignSystem(fx.target)).toMatchObject({status: "invalid"});
        rmSync(fx.target);
        mkdirSync(fx.target);
        expect(inspectDesignSystem(fx.target)).toMatchObject({status: "invalid"});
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
            "- **Image:** /designs/design-system-20260824/variant-C.png",
            "- **Direction:** Use the compact dashboard",
        ].join("\n"));
        expect(extractProposedDesign(complete)).toBe(system("Plan Project"));
        expect(extractApprovedDesignDirection(complete)).toContain("/designs/design-system-20260824/variant-C.png");
        expect(complete.indexOf("## Proposed DESIGN.md")).toBeLessThan(complete.indexOf("## Implementation Tasks"));
        expect(complete.match(/## Proposed DESIGN\.md/g)).toHaveLength(2);
    });

    test.each(["none", "mockups", "failure modes", "both"].flatMap((existing) =>
        ["proposal", "direction"].map((node) => ({existing, node}))))(
        "keeps $node before retained $existing Plan sections",
        ({existing, node}) => {
            const prefix = "# Plan\n\n## Problem Statement\nRetain the sample queue.\n";
            let original = prefix + "\n## Implementation Tasks\n\n_No implementation changes._\n" +
                "\n## PARAX REVIEW REPORT\n\nExisting review.\n\n## PARAX CASE REPORT\n\nExisting cases.\n";
            if (existing === "failure modes" || existing === "both") {
                original = replaceFailureModes(original, [{
                    codePath: "src/queue.ts", failure: "Connection interrupted", rescued: "yes",
                    rescueAction: "Keep the selected row", userSees: "Reconnect action", test: "Covered", logged: "yes",
                }]);
            }
            if (existing === "mockups" || existing === "both") {
                original = replaceApprovedMockups(original, {mockups: [{
                    screen: "Queue", path: "/fixture/designs/queue-20260913/variant-A.png",
                    direction: "Existing direction", notes: "Keep keyboard recovery",
                }]});
            }
            expect(checkPlanArtifactShape(original)).toEqual([]);
            const retained = original.slice(prefix.length).trimStart();
            let current = original;
            for (const replacement of [false, true]) {
                const content = node === "proposal"
                    ? system("Plan Project", replacement ? "#1D4ED8" : "#0F766E")
                    : replacement ? "Updated approved direction constraints." : "Original approved direction constraints.";
                current = node === "proposal"
                    ? replaceProposedDesign(current, content)
                    : replaceApprovedDesignDirection(current, content);
                const heading = node === "proposal" ? "## Proposed DESIGN.md" : "## Approved Design Direction";
                const body = node === "proposal" ? `~~~~markdown\n${content.trimEnd()}\n~~~~` : content;
                expect(checkPlanArtifactShape(current)).toEqual([]);
                expect(current).toBe(`${prefix.trimEnd()}\n\n${heading}\n\n${body}\n\n${retained}`);
                expect(node === "proposal" ? extractProposedDesign(current) : extractApprovedDesignDirection(current))
                    .toBe(content.endsWith("\n") ? content : `${content}\n`);
            }
        },
    );

    test("writes from the exact five-field approval and protects replacement content", () => {
        const fx = fixture();
        const runDir = approvedDirectory(fx.stateRoot);
        const first = writeDesignSystem({
            target: fx.target,
            content: system("Approved Project"),
            approvalRunDir: runDir,
        });
        expect(first).toEqual({changed: true, approvalMode: "run"});
        expect(statSync(fx.target).mode & 0o777).toBe(0o600);
        const before = readFileSync(fx.target, "utf8");
        expect(writeDesignSystem({target: fx.target, content: before, approvalRunDir: runDir})).toMatchObject({changed: false});

        expect(() => writeDesignSystem({
            target: fx.target,
            content: system("Approved Project", "#1D4ED8"),
            approvalRunDir: runDir,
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
        });
        expect(replaced.changed).toBe(true);
        expect(readFileSync(fx.target, "utf8")).toContain("#1D4ED8");
        expect(readFileSync(fx.target, "utf8")).toContain("Initial system");
        expect(readFileSync(fx.target, "utf8")).toContain("Primary color");
    });

    test("rejects malformed approval and missing selected PNG before publication", () => {
        const fx = fixture();
        const designDir = approvedDirectory(fx.stateRoot);
        const options = {target: fx.target, input: systemInput("Checked Project"), approvalRunDir: designDir};
        const approvalPath = join(designDir, "approved.json");
        const approval = readFileSync(approvalPath, "utf8");
        writeFileSync(approvalPath, "{}\n");
        expect(() => writeDesignSystemInput(options)).toThrow(/invalid design approval/);
        expect(existsSync(fx.target)).toBe(false);
        writeFileSync(approvalPath, approval);
        rmSync(join(designDir, "variant-C.png"));
        expect(() => writeDesignSystemInput(options)).toThrow(/ENOENT|image/);
        expect(existsSync(fx.target)).toBe(false);
        expect(readFileSync(approvalPath, "utf8")).toBe(approval);
    });

    test("merges structured updates while preserving and appending decisions", () => {
        const fx = fixture();
        const runDir = approvedDirectory(fx.stateRoot);
        const first = writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Structured Project"),
            approvalRunDir: runDir,
        });
        expect(first.changed).toBe(true);
        expect(readFileSync(fx.target, "utf8")).toBe(system("Structured Project"));

        const updatedInput = systemInput("Structured Project", "#1D4ED8", {
            date: "2026-08-28",
            decision: "Primary color",
            rationale: "Approved the blue primary palette",
        });
        const updated = writeDesignSystemInput({
            target: fx.target,
            input: updatedInput,
            approvalRunDir: runDir,
        });
        expect(updated.changed).toBe(true);
        const after = readFileSync(fx.target, "utf8");
        expect(after).toContain("| 2026-08-24 | Initial system | Approved consultation direction |");
        expect(after).toContain("| 2026-08-28 | Primary color | Approved the blue primary palette |");
        expect(writeDesignSystemInput({
            target: fx.target,
            input: updatedInput,
            approvalRunDir: runDir,
        })).toMatchObject({changed: false});

        expect(() => writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Structured Project", "#7C3AED", updatedInput.decision),
            approvalRunDir: runDir,
        })).toThrow(/append.*Decisions Log/i);
        expect(readFileSync(fx.target, "utf8")).toBe(after);
        expect(writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Renamed Project", "#1D4ED8", {
                date: "2026-08-29",
                decision: "Rename project",
                rationale: "Use the confirmed project name",
            }),
            approvalRunDir: runDir,
        })).toMatchObject({changed: true});
        const renamed = parseDesignSystem(readFileSync(fx.target, "utf8"));
        expect(renamed.project).toBe("Renamed Project");
        expect(renamed.content).toContain("Initial system");
        expect(renamed.content).toContain("Primary color");
        expect(renamed.content).toContain("Rename project");
    });

    test("publishes an explicitly confirmed text-only system", () => {
        const fx = fixture();
        const written = writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Text Approved Project"),
            textApproved: true,
        });
        expect(written).toMatchObject({
            changed: true,
            approvalMode: "text",
        });
        expect(readFileSync(fx.target, "utf8")).toBe(system("Text Approved Project"));

        expect(() => writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Text Approved Project"),
        })).toThrow(/exactly one run or text approval mode/i);
        expect(() => writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Text Approved Project"),
            approvalRunDir: approvedDirectory(fx.stateRoot),
            textApproved: true,
        })).toThrow(/exactly one run or text approval mode/i);
    });

    test("cleans interrupted temps and preserves malformed existing bytes", () => {
        const fx = fixture();
        const runDir = approvedDirectory(fx.stateRoot);
        const content = system("Recovery Project");
        writeDesignSystem({target: fx.target, content, approvalRunDir: runDir});
        const interrupted = `${fx.target}.${process.pid}.${crypto.randomUUID()}.tmp`;
        const unrelated = `${fx.target}.backup`;
        writeFileSync(interrupted, "partial\n");
        writeFileSync(unrelated, "backup\n");
        expect(writeDesignSystem({
            target: fx.target,
            content,
            approvalRunDir: runDir,
        }).changed).toBe(false);
        expect(existsSync(interrupted)).toBe(false);
        expect(readFileSync(unrelated, "utf8")).toBe("backup\n");

        writeFileSync(fx.target, "corrupt\n");
        expect(() => writeDesignSystem({
            target: fx.target,
            content,
            approvalRunDir: runDir,
        })).toThrow(/invalid existing DESIGN\.md/i);
        expect(readFileSync(fx.target, "utf8")).toBe("corrupt\n");
    });

    test("serializes approved updates around the file write", async () => {
        const fx = fixture();
        const runDir = approvedDirectory(fx.stateRoot);
        writeDesignSystem({
            target: fx.target,
            content: system("Concurrent Project"),
            approvalRunDir: runDir,
        });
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
const [target, candidate, approvalRunDir] = process.argv.slice(2);
writeDesignSystem({
    target: target!,
    content: readFileSync(candidate!, "utf8"),
    approvalRunDir: approvalRunDir!,
});
`);
        const child = Bun.spawn([
            process.execPath,
            runner,
            fx.target,
            candidate,
            runDir,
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
        })).toThrow(/ENOENT|approval/i);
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
