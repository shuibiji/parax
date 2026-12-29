/**
 * @fileoverview 执行两个设计入口生成正文中的产物读写命令
 */
import {readDesignApproval} from "../lib/design/design-records.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join} from "node:path";

import {stopDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import {parseDesignSystem, renderDesignSystemInput} from "../lib/design/design-system.ts";
import {planBody, projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {withProjectRead} from "../lib/db";
import {replaceApprovedDesignDirection, replaceApprovedMockups, replaceFailureModes, replaceProposedDesign} from "../lib/services/plan.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
const BASE = "# Plan: Sample queue\n\n## Problem Statement\n\nImprove the sample queue.\n\n## Constraints\n\nKeep keyboard navigation.\n";
const roots: {root: string; project: string}[] = [];
const SYSTEM = {
    project: "Sample Queue", product_context: "Lab operators recover blocked samples.",
    aesthetic_direction: "Compact workbench with visible recovery.", typography: "Display and body: IBM Plex Sans; data: IBM Plex Mono.",
    color: "Primary #006D77; text #163044; surface #FFFFFF; warning #684900.",
    spacing: "4px base unit; 20px table rows.", layout: "Sidebar and table; stack at 640px; 1200px max width.",
    motion: "120ms focus transitions; respect reduced motion.",
    decision: {date: "2026-09-10", decision: "Keep the compact workbench", rationale: "Make blocked work easy to recover"},
};

/**
 * 核对完整设计系统正文和决定顺序
 * @param content 严格回读的设计系统正文
 * @param input 本轮确认的语义输入
 * @param decisions 按确认顺序保留的完整决定列表
 */
function assertSystemContent(content: string, input: typeof SYSTEM, decisions: (typeof SYSTEM.decision)[]) {
    const parsed = parseDesignSystem(content);
    expect(parsed.project).toBe(input.project);
    expect([...parsed.sections]).toEqual([
        ["Product Context", input.product_context], ["Aesthetic Direction", input.aesthetic_direction],
        ["Typography", input.typography], ["Color", input.color], ["Spacing", input.spacing],
        ["Layout", input.layout], ["Motion", input.motion],
        ["Decisions Log", ["| Date | Decision | Rationale |", "|------|----------|-----------|",
            ...decisions.map((decision) => `| ${decision.date} | ${decision.decision} | ${decision.rationale} |`)].join("\n")],
    ]);
}

/**
 * 读取宿主生成正文中的产物消费段
 * @param skill 设计入口
 * @param host 宿主名称
 */
function product(skill: string, host: string) {
    const main = readFileSync(host === "codex" ? codexSkillPath(skill) : join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    const heading = skill === "design-shotgun" ? "## Visual Selection and Approval" : "## Complete Proposal";
    const file = skill === "design-shotgun" ? "feedback-and-approval.md" : "visual-and-publication.md";
    const visual = host === "codex" ? main.slice(main.indexOf(heading)) : readFileSync(join(ROOT, "skills", skill, "sections", file), "utf8");
    expect(visual).toContain(heading);
    return visual;
}

/**
 * 提取唯一命中的生成命令块
 * @param text 实际生成正文
 * @param needle 命令标记
 */
function block(text: string, needle: string): string {
    const matches = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!).filter((value) => value.replaceAll('.ts" ', ".ts ").includes(needle));
    expect(matches, needle).toHaveLength(1);
    return matches[0]!;
}

/**
 * 在隔离仓库执行命令并保留实际退出结果
 * @param fx 隔离夹具
 * @param command 已提取的命令
 * @param env 本步骤准确输入
 */
function run(fx: ReturnType<typeof fixture>, command: string, env: Record<string, string> = {}) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", command], {
        cwd: fx.repo, env: {...fx.env, ...env}, encoding: "utf8", timeout: 30_000,
    });
}

/**
 * 核对成功退出并返回输出
 * @param fx 隔离夹具
 * @param command 已提取的命令
 * @param env 本步骤准确输入
 */
function ok(fx: ReturnType<typeof fixture>, command: string, env: Record<string, string> = {}): string {
    const result = run(fx, command, env);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return result.stdout;
}

/**
 * 读取命令输出中的准确路径
 * @param output 实际输出
 * @param name 路径标记
 */
