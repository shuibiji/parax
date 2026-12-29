/**
 * @fileoverview 验证设计系统产物的解析、冲突和批准写入规则
 */
import {checkPlanArtifactShape, projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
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

import {writeDesignApproval} from "../lib/design/design-records.ts";
import {
    type DesignSystemInput,
    inspectDesignSystem,
    parseDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
    writeDesignSystemInput,
} from "../lib/design/design-system.ts";
import {
    extractProposedDesign,
    parsePlan,
    replaceApprovedDesignDirection,
    replaceApprovedMockups,
    replaceFailureModes,
    replaceProposedDesign,
} from "../lib/services/plan.ts";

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
        const path = join(fixture().root, "input.json");
        const input = systemInput("Input Project");
        writeFileSync(path, JSON.stringify(input));
        const parsed = readDesignSystemInputFile(path);
        expect(parsed).toEqual(input);
        expect(renderDesignSystemInput(parsed).content).toBe(system("Input Project"));
        writeFileSync(path, '{"project":');
        expect(() => readDesignSystemInputFile(path, "DESIGN_PROPOSAL_INPUT")).toThrow(/JSON/i);

        const {project: _project, ...withoutProject} = input;
        const invalid: [unknown, RegExp][] = [
            [{...input, extra: "value"}, /input must contain exactly/],
            [{...input, motion: null}, /input motion is invalid/],
            [withoutProject, /input must contain exactly/],
            [{...input, decision: {date: "2026-08-24", decision: "Initial system"}}, /decision must contain exactly/],
            [{...input, decision: {...input.decision, date: "2026-02-30"}}, /must be a real YYYY-MM-DD date/],
            [{...input, decision: {...input.decision, decision: "Invalid | decision"}}, /table separators/],
        ];
        for (const [value, error] of invalid) {
            writeFileSync(path, JSON.stringify(value));
            expect(() => readDesignSystemInputFile(path)).toThrow(error);
        }
    });

    test("renders identical Markdown when staged JSON fields are reordered", () => {
        const fx = fixture();
        const input = systemInput("Input Project");
        const path = join(fx.root, "input.json");
        writeFileSync(path, JSON.stringify(input, null, 2).replaceAll("\n", "\r\n"));
        expect(readDesignSystemInputFile(path)).toEqual(input);
        const {project, decision, ...rest} = input;
        writeFileSync(path, JSON.stringify({
            ...rest,
            decision: {rationale: decision.rationale, date: decision.date, decision: decision.decision},
            project,
        }));
        const reordered = readDesignSystemInputFile(path);
        expect(reordered).toEqual(input);
        expect(renderDesignSystemInput(reordered).content).toBe(renderDesignSystemInput(input).content);
    });

    test("rejects extra fixed-level sections and malformed formal disk bytes", () => {
        expect(() => parseDesignSystem(system("Extra").replace(
            "## Typography",
            "## Extra\nUnexpected.\n\n## Typography",
        ))).toThrow(/only the eight fixed sections/i);

        const mutations: Array<string | Buffer> = [
            system("Invalid").slice(0, -1),
            `${system("Invalid")}\n| 2026-08-25 | Later | New decision |\n`,
            system("Invalid").replace("|------|", "\n|------|"),
            system("Invalid").replace("## Motion", "```\n## Motion"),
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
        const fx = fixture();
        for (const content of mutations) {
            writeFileSync(fx.target, content);
            expect(inspectDesignSystem(fx.target).status).toBe("invalid");
        }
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
            "# Plan: Sample",
            "",
            "## Problem Statement",
            "",
            "```markdown",
            "## Proposed DESIGN.md",
            "fake",
            "## Approved Design Direction",
            "fake",
            "```",
            "",
            "## Implementation Tasks",
            "_No implementation changes._",
            "",
        ].join("\n");
        const withProposal = replaceProposedDesign(original, system("Plan Project"));
        const complete = replaceApprovedDesignDirection(withProposal, [
            "- **Image:** /designs/design-system-20260824/variant-C.png",
            "- **Direction:** Use the compact dashboard",
        ].join("\n"));
        const parsed = parsePlan(complete);
        expect(parsed.proposedDesign).toBe(system("Plan Project"));
        expect(parsed.approvedDesignDirection).toContain("/designs/design-system-20260824/variant-C.png");
        const fenceEnd = complete.indexOf("\n```\n");
        const proposal = complete.indexOf("## Proposed DESIGN.md", fenceEnd);
        expect(fenceEnd).toBeGreaterThan(0);
        expect(proposal).toBeGreaterThan(fenceEnd);
        expect(proposal).toBeLessThan(complete.indexOf("## Implementation Tasks", fenceEnd));
        expect(complete.match(/## Proposed DESIGN\.md/g)).toHaveLength(2);
    });

    test.each(["none", "mockups", "failure modes", "both"].flatMap((existing) =>
        ["proposal", "direction"].map((node) => ({existing, node}))))(
        "keeps $node before retained $existing Plan sections",
        ({existing, node}) => {
            const prefix = "# Plan: Sample Queue\n\n## Problem Statement\nRetain the sample queue.\n";
            let original = prefix + "\n## Implementation Tasks\n\n_No implementation changes._\n" +
                "\n## PARAX REVIEW REPORT\n\nExisting review.\n";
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
                const parsed = parsePlan(current);
                expect(current).toBe(`${prefix.trimEnd()}\n\n${heading}\n\n${body}\n\n${retained}`);
                expect(node === "proposal" ? parsed.proposedDesign : parsed.approvedDesignDirection)
                    .toBe(content.endsWith("\n") ? content : `${content}\n`);
            }
        },
    );

    test("uses regular creation permissions and preserves the existing mode on update", () => {
        const fx = fixture();
        const input = systemInput("Permissions");
        const mask = process.umask(0o022);
        try {
            writeDesignSystemInput({target: fx.target, input, textApproved: true});
            expect(statSync(fx.target).mode & 0o777).toBe(0o644);
            chmodSync(fx.target, 0o640);
            writeDesignSystemInput({target: fx.target, input, textApproved: true});
            expect(statSync(fx.target).mode & 0o777).toBe(0o640);
        } finally {
            process.umask(mask);
        }
    });

    test("reads CRLF and trailing blank lines and publishes a canonical LF table", () => {
        const fx = fixture();
        const original = system("Editable");
        writeFileSync(fx.target, `${original}\n\n`.replaceAll("\n", "\r\n"));
        expect(inspectDesignSystem(fx.target)).toMatchObject({status: "canonical", design: {content: original}});
        const decision = {date: "2026-08-25", decision: "Keep spacing", rationale: "Fits the task"};
        writeDesignSystemInput({target: fx.target, input: systemInput("Editable", "#0F766E", decision), textApproved: true});
        expect(readFileSync(fx.target, "utf8")).toBe(`${original}| 2026-08-25 | Keep spacing | Fits the task |\n`);
    });

    test("rejects malformed approval and missing selected PNG before publication", () => {
        const fx = fixture();
        const designDir = approvedDirectory(fx.stateRoot);
        const options = {target: fx.target, input: systemInput("Checked Project"), approvalRunDir: designDir};
        const project = join(fx.stateRoot, "projects/owner-repo");
        /**
         * 读取批准记录的原始元数据
         */
        const stored = () => projectRows(project, "SELECT meta_json FROM parax_designs WHERE kind = 'approval'")[0]!.meta_json as string;
        const approval = stored();
        projectRows(project, "UPDATE parax_designs SET meta_json = ? WHERE kind = 'approval'", "{}\n");
        expect(() => writeDesignSystemInput(options)).toThrow(/invalid design approval/);
        expect(existsSync(fx.target)).toBe(false);
        projectRows(project, "UPDATE parax_designs SET meta_json = ? WHERE kind = 'approval'", approval);
        rmSync(join(designDir, "variant-C.png"));
        expect(() => writeDesignSystemInput(options)).toThrow(/ENOENT|image/);
        expect(existsSync(fx.target)).toBe(false);
        expect(stored()).toBe(approval);
    });

    test("merges structured updates while preserving and appending decisions", () => {
        const fx = fixture();
        const runDir = approvedDirectory(fx.stateRoot);
        const first = writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Structured Project"),
            approvalRunDir: runDir,
        });
        expect(first).toEqual({changed: true, approvalMode: "run"});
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
        const primary = "| 2026-08-28 | Primary color | Approved the blue primary palette |\n";
        expect(readFileSync(fx.target, "utf8")).toBe(system("Structured Project", "#1D4ED8") + primary);
        expect(writeDesignSystemInput({
            target: fx.target,
            input: systemInput("Structured Project", "#7C3AED", updatedInput.decision),
            approvalRunDir: runDir,
        })).toMatchObject({changed: true});
        expect(readFileSync(fx.target, "utf8")).toBe(system("Structured Project", "#7C3AED") + primary + primary);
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
        expect(renamed.content).toBe(system("Renamed Project", "#1D4ED8") + primary + primary
            + "| 2026-08-29 | Rename project | Use the confirmed project name |\n");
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

    test("preserves malformed existing bytes on an approved write", () => {
        const fx = fixture();
        writeFileSync(fx.target, "corrupt\n");
        expect(() => writeDesignSystemInput({
            target: fx.target, input: systemInput("Recovery Project"), textApproved: true,
        })).toThrow(/invalid existing DESIGN\.md/i);
        expect(readFileSync(fx.target, "utf8")).toBe("corrupt\n");
    });

    test("merges both concurrent semantic updates after acquiring the write lock", async () => {
        const fx = fixture();
        const original = system("Concurrent Project");
        writeFileSync(fx.target, original);
        const lockPath = `${fx.target}.lock`;
        mkdirSync(lockPath);
        const decisions = ["Adopt grid", "Adopt palette"];
        const children: Bun.Subprocess<"ignore", "pipe", "pipe">[] = [];
        try {
            writeFileSync(join(lockPath, "owner.json"), JSON.stringify({pid: process.pid, token: "test"}));
            for (const decision of decisions) {
                const input = systemInput("Concurrent Project", "#0F766E", {date: "2026-08-25", decision, rationale: "Approved"});
                children.push(Bun.spawn([process.execPath, "-e", `
                    import {writeDesignSystemInput} from ${JSON.stringify(join(import.meta.dir, "../lib/design/design-system.ts"))};
                    console.log("ready");
                    writeDesignSystemInput(${JSON.stringify({target: fx.target, input, textApproved: true})});
                `], {stdin: "ignore", stdout: "pipe", stderr: "pipe"}));
            }
            for (const child of children) {
                const {value} = await child.stdout.getReader().read();
                expect(new TextDecoder().decode(value).trim()).toBe("ready");
            }
            await Bun.sleep(100);
            rmSync(lockPath, {recursive: true});
            for (const child of children) {
                expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
            }
        } finally {
            for (const child of children) {
                if (child.exitCode === null) {
                    child.kill();
                }
                await child.exited;
            }
            rmSync(lockPath, {recursive: true, force: true});
        }
        const content = readFileSync(fx.target, "utf8");
        expect(content.startsWith(original)).toBe(true);
        expect(content.slice(original.length).trimEnd().split("\n").sort()).toEqual(
            decisions.map((decision) => `| 2026-08-25 | ${decision} | Approved |`),
        );
    });

    test("refuses missing approval and duplicate live Plan sections", () => {
        const fx = fixture();
        expect(() => writeDesignSystemInput({
            target: fx.target,
            input: systemInput("No Approval"),
            approvalRunDir: join(fx.stateRoot, "projects/owner-repo/designs/missing-20260824"),
        })).toThrow("invalid design approval");
        const duplicate = [
            "# Plan: Sample Queue",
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