function marker(output: string, name: string): string {
    const line = output.split("\n").find((value) => value.startsWith(`${name}=`));
    expect(line, name).toBeDefined();
    return line!.slice(name.length + 1);
}

/**
 * 取连续 JSON 命令的最后一次回读结果
 * @param output 实际输出
 */
function last(output: string) {
    return JSON.parse(output.trim().split("\n").at(-1)!);
}

/**
 * 创建仓库及隔离状态并提供明确的免费图片
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "design-prose-"));
    const repo = join(root, "fixture");
    const state = join(root, "state");
    const env = {...process.env, HOME: join(root, "home"), PARAX_STATE_ROOT: state,
        TMPDIR: join(root, "tmp"), PARAX_ROOT: ROOT, SLUG: "fixture", PARAX_PROJECT_SLUG: "fixture"};
    const inputDir = join(state, "tmp");
    const project = join(state, "projects/fixture");
    roots.push({root, project});
    const design = join(project, "designs/sample-queue-20260910");
    const bin = join(root, "fake-bin");
    for (const path of [repo, env.HOME, env.TMPDIR, inputDir, design, bin]) {
        mkdirSync(path, {recursive: true});
    }
    writeFileSync(join(repo, "README.md"), "Sample queue fixture\n");
    const git = spawnSync("git", ["init", "-q", "-b", "main"], {cwd: repo, env, encoding: "utf8"});
    expect(git.status, git.stderr).toBe(0);
    const opened = join(root, "opened.txt");
    const systemOpener = process.platform === "darwin" ? "open" : "xdg-open";
    const opener = join(bin, process.platform === "win32" ? "opened.ts" : systemOpener);
    writeFileSync(opener, `#!/usr/bin/env bun
/**
 * @fileoverview 记录地址而不打开操作者的浏览器
 */
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(opened)}, process.argv.at(-1) + "\\n");
`, {mode: 0o755});
    if (process.platform === "win32") {
        const build = spawnSync(process.execPath, ["build", "--compile", opener, "--outfile", join(bin, "cmd.exe")], {encoding: "utf8"});
        expect(build.status, build.stderr).toBe(0);
    }
    const fx = {root, repo, project, design, inputDir, opened,
        env: {...env, PATH: `${bin}${delimiter}${process.env.PATH}`, _DESIGN_DIR: design}};
    for (const label of ["A", "B", "C"]) {
        writeFileSync(join(design, `variant-${label}.png`), Buffer.concat([PNG, Buffer.from(label)]));
    }
    return fx;
}

/**
 * 运行批准命令并核对实际图片
 * @param fx 隔离夹具
 * @param visual 生成的视觉段
 * @param label 已确认的原标签
 * @param skill 发起本次批准的入口
 */
function approve(fx: ReturnType<typeof fixture>, visual: string, label: string, skill: string) {
    const input = marker(ok(fx, block(visual, "DESIGN_APPROVAL_INPUT=$(")), "DESIGN_APPROVAL_INPUT");
    const confirmed = {approved_variant: label, feedback: "Keep the compact recovery action", screen: "Sample queue"};
    writeFileSync(input, JSON.stringify(confirmed));
    const approval = last(ok(fx, block(visual, "parax-design.ts approval write"), {DESIGN_APPROVAL_INPUT: input}));
    expect(approval).toMatchObject({...confirmed, branch: "main"});
    expect(Object.keys(approval).sort()).toEqual(["approved_variant", "branch", "date", "feedback", "screen"]);
    expect(readDesignApproval(fx.design)).toEqual(approval);
    rmSync(input);
    const image = join(fx.design, `variant-${approval.approved_variant}.png`);
    if (skill === "design-shotgun") {
        const taste = last(ok(fx, block(visual, "parax-design.ts taste approved")
            .replace("<exact approved image path>", image).replace("<confirmed reason>", "fonts: IBM Plex Sans")));
        expect(taste.profile.sessions.at(-1)).toMatchObject({action: "approved", variant: image, reason: "fonts: IBM Plex Sans"});
        expect(taste.profile.dimensions.fonts.approved[0]).toMatchObject({value: "IBM Plex Sans", approved_count: 1});
    } else {
        expect(projectRows(fx.project, "SELECT id FROM parax_designs WHERE kind = 'taste'")).toEqual([]);
    }
    expect(readFileSync(image)).toEqual(Buffer.concat([PNG, Buffer.from(label)]));
    return image;
}

afterEach(async () => {
    for (const fx of roots.splice(0)) {
        try {
            const stateFile = join(fx.project, "design.json");
            const state = readDesignDaemonState(stateFile);
            if (state) {
                await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
            }
        } finally {
            rmSync(fx.root, {recursive: true, force: true});
        }
    }
});

describe("generated design entry command consumption", () => {
    test.each([
        ["design-shotgun", "claude"], ["design-shotgun", "codex"],
        ["design-consultation", "claude"], ["design-consultation", "codex"],
    ].flatMap(([skill, host]) => ["A", "C"].map((label) => [skill, host, label])))("%s on %s consumes Board feedback, reload, %s approval and Taste", async (skill, host, label) => {
        const fx = fixture();
        const visual = product(skill!, host!);
        const labels = skill === "design-shotgun" ? ["C", "A"] : ["A", "B", "C"];
        const images = labels.map((variant) => join(fx.design, `variant-${variant}.png`));
        const env: Record<string, string> = {_DESIGN_IMAGES: images.join(",")};
        const published = ok(fx, block(visual, "--serve"), env).trim().split("\n").map((line) => JSON.parse(line));
        expect(published).toHaveLength(2);
        expect(published[0]).toEqual({outputPath: join(fx.design, "design-board.html"), variants: labels.length});
        const board = published[1];
        expect(board.sourceDir).toBe(fx.design);
        env.BOARD_ID = board.id;
        env.BOARD_URL = board.url;
        expect(JSON.parse(ok(fx, block(visual, "parax-design.ts feedback read"), env))).toBeNull();
        const ratings = Object.fromEntries(labels.map((variant) => [variant, 0]));
        const pending = {preferred: null, ratings, comments: {}, overall: "Keep compact rows", regenerated: true, regenerateAction: "more_like_C"};
        const submitted = await fetch(`${board.url}api/feedback`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(pending)});
        expect(submitted.status, await submitted.text()).toBe(200);
        expect(JSON.parse(ok(fx, block(visual, "parax-design.ts feedback read"), env))).toMatchObject({...pending, boardId: board.id});
        if (skill === "design-shotgun") {
            const rejected = last(ok(fx, block(visual, "parax-design.ts taste rejected")
                .replace("<exact rejected image path>", images[0]!).replace("<confirmed reason>", "Needs clearer recovery")));
            expect(rejected.profile.sessions).toHaveLength(1);
            expect(rejected.profile.dimensions.fonts.rejected).toEqual([]);
        }
        expect(JSON.parse(ok(fx, block(visual, 'feedback clear-pending "$_DESIGN_DIR" "$BOARD_ID"'), env))).toEqual({cleared: true});
        expect(JSON.parse(ok(fx, block(visual, 'feedback read "$_DESIGN_DIR"'), env))).toBeNull();
        const reloaded = last(ok(fx, block(visual, "parax-design.ts board reload"), env));
        expect(reloaded).toEqual({reloaded: true});
        const html = readFileSync(join(fx.design, "design-board.html"), "utf8");
        expect([...html.matchAll(/<article[^>]+data-variant="([A-H])"/g)].map((match) => match[1])).toEqual(labels);
        expect(readFileSync(fx.opened, "utf8").trim().split("\n")).toEqual([board.url]);
        const feedback = {preferred: label, ratings: {...ratings, [label!]: 5}, comments: {[label!]: "Keep recovery"}, overall: null, regenerated: false};
        expect((await fetch(`${board.url}api/feedback`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(feedback)})).status).toBe(200);
        const received = JSON.parse(ok(fx, block(visual, "parax-design.ts feedback read"), env));
        expect(received).toMatchObject({...feedback, boardId: board.id});
        approve(fx, visual, received.preferred, skill!);
        const tasteRows = () => projectRows(fx.project, "SELECT meta_json FROM parax_designs WHERE kind = 'taste'");
        const bytes = tasteRows();
        const reader = visual.match(/`(bun [^`\n]+ approval read "\$_DESIGN_DIR")`/);
        expect(reader).not.toBeNull();
        expect(JSON.parse(ok(fx, reader![1]!))).toEqual(readDesignApproval(fx.design));
        expect(tasteRows()).toEqual(bytes);
        expect(existsSync(join(fx.repo, "DESIGN.md"))).toBe(false);
    });

    test.each(["claude", "codex"])("Shotgun on %s publishes the full mockup list and stops on invalid input", (host) => {
        const fx = fixture();
        const visual = product("design-shotgun", host);
        const image = approve(fx, visual, "C", "design-shotgun");
        const existing = {screen: "Profile", path: join(fx.design, "variant-A.png"), direction: "Existing", notes: "Keep keyboard support"};
        const original = replaceApprovedMockups(BASE, {mockups: [existing]});
        const plan = seedPlan(fx.project, "fixture--main-plan-20260910-000000.md", original);
        const env: Record<string, string> = {PLAN_FILE: plan};
        const explicitRead = visual.slice(visual.indexOf("# PARAX_PLAN_CANDIDATE_LIST_END", visual.indexOf("## Optional Plan Writeback")));
        const before = JSON.parse(ok(fx, block(explicitRead, 'read-published "$PLAN_FILE")'), env));
        env.PLAN_TEMP = marker(ok(fx, block(visual, "parax-plan.ts prepare-revision"), env), "PLAN_TEMP");
        const initialReader = visual.slice(visual.indexOf("Retain the exact returned `PLAN_TEMP`"), visual.indexOf("Consume this latest"));
        const current = JSON.parse(ok(fx, block(initialReader, "parax-plan.ts read-revision"), env));
        expect(before.approvedMockups).toEqual([existing]);
        expect(current.approvedMockups).toEqual([existing]);
        const reserve = block(visual, "APPROVED_MOCKUPS_INPUT=$(");
        const first = marker(ok(fx, reserve), "APPROVED_MOCKUPS_INPUT");
        if (process.platform !== "win32") {
            expect(statSync(first).mode & 0o777).toBe(0o600);
        }
        writeFileSync(first, "saved");
        const preload = join(fx.root, "fixed-uuid.ts");
        writeFileSync(preload, `/**
 * @fileoverview 复用首次预留的文件名以触发同名冲突
 */
crypto.randomUUID = () => "${basename(first).split(".")[1]}";
`);
        const collision = run(fx, reserve, {BUN_OPTIONS: `--preload=${preload}`});
        expect(collision.status).toBe(1);
        expect(collision.stderr).toContain("EEXIST");
        env.APPROVED_MOCKUPS_INPUT = marker(ok(fx, reserve), "APPROVED_MOCKUPS_INPUT");
        expect(dirname(env.APPROVED_MOCKUPS_INPUT)).toBe(fx.inputDir);
        expect(basename(env.APPROVED_MOCKUPS_INPUT)).toMatch(/^approved-mockups\.[a-f0-9-]{36}\.json$/);
        expect(readFileSync(env.APPROVED_MOCKUPS_INPUT, "utf8")).toBe("");
        expect(readFileSync(first, "utf8")).toBe("saved");
        const failed = run(fx, `bun() { return 9; }\n${reserve}`);
        expect(failed.status).toBe(9);
        expect(failed.stdout).toBe("");
        const mockups = [existing, {screen: "Sample queue", path: image, direction: "Compact workbench", notes: "Keep keyboard recovery"}];
        writeFileSync(env.APPROVED_MOCKUPS_INPUT, JSON.stringify({mockups: [{...mockups[1], path: "../relative.png"}]}));
        const revisionBytes = readFileSync(env.PLAN_TEMP);
        expect(run(fx, block(visual, "parax-plan.ts replace-mockups"), env).status).toBe(2);
        expect(readFileSync(env.PLAN_TEMP)).toEqual(revisionBytes);
        expect(planBody(fx.project, plan)).toBe(original);
        writeFileSync(env.APPROVED_MOCKUPS_INPUT, JSON.stringify({mockups}));
        expect(last(ok(fx, block(visual, "parax-plan.ts replace-mockups"), env)).approvedMockups).toEqual(mockups);
        expect(planBody(fx.project, plan)).toBe(original);
        const saved = last(ok(fx, block(visual, "parax-plan.ts publish-revision"), env));
        expect(saved).toMatchObject({planPath: plan, approvedMockups: mockups, proposedDesign: null});
        expect(saved.body).toContain("Keep keyboard navigation.");
        expect(existsSync(join(fx.repo, "DESIGN.md"))).toBe(false);
    });

    test.each(["claude", "codex"].flatMap((host) => ["text", "visual"].map((mode) => [host, mode])))(
        "Consultation on %s previews and publishes root %s output with complete readback", (host, mode) => {
            const fx = fixture();
            const visual = product("design-consultation", host!);
            const target = join(fx.repo, "DESIGN.md");
            const check = block(visual, "parax-design.ts system check");
            expect(JSON.parse(ok(fx, check))).toEqual({status: "missing", target});
            const image = mode === "visual" ? approve(fx, visual, "A", "design-consultation") : null;
            const designRows = () => withProjectRead(fx.env.PARAX_STATE_ROOT, fx.env.PARAX_PROJECT_SLUG,
                (db, project) => db.query("SELECT kind, meta_json FROM parax_designs WHERE project_id = ? ORDER BY kind").all(project));
            const savedApprovals = designRows();
            // 免费语义输入代表用户确认的设计值，不从夹具图片推断数值
            const input = join(fx.inputDir, "system.json");
            writeFileSync(input, JSON.stringify(SYSTEM) + "\n");
            const render = block(visual, "parax-design.ts system render").replace("<managed-design-system-input.json>", input);
            const write = block(visual, "parax-design.ts system write")
                .replace("<same-managed-design-system-input.json>", input)
                .replace('DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>"', image
                    ? `DESIGN_APPROVAL_RUN_DIR="${dirname(image)}"` : "DESIGN_SYSTEM_TEXT_APPROVED=true");
            const preview = JSON.parse(ok(fx, render));
            expect(preview).toMatchObject({status: "preview", target});
            assertSystemContent(preview.content, SYSTEM, [SYSTEM.decision]);
            expect(existsSync(target)).toBe(false);
            const written = JSON.parse(ok(fx, write));
            expect(written).toMatchObject({changed: true, approvalMode: image ? "run" : "text"});
            expect(readFileSync(target, "utf8")).toBe(preview.content);
            expect(JSON.parse(ok(fx, check))).toMatchObject({status: "canonical", target, content: preview.content});
            const next = {...SYSTEM, spacing: "24px rows", decision: {...SYSTEM.decision, decision: "Increase row spacing"}};
            writeFileSync(input, JSON.stringify(next) + "\n");
            const revised = JSON.parse(ok(fx, render));
            assertSystemContent(revised.content, next, [SYSTEM.decision, next.decision]);
            expect(readFileSync(target, "utf8")).toBe(preview.content);
            expect(designRows()).toEqual(savedApprovals);
            ok(fx, write);
            expect(readFileSync(target, "utf8")).toBe(revised.content);
            const published = JSON.parse(ok(fx, check));
            expect(published).toMatchObject({status: "canonical", target, content: revised.content});
            expect(designRows()).toEqual(savedApprovals);
        },
    );

    test.each(["claude", "codex"].flatMap((host) => ["text", "visual"].map((mode) => [host, mode])))(
        "Consultation on %s publishes only the selected Plan in %s mode after strict readback", (host, mode) => {
            const fx = fixture();
            const visual = product("design-consultation", host!);
            const intake = readFileSync(host === "codex" ? codexSkillPath("design-consultation")
                : join(ROOT, "skills/design-consultation/sections/intake-and-system.md"), "utf8");
            const image = mode === "visual" ? approve(fx, visual, "B", "design-consultation") : null;
            const priorDecisions = [
                {...SYSTEM.decision, date: "2026-09-08", decision: "Keep keyboard-first navigation"},
                {...SYSTEM.decision, date: "2026-09-09", decision: "Keep manual entry available"},
            ];
            const first = renderDesignSystemInput({...SYSTEM, decision: priorDecisions[0]!});
            const existingSystem = renderDesignSystemInput({...SYSTEM, decision: priorDecisions[1]!}, first);
            const oldDirection = `Existing reference: ${join(fx.design, "variant-A.png")}\nKeep keyboard recovery.`;
            let original = replaceApprovedDesignDirection(replaceProposedDesign(BASE, existingSystem.content), oldDirection);
            original = replaceFailureModes(original, [{
                codePath: "src/queue.ts", failure: "Connection interrupted", rescued: "yes",
                rescueAction: "Keep the selected row", userSees: "Reconnect action", test: "Covered", logged: "yes",
            }]);
            original = replaceApprovedMockups(original, {mockups: [{
                screen: "Queue", path: join(fx.design, "variant-A.png"),
                direction: "Existing direction", notes: "Keep keyboard recovery",
            }]});
            const plan = seedPlan(fx.project, "fixture--main-plan-20260910-000000.md", original);
            const reader = intake.match(/`(bun [^`\n]+ read-published "<exact-plan-ref>")`/);
            expect(reader).not.toBeNull();
            const before = JSON.parse(ok(fx, reader![1]!.replace("<exact-plan-ref>", "$PLAN_FILE"), {PLAN_FILE: plan}));
            expect(before.planPath).toBe(plan);
            assertSystemContent(before.proposedDesign, SYSTEM, priorDecisions);
            const retained = parseDesignSystem(before.proposedDesign);
            const confirmedSystem = {...SYSTEM, spacing: `${retained.sections.get("Spacing")}\nUse 24px rows on touch screens.`};
            const input = join(fx.inputDir, "proposal.json");
            const env = {PLAN_FILE: before.planPath, PLAN_TEMP: marker(ok(fx, block(visual, "parax-plan.ts prepare-revision"),
                {PLAN_FILE: before.planPath}), "PLAN_TEMP"), DESIGN_PROPOSAL_INPUT: input};
            const proposalBlock = block(visual, "parax-plan.ts replace-design-proposal");
            const readRevision = block(visual, "parax-plan.ts read-revision");
            const revisionBytes = readFileSync(env.PLAN_TEMP);
            const {motion: _motion, ...incomplete} = confirmedSystem;
            writeFileSync(input, JSON.stringify(incomplete) + "\n");
            expect(run(fx, proposalBlock, env).status).toBe(2);
            expect(readFileSync(env.PLAN_TEMP)).toEqual(revisionBytes);
            expect(planBody(fx.project, plan)).toBe(original);
            writeFileSync(input, JSON.stringify(confirmedSystem) + "\n");
            ok(fx, proposalBlock, env);
            let expectedDirection = before.approvedDesignDirection;
            if (image) {
                const direction = join(fx.inputDir, "direction.txt");
                const retainedConstraints = before.approvedDesignDirection.split("\n").slice(1).join("\n").trim();
                const confirmed = `${dirname(image)}\n${image}\n${retainedConstraints}\nIBM Plex Sans; #006D77; 24px touch rows; keep the compact recovery action.`;
                writeFileSync(direction, confirmed);
                ok(fx, block(visual, "parax-plan.ts replace-design-direction"), {...env, DESIGN_DIRECTION_INPUT: direction});
                expectedDirection = confirmed + "\n";
            }
            const staged = JSON.parse(ok(fx, readRevision, env));
            assertSystemContent(staged.proposedDesign, confirmedSystem, [...priorDecisions, confirmedSystem.decision]);
            expect(staged.approvedDesignDirection).toBe(expectedDirection);
            expect(planBody(fx.project, plan)).toBe(original);
            const published = last(ok(fx, block(visual, "parax-plan.ts publish-revision"), env));
            expect(published).toMatchObject({planPath: before.planPath, proposedDesign: staged.proposedDesign,
                approvedDesignDirection: staged.approvedDesignDirection});
            expect({...published, body: before.body, proposedDesign: before.proposedDesign,
                approvedDesignDirection: before.approvedDesignDirection}).toEqual(before);
            expect(published.body.includes(`## Proposed DESIGN.md\n\n~~~~markdown\n${published.proposedDesign}~~~~`)).toBe(true);
            expect(published.body).toContain("Keep keyboard navigation.");
            expect(existsSync(join(fx.repo, "DESIGN.md"))).toBe(false);
            if (!image) {
                expect(projectRows(fx.project, "SELECT id FROM parax_designs WHERE kind = 'taste'")).toEqual([]);
                expect(projectRows(fx.project, "SELECT id FROM parax_designs WHERE kind = 'approval'")).toEqual([]);
            }
        },
    );
});
