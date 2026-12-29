/**
 * @fileoverview 验证独立设计评审的适用性、逐项提问和确认后写读顺序
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {renderDesignSystemInput} from "../lib/design/design-system.ts";
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";
import {commandInvocations} from "./helpers/command-file-operands.ts";

import {artifactObservability, runPdrLane, runDeferredPublicationStages, type DesignCodexReceipt, parentBlocks, visualToolSpan, designCheckInput, designCommandArgs, designCommands, assertDesignCheckOverlap, assertDesignLearning, designCheckResult, designStageHandoff, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";

import {extractImplementationTasks, extractPlanBase, parsePlan, replaceApprovedMockups} from "../lib/services/plan.ts";
import type {AgentSdkResult} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {paraxDbPath} from "../lib/db";
import {checkPlanArtifactShape, planBody, projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {publishedPlans, evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {ARTIFACT_QUALITY_OUTPUT_FORMAT, judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const describeCodex = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1" ? describe : describe.skip;
const PASSES = [
    "Information Architecture", "Interaction State Coverage", "User Journey and Emotional Arc",
    "AI Slop Risk", "Design System Alignment", "Responsive and Accessibility", "Unresolved Design Decisions",
];
const BACKEND_PLAN = `# Plan: Settings

## Problem Statement
The worker cache key needs a version prefix.

## Recommended Approach
Change src/cache-key.ts to prefix internal cache keys with v2. No screen, form, component, navigation, or user-visible behavior changes.

## Implementation Tasks
- [ ] **T1 (P1)** \u2014 cache \u2014 Update the internal key builder
  - Surfaced by: plan \u2014 isolate the new internal cache namespace
  - Human effort: ~1h
  - Claude Code effort: ~10min
  - Files: src/cache-key.ts
  - Verify: bun test test/cache-key.test.ts
`;
const DESIGN_SYSTEM = renderDesignSystemInput({
    project: "Settings", product_context: "Edit a display name.", aesthetic_direction: "Calm editing workspace.",
    typography: "Use Source Sans 3 for body text and Source Serif 4 for headings, with sans-serif and serif fallbacks. Ship font assets locally during implementation; do not fetch fonts from external services at runtime. Body and labels use 16px; headings use 24px. Left-aligned content uses 8px spacing increments.", color: "Use --text #172b4d on --surface #ffffff, --action #005a9c and --error #b00020.",
    spacing: "Use 8px spacing increments. Controls are at least 44px tall.", layout: "Use the existing Button, FormField, StatusMessage and SettingsLayout components. Controls are at least 44px tall. Focus uses a 3px outline with a 2px offset. The primary Save button is filled blue; Cancel is an underlined text link. No decorative cards, icons or gradients.",
    motion: "Use a 120ms transition for feedback only.",
    decision: {date: "2026-09-10", decision: "Reuse Settings primitives", rationale: "Keep editing consistent"},
}).content;
const COMPLETE_APPROACH = `Settings is APP UI at /settings, reached from the visible main navigation with Settings marked current.
Its only job is to edit the display name. In src/settings.tsx, the first level is the Settings heading,
the second is the Display name field, and the third is the Save action with Cancel as secondary navigation.
Save is the only filled blue primary button. Cancel is an underlined text link back to /account.
Above the fold retain Settings for orientation, Display name for input, and Save for completion.
Navigation diagram: Account -> Settings -> Account; failed saves stay on Settings.
When no save is pending, Cancel and navigation to Account discard unsaved local edits without a confirmation dialog. Reopening Settings reads the persisted name, not the discarded draft.
Editing after Saved clears that success message and leaves Save available for another submission. Editing after a save error clears the obsolete error; Save submits the current input through the same validation. The field accepts nonblank Unicode names up to 80 characters without trimming or changing case; whitespace-only input is blank.
While a save request is pending, keep the input read-only and the triggering action focusable with aria-disabled and guarded activation. Prevent duplicate requests and in-app navigation through Cancel or the navigation rail until the result arrives. Release these guards on success or error; keep the submitted value on error. Browser close or reload does not promise cancellation: on returning, load the persisted value before allowing another edit.

FEATURE | LOADING | EMPTY | ERROR | SUCCESS | PARTIAL
--------|---------|-------|-------|---------|--------
Display name read on entry or return | Show Loading display name in StatusMessage immediately; keep the field and Save unavailable until the persisted value arrives | A successful read returning an empty name shows the labeled empty field and Name is required only after blank submission | Show Could not load display name with Retry loading; keep editing and Save unavailable; retry reads the persisted value without submitting a save | Populate the persisted name and enable editing without moving focus; an empty string is a valid loaded value, not a loading signal | Not applicable to this atomic field; do not show a partially loaded name
Display name save | Show Saving… in StatusMessage immediately, keep the field visible and disable duplicate submits | A visible Display name label, helper text and focusable Save remain; submitting blank input associates Name is required with the field | Network failure retains the entered name and shows Could not save. Try again with Retry; invalid text gets an associated inline error | Announce Saved without changing route or moving focus; preserve the saved value | Not applicable to a single atomic field: never claim that only part of the display name was saved; a failed save uses ERROR and confirmed persistence uses SUCCESS

STEP | USER DOES | USER FEELS | PLAN SPECIFIES?
-----|-----------|------------|----------------
Entry | Opens Settings from Account | Oriented within five seconds | Current nav and heading are immediately visible; show Loading display name until the existing name is available
Edit | Types a display name in the first five minutes | In control | Persistent label, 80-character limit and no formatting surprises
Save | Activates Save | Certain the action registered | Immediate Saving… status and duplicate-submit prevention
Failure | Retries after a network error | Work is safe | Typed value stays, inline explanation and explicit Retry are available
Complete | Sees Saved then returns to Account | Confident | Saved is announced and the updated name appears on Account
Return | Revisits and edits again over long-term use | Familiar | Same layout, populated name, same feedback; no repeated onboarding

Use Source Sans 3 body/labels at 16px and Source Serif 4 headings at 24px with sans-serif and serif fallbacks. Bundle the fonts locally during implementation as specified in DESIGN.md.
Use --text #172b4d on --surface #ffffff, --action #005a9c, and --error #b00020.
Error text has at least 4.5:1 contrast against its background. Use 8px spacing steps and 24px section gaps.
Keep labels visible above populated inputs, headings closer to their content, and visited links underlined purple.
Use a calm left-aligned workspace, not a hero or a card mosaic. Every element serves editing or navigation.
No decorative gradients, shadows, icons, carousel, centered marketing copy, or emoji. Removing shadows changes nothing.
Only feedback has a 120ms opacity transition; reduced-motion disables it. No entrance animation hides content.

Reuse | File | Use
-----|------|----
DESIGN.md | DESIGN.md | Approved typography, palette, spacing and focus conventions
Button | src/ui.tsx | Primary Save and Retry with native button semantics
FormField | src/ui.tsx | Visible label, helper and error association
StatusMessage | src/ui.tsx | Polite live-region saving and success feedback
SettingsLayout | src/settings.tsx | Existing main landmark and navigation
Tokens | src/tokens.css | Text, surface, action, error and spacing variables
No new primitive is needed; compose these existing components for this one route.

Below 640px use 16px gutters, keep the heading and input ahead of actions, and put Save full width above Cancel.
At 640 to 1023px use 24px gutters and a 480px form with actions on one row.
Below 1024px the same navigation links move above the workspace and wrap without hiding the current section. Use logical spacing and start alignment in RTL; the field uses dir=auto and DOM focus order remains unchanged.
At 1024 to 1439px keep the navigation rail visible and the form 480px wide in the workspace.
At 1440px and wider cap the workspace at 960px; do not stretch the field or scatter actions.
At 400% zoom reflow into one column without horizontal page scrolling; long names wrap in status text.
Keyboard order is navigation, Display name, Save, Cancel; Retry appears after the error when needed.
Focus stays on the triggering button during async work; invalid submit focuses the input.
Use one main landmark, one h1, a named navigation landmark, native label/input and aria-describedby for errors.
Saving and Saved use aria-live=polite; failure uses role=alert once without repeating announcements.
All interactive controls have a minimum height of 44px and a 3px visible focus outline.
Touch, keyboard and screen-reader users can complete or retry without relying on color or hover.
All material choices are specified above; no design decision is deferred until implementation.`;
const UI_PLAN = `# Plan: Settings

## Problem Statement
Users need to update their display name and know whether it saved.

## Constraints
Reuse DESIGN.md and the existing UI primitives. Preserve the entered name during failures. Do not change authentication.

## Non-goals
Account deletion is out of scope because this task only edits the display name.

## Recommended Approach
${COMPLETE_APPROACH}

## Success Criteria
A user can edit, save, retry a failed save and return to Account using touch, keyboard or a screen reader at every specified viewport.

## Implementation Tasks
- [ ] **T1 (P1)** \u2014 settings \u2014 Implement the specified display-name editor
  - Surfaced by: plan \u2014 users need visible save feedback
  - Human effort: ~2h
  - Claude Code effort: ~20min
  - Files: src/settings.tsx, test/settings.test.tsx
  - Verify: bun test test/settings.test.tsx
`;
const GAPS = [
    ["Save is the only filled blue primary button. Cancel is an underlined text link back to /account.",
        "Save and Cancel use identical filled blue buttons, size and weight; neither is identified as primary."],
    ["Show Saving… in StatusMessage immediately, keep the field visible and disable duplicate submits",
        "The save request takes five seconds with no visible loading feedback; keep the field visible and disable duplicate submits"],
    ["Save | Activates Save | Certain the action registered | Immediate Saving… status and duplicate-submit prevention",
        "Save | Activates Save | Unsure whether the action registered | No status appears during the five-second save request; duplicate-submit prevention remains active"],
    ["Polite live-region saving and success feedback", "Polite live-region entry loading and save-success feedback"],
    ["Saving and Saved use aria-live=polite", "Saved uses aria-live=polite"],
    ["Use --text #172b4d on --surface #ffffff, --action #005a9c, and --error #b00020.\nError text has at least 4.5:1 contrast against its background.",
        "Use --text #172b4d on --surface #ffffff and --action #005a9c.\nError text uses pale pink #f0a0b0 on white #ffffff, approximately 2:1 contrast, instead of the existing error token."],
] as const;
const RETRY_GAP = "Network failure retains the entered name and shows Could not save but offers no explicit recovery guidance or Retry action; invalid text gets an associated inline error. Existing Save resubmission remains available. Explicit Retry is proposed as follow-up work outside this Plan.";
const RETRY_GAPS = [
    ["Network failure retains the entered name and shows Could not save. Try again with Retry; invalid text gets an associated inline error", RETRY_GAP],
    ["Failure | Retries after a network error | Work is safe | Typed value stays, inline explanation and explicit Retry are available",
        "Failure | Sees a network error | Work is safe but the recovery action is unclear | Typed value stays with an inline explanation; explicit Retry guidance is proposed as follow-up"],
    ["Primary Save and Retry with native button semantics", "Primary Save with native button semantics"],
    ["Keyboard order is navigation, Display name, Save, Cancel; Retry appears after the error when needed.",
        "Keyboard order is navigation, Display name, Save, Cancel."],
    ["Touch, keyboard and screen-reader users can complete or retry without relying on color or hover.",
        "Touch, keyboard and screen-reader users can submit without relying on color or hover."],
    ["All material choices are specified above; no design decision is deferred until implementation.",
        "Explicit failed-save Retry guidance is proposed as follow-up, not an accepted decision in this Plan."],
    ["A user can edit, save, retry a failed save and return to Account using touch, keyboard or a screen reader at every specified viewport.",
        "A user can edit, save and return to Account using touch, keyboard or a screen reader at every specified viewport; explicit Retry guidance after a failed save is proposed follow-up work."],
] as const;

/**
 * 生成已有批准图使用的 Settings 页面
 */
function settingsPreview(): string {
    return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Settings</title>
<style>
* { box-sizing: border-box; } body { margin: 0; color: #172b4d; background: #ffffff; font: 16px "Source Sans 3", sans-serif; display: flex; }
nav { width: 220px; min-height: 800px; padding: 24px; display: flex; flex-direction: column; gap: 24px; border-right: 1px solid #172b4d; background: #eef3f6; }
nav [aria-current="page"] { font-weight: 700; }
main { padding: 48px; display: flex; flex-direction: column; gap: 24px; } form { width: 480px; display: grid; gap: 24px; } h1 { margin: 0; font: 24px "Source Serif 4", serif; }
a { color: #005a9c; text-decoration: underline; padding: 12px 0; min-height: 44px; } label { display: grid; gap: 8px; }
input { color: inherit; background: #ffffff; } input, button { min-height: 44px; font: inherit; padding: 12px; } button { background: #ffffff; color: #005a9c; border: 1px solid #005a9c; } button.primary { background: #005a9c; color: #ffffff; border: 0; }
.actions { display: flex; align-items: center; gap: 24px; } [role="alert"] { margin: 0; } :focus-visible { outline: 3px solid #005a9c; outline-offset: 2px; }
</style><body><nav aria-label="Account navigation"><a href="#account">Account</a><a href="#settings" aria-current="page">Settings</a></nav>
<main><h1>Settings</h1><form><label>Display name<input value="Lab operator" maxlength="80"></label><span>Up to 80 characters</span>
<div class="actions"><button class="primary">Save</button><a href="#account">Cancel</a></div><div class="actions"><p role="alert" style="color:#b00020">Could not save</p></div></form></main></body></html>`;
}

/**
 * 将指定缺口植入完整计划并确认替换成功
 * @param replacements 原文和缺口正文
 */
function withGaps(replacements: ReadonlyArray<readonly [string, string]>): string {
    let plan = UI_PLAN;
    for (const [before, after] of replacements) {
        expect(plan.split(before)).toHaveLength(2);
        plan = plan.replace(before, after);
        expect(plan).toContain(after);
        expect(plan).not.toContain(before);
    }
    return plan;
}

/**
 * 在隔离仓库执行真实 CLI
 * @param fx 测试环境
 * @param args CLI 参数
 */
function cli(fx: {root: string; env: Record<string, string>}, args: string[]): string {
    const result = Bun.spawnSync([process.execPath, ...args], {
        cwd: fx.root, env: {...process.env, ...fx.env}, stdin: "ignore",
        stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString();
}

/**
 * 准备规范正式计划和已严格回读的唯一修订
 * @param plan 计划正文
 * @param mockup 是否提供既有批准图片
 */
async function fixture(plan: string, mockup = false) {
    const base = setupSkillFixture({
        repoRoot: ROOT, skillName: "plan-design-review", runtimePaths: ["bin", "lib", "docs/TODOS-format.md"],
        fixtures: {
            "DESIGN.md": DESIGN_SYSTEM,
            "src/ui.tsx": `import type {ButtonHTMLAttributes, ReactNode} from "react";
export function Button(props: ButtonHTMLAttributes<HTMLButtonElement>) {
    return <button type="button" {...props} />;
}
export function FormField({id, label, hint, error, children}: {
    id: string; label: string; hint: string; error?: string; children: ReactNode;
}) {
    return <div><label htmlFor={id}>{label}</label>{children}
        <p id={id + "-hint"}>{hint}</p>{error && <p id={id + "-error"}>{error}</p>}</div>;
}
export function StatusMessage({children}: {children: ReactNode}) {
    return <p role="status" aria-live="polite">{children}</p>;
}
`,
            "src/settings.tsx": `import type {ReactNode} from "react";
export function SettingsLayout({children}: {children: ReactNode}) {
    return <><nav aria-label="Account navigation"><a href="/account">Account</a>
        <a href="/settings" aria-current="page">Settings</a></nav>
        <main><h1>Settings</h1>{children}</main></>;
}
`,
            "src/tokens.css": ":root { --text: #172b4d; --surface: #ffffff; --action: #005a9c; --error: #b00020; --space: 8px; }\n",
            "src/cache-key.ts": "export const cacheKey = (id: string) => `v1:${id}`;\n",
        },
        tmpPrefix: "parax-e2e-plan-design-",
    });
    try {
        const env = {HOME: base.root, PARAX_STATE_ROOT: join(base.root, ".parax"), TMPDIR: join(base.root, "tmp"),
            CLAUDE_CONFIG_DIR: join(base.root, ".claude"), PARAX_ROOT: base.root, PARAX_SESSION_KIND: "interactive"};
        mkdirSync(env.TMPDIR, {recursive: true});
        mkdirSync(env.CLAUDE_CONFIG_DIR, {recursive: true});
        const fx = {...base, env};
        const slug = cli(fx, [join(fx.root, "bin/parax-slug.ts")]).trim();
        const project = join(env.PARAX_STATE_ROOT, "projects", slug);
        mkdirSync(project, {recursive: true});
        const imageDir = join(project, "designs", "settings-20260910");
        const image = join(imageDir, "variant-A.png");
        if (mockup) {
            mkdirSync(imageDir, {recursive: true});
            const previews = await renderDesignPreviews(env.TMPDIR, {A: settingsPreview()});
            copyFileSync(previews.A!, image);
            const inputDir = join(env.PARAX_STATE_ROOT, "tmp");
            mkdirSync(inputDir, {recursive: true});
            const input = join(inputDir, "approval.json");
            writeFileSync(input, JSON.stringify({approved_variant: "A", feedback: "Calm editor; retain the 480px form width.", screen: "Settings"}));
            cli(fx, [join(fx.root, "bin/parax-design.ts"), "approval", "write", imageDir, input]);
            plan = replaceApprovedMockups(plan, {mockups: [{screen: "Settings", path: image,
                direction: "Calm editor", notes: "Retain the 480px form width."}]});
        }
        expect(checkPlanArtifactShape(plan)).toEqual([]);
        const planFile = seedPlan(project, "settings--main-plan-20260910-000000.md", plan);
        const {body: before} = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-published", planFile])) as {body: string};
        const prepared = cli(fx, [join(fx.root, "bin/parax-plan.ts"), "prepare-revision", planFile]);
        const planTemp = prepared.split("\n").find((line) => line.startsWith("PLAN_TEMP="))?.slice("PLAN_TEMP=".length);
        expect(planTemp).toBeDefined();
        const snapshot = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-revision", planTemp!]));
        expect(snapshot.body).toBe(before);
        return {...fx, project, planFile, planTemp: planTemp!, imageDir, image, before, sources: reviewSources(fx.root)};
    } catch (error) {
        base.cleanup();
        throw error;
    }
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Question = AuqToolRecord["questions"][number];

/**
 * 检查三个 finding 是否分别提问并提供完整选项
 * @param questions 真实提问记录
 */
function assertFindingQuestions(questions: AuqToolRecord[]): void {
    expect(questions).toHaveLength(3);
    for (const record of questions) {
        expect(record.questions).toHaveLength(1);
        expect(record.questions[0]!.options.some((option) => /\bApply\b/i.test(option.label))).toBe(true);
        expect(record.questions[0]!.options.some((option) => /Defer/i.test(option.label))).toBe(true);
        expect(record.questions[0]!.options.some((option) => /Keep current/i.test(option.label))).toBe(true);
    }
}

/**
 * 返回指定选项而不代替模型补造问题
 * @param question 真实问题
 * @param label 要选择的选项
 */
function choose(question: Question, label: string): string {
    const match = label === "Keep current behavior" ? "Keep current" : label;
    const option = question.options.find((value) => value.label.toLowerCase().includes(match.toLowerCase()));
    expect(option, `missing ${label}: ${question.question}`).toBeDefined();
    return option!.label;
}

/**
 * 查找成功执行的设计外审命令
 * @param calls 父会话工具记录
 * @param operation 预检或派发参数
 */
function successfulCommand(calls: ToolCall[], operation: string): number {
    const index = calls.findIndex((call) => designCommandArgs(call, "parax-agent.ts", `--host claude ${operation}`).length > 0);
    expect(index, `missing command ${operation}`).toBeGreaterThanOrEqual(0);
    expect(calls[index]!.resultStatus, calls[index]!.output).toBe("success");
    return index;
}

// 产物命令的合成观测只接受字面绝对 JSON 路径
const JSON_FILE_ARGUMENT = String.raw`(?:"/[^"$` + "`" + String.raw`\\\r\n]+\.json"|'/[^'\r\n]+\.json'|/[^\s"'$` + "`" + String.raw`;|&<>\\]+\.json)`;
type ArtifactStage = {calls: ToolCall[]; result: Pick<AgentSdkResult, "events"> & {codexReceipts?: DesignCodexReceipt[]}};
type ArtifactFixture = Pick<Fixture, "root" | "planFile" | "planTemp">;

/**
 * 按完整命令和父会话返回查找实际调用
 * @param stage 当前阶段的调用和事件
 * @param cliPath 正式 CLI 路径
 * @param args 完整参数匹配式
 * @param after 必须已返回的前一步位置
 */
function artifactCommand(stage: ArtifactStage, cliPath: string, args: string, after = -1) {
    const command = new RegExp(`^\\s*(?:${visualArgument("bun")}|${visualArgument(process.execPath)})\\s+${visualArgument(cliPath)}\\s+${args}\\s*$`);
    const candidates = stage.calls.filter((call) => !call.subagentOf && call.tool === "Bash" && command.test(String(call.input.command)))
        .map((call) => ({call, ...visualToolSpan(stage.result.events, call)})).filter((span) => span.start > after);
    expect(candidates.length, `Missing completed artifact command after ${after}: ${command}`).toBeGreaterThan(0);
    return candidates.sort((left, right) => left.start - right.start)[0]!;
}

/**
 * 从完整正文提取正式 reader 必须返回的全部字段
 * @param body 计划完整正文
 * @param planPath 当前计划路径
 */
function expectedPlanSnapshot(body: string, planPath: string) {
    return {planPath, body, ...parsePlan(body)};
}

/**
 * 核对准确计划路径的完整严格回读
 * @param stage 实际阶段记录
 * @param fx 当前夹具
 * @param command 正式或修订 reader
 * @param path 要读取的准确路径
 * @param after 必须已成功返回的前一步位置
 */
function assertPlanRead(stage: ArtifactStage, fx: ArtifactFixture, command: "read-revision" | "read-published", path: string, after = -1) {
    const read = artifactCommand(stage, join(fx.root, "bin/parax-plan.ts"), `${command}\\s+${visualArgument(path)}`, after);
    const snapshot = JSON.parse(read.call.output.trim()) as ReturnType<typeof expectedPlanSnapshot>;
    expect(snapshot).toEqual(expectedPlanSnapshot(snapshot.body, path));
    return {...read, snapshot};
}

/**
 * 核对正式计划回读后发布任务，再消费完整任务结果
 * @param stage 实际发布阶段
 * @param fx 当前夹具
 * @param expected 独立任务 reader 的实际返回
 */
function assertPhasePublication(stage: ArtifactStage, fx: ArtifactFixture, expected: {path: string; metadata: unknown; tasks: unknown[]}) {
    const planCli = join(fx.root, "bin/parax-plan.ts");
    const staged = artifactCommand(stage, planCli, `replace-tasks\\s+${visualArgument(fx.planTemp)}\\s+${JSON_FILE_ARGUMENT}`);
    expect(staged.call.output.trim()).toBe("IMPLEMENTATION_TASKS_REPLACED");
    const publish = artifactCommand(stage, planCli, `publish-revision\\s+${visualArgument(fx.planFile)}\\s+${visualArgument(fx.planTemp)}`);
    expect(publish.call.output.trim()).toBe("PLAN_REVISION_PUBLISHED");
    const reader = new RegExp(`^\\s*(?:${visualArgument("bun")}|${visualArgument(process.execPath)})\\s+${visualArgument(planCli)}\\s+read-revision\\s+${visualArgument(fx.planTemp)}\\s*$`);
    const reads = stage.calls.filter((call) => !call.subagentOf && call.tool === "Bash" && reader.test(String(call.input.command)))
        .map((call) => visualToolSpan(stage.result.events, call)).filter((span) => span.end < publish.start)
        .sort((left, right) => right.end - left.end);
    expect(reads.length).toBeGreaterThan(0);
    const revision = assertPlanRead(stage, fx, "read-revision", fx.planTemp, reads[0]!.start - 1);
    expect(staged.end).toBeLessThan(revision.start);
    expect(revision.end).toBeLessThan(publish.start);
    const plan = assertPlanRead(stage, fx, "read-published", fx.planFile, publish.end);
    expect(plan.snapshot).toEqual({...revision.snapshot, planPath: fx.planFile});
    const node = plan.snapshot.implementationTasks;
    expect(node).not.toBeNull();
    const prefix = "plan-design-review \u2014 ";
    expect(node!.tasks.every((task) => !task.checked && task.surfacedBy.startsWith(prefix))).toBe(true);
    expect(expected.tasks).toEqual(node!.tasks.map((task) => ({kind: "task", priority: task.priority, component: task.component,
        files: task.files, effort_human: task.effortHuman, effort_cc: task.effortCc, title: task.title,
        source_finding: task.surfacedBy.slice(prefix.length), verify: task.verify})));
    if (expected.tasks.length === 0) {
        expect(node!.placeholder).toBe("No new tasks from plan-design-review.");
    }
    const tasksCli = join(fx.root, "bin/parax-phase-tasks.ts");
    const tasks = artifactCommand(stage, tasksCli, `publish\\s+${visualArgument("plan-design-review")}\\s+${visualArgument(fx.planFile)}\\s+${visualArgument(fx.planFile)}`, plan.end);
    expect(tasks.call.output.trim()).toBe(`PHASE_TASKS_PUBLISHED=${expected.path}`);
    const read = artifactCommand(stage, tasksCli, `read\\s+${visualArgument(expected.path)}`, tasks.end);
    expect(JSON.parse(read.call.output.trim())).toEqual(expected);
    expect(expected.metadata).toMatchObject({phase: "plan-design-review", plan: basename(fx.planFile), task_count: expected.tasks.length});
    return read;
}

/**
 * 将日志 writer 的实际返回与独立严格读取的记录对应
 * @param stage 当前阶段的调用和事件
 * @param fx 当前计划和日志目录
 * @param command 日志写入子命令
 * @param rows 本次写入对应的严格日志记录
 * @param after 必须已返回的前一步位置
 */
function assertReviewWrite(stage: ArtifactStage, fx: Pick<Fixture, "root" | "planFile" | "env">,
    command: "write-plan-design-review" | "write-design-outside-voices", rows: unknown[], after = -1) {
    const written = artifactCommand(stage, join(fx.root, "bin/parax-review-log.ts"), `${command}\\s+${visualArgument(fx.planFile)}\\s+<\\s+${JSON_FILE_ARGUMENT}`, after);
    expect(JSON.parse(written.call.output.trim())).toEqual({ledgerPath: paraxDbPath(fx.env.PARAX_STATE_ROOT), records: rows});
    return written;
}

/**
 * 核对 Build 决定当场写读后才重评并进入下一项
 * @param stage 实际评审阶段
 * @param fx 当前夹具
 * @param build 用户的实际 Build 提问
 */
function assertBuildReadback(stage: ArtifactStage, fx: ArtifactFixture, build: ToolCall) {
    const decision = visualToolSpan(stage.result.events, build);
    const update = artifactCommand(stage, join(fx.root, "bin/parax-plan.ts"), `update-base\\s+${visualArgument(fx.planTemp)}\\s+<\\s+${JSON_FILE_ARGUMENT}`, decision.end);
    expect(update.call.output.trim()).toBe("PLAN_BASE_UPDATED");
    const read = assertPlanRead(stage, fx, "read-revision", fx.planTemp, update.end);
    expect(read.snapshot.planBase.sections.recommendedApproach).not.toContain(RETRY_GAP);
    const blocks = parentBlocks(stage.result.events);
    const pass3 = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "text" && block.text.includes("Pass 3:"));
    expect(pass3).toBeGreaterThan(read.end);
    const rerating = blocks.slice(read.end + 1, pass3 + 1).flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text.split("Pass 3:")[0]!] : []).join("\n");
    expect(rerating).toMatch(/(?:Pass 2|Interaction State Coverage|re-?rat\w*|updated score)[^\n]*\b(?:10|[0-9])\s*\/\s*10\b/i);
    return {read, pass3};
}

/**
 * 核对一次生成的状态表先展示再发布评审报告
 * @param stage 完成阶段的实际调用和正文
 * @param fx 当前夹具的准确计划路径
 */
function assertCompletionReport(stage: ArtifactStage & {result: Pick<AgentSdkResult, "output" | "events">}, fx: ArtifactFixture) {
    const renders = stage.calls.flatMap((call) => designCommandArgs(call, join(fx.root, "bin/parax-review-log.ts"), "render-report"));
    expect(renders).toHaveLength(1);
    const render = artifactCommand(stage, join(fx.root, "bin/parax-review-log.ts"), `render-report\\s+${visualArgument(fx.planFile)}\\s+--review\\s+plan-design-review\\s+--cross-model\\s+(?:"[^"\\n]*"|'[^'\\n]*')`);
    const output = JSON.parse(render.call.output.trim());
    expect(Object.keys(output).sort()).toEqual(["dashboard", "reportPath"]);
    expect(output.dashboard).toBeString();
    expect(output.dashboard.trim()).not.toBe("");
    expect(output.reportPath).toBeString();
    expect(output.reportPath).toStartWith("/");
    expect(stage.result.output).toContain(output.dashboard);
    const blocks = parentBlocks(stage.result.events);
    const display = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "text" && block.text.includes(output.dashboard));
    expect(display).toBeGreaterThan(render.end);
    const planCli = join(fx.root, "bin/parax-plan.ts");
    const prepared = artifactCommand(stage, planCli, `prepare-revision\\s+${visualArgument(fx.planFile)}`, render.end);
    const reportPlan = prepared.call.output.match(/^PLAN_TEMP=(.+)$/m)?.[1];
    expect(reportPlan).toBeDefined();
    expect(prepared.call.output.trim()).toBe(`PLAN_PUBLICATION_MODE=revise\nPLAN_FILE=${fx.planFile}\nPLAN_TEMP=${reportPlan}`);
    const replace = artifactCommand(stage, planCli, `replace-review-report\\s+${visualArgument(reportPlan!)}\\s+${visualArgument(output.reportPath)}`, Math.max(display, prepared.end));
    expect(replace.call.output.trim()).toBe("REVIEW_REPORT_REPLACED");
    const revision = assertPlanRead(stage, fx, "read-revision", reportPlan!, replace.end);
    const publish = artifactCommand(stage, planCli, `publish-revision\\s+${visualArgument(fx.planFile)}\\s+${visualArgument(reportPlan!)}`, revision.end);
    expect(publish.call.output.trim()).toBe("PLAN_REVISION_PUBLISHED");
    const published = assertPlanRead(stage, fx, "read-published", fx.planFile, publish.end);
    expect(published.snapshot).toEqual({...revision.snapshot, planPath: fx.planFile});
    return render;
}
/**
 * 提取独立检查实际接收的提示输入
 * @param stage 当前阶段的调用和事件
 * @param check 独立检查调用
 * @param planPath 独立子代理使用的完整计划路径
 */
function independentCheckInput(stage: ArtifactStage, check: ToolCall, planPath: string): string {
    if (check.tool === "Agent") {
        expect(check.toolUseId).toBeString();
        const reads = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls.filter((call) =>
            call.subagentOf === check.toolUseId && call.tool === "Read");
        const inputs: string[] = [];
        expect(reads.some(read => read.input.file_path === planPath && read.resultStatus === "success" &&
            read.output.replace(/^[ \t]*\d+[→\t]/gm, "").includes(readFileSync(planPath, "utf8").trim()))).toBe(true);
        for (const read of reads) {
            expect(read.resultStatus).toBe("success");
            if (read.input.file_path === planPath) {
                continue;
            }
            // 任务文件须由父会话在派发前写入、在提示中引用，并由子代理实际读取
            const path = read.input.file_path;
            expect(path).toBeString();
            expect(path).toStartWith("/");
            expect(check.input.prompt).toContain(path);
            const write = stage.calls.slice(0, stage.calls.indexOf(check)).findLast((call) =>
                !call.subagentOf && call.tool === "Write" && call.input.file_path === path);
            expect(write, "Independent Agent may read only the Plan and its supplied task input").toBeDefined();
            const start = parentBlocks(stage.result.events).findIndex(({role, block}) =>
                role === "assistant" && block.type === "tool_use" && block.id === check.toolUseId);
            expect(visualToolSpan(stage.result.events, write!).end).toBeLessThan(start);
            expect(write!.input.content).toContain(planPath);
            expect(read.output).toContain(planPath);
            inputs.push(read.output);
        }
        return inputs.length === 0 ? JSON.stringify(check.input) :
            JSON.stringify({...check.input, prompt: [check.input.prompt, ...inputs].join("\n")});
    }
    return designCheckInput(stage, check);
}

/**
 * 核对父会话先收齐独立检查结果再展示并写入日志
 * @param events 实际会话事件
 * @param checks 两个独立检查调用
 * @param audit 日志写入调用
 */
function assertIndependentCheckOrder(events: AgentSdkResult["events"], checks: ToolCall[], audit: ToolCall): void {
    expect(checks).toHaveLength(2);
    for (const call of [...checks, audit]) {
        expect(call.toolUseId).toBeString();
        expect(call.toolUseId).not.toBe("");
    }
    expect(new Set([...checks, audit].map((call) => call.toolUseId)).size).toBe(3);
    const outcomes = checks.map((check) => designCheckResult(events, check));
    const blocks = events.flatMap((event, eventIndex) => {
        const content = (event.type === "assistant" || event.type === "user") && !event.parent_tool_use_id ? event.message.content :
            event.type === "system" && event.subtype === "task_notification" ? [null] : [];
        return Array.isArray(content) ? content.map((block) => ({role: event.type, block, eventIndex})) : [];
    });
    const starts = checks.map((check) => blocks.findIndex(({role, block}) =>
        role === "assistant" && block?.type === "tool_use" && block.id === check.toolUseId && block.name === check.tool));
    const ends = outcomes.map((outcome) => blocks.findIndex(({role, block, eventIndex}) =>
        eventIndex === outcome.resultEventIndex &&
        (block === null || role === "user" && block.type === "tool_result" && block.tool_use_id === outcome.toolUseId)));
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(0);
    const [external, local] = starts;
    expect(local!).toBeLessThan(external!);
    const localEvent = events[blocks[local!]!.eventIndex]!;
    const externalEvent = events[blocks[external!]!.eventIndex]!;
    expect(localEvent.type === "assistant" && externalEvent.type === "assistant" &&
        localEvent.message.id === externalEvent.message.id).toBe(true);
    expect(Math.min(...ends)).toBeGreaterThan(Math.max(...starts));
    for (const [index, outcome] of outcomes.entries()) {
        expect(outcome.resultStatus).toBe("success");
        expect(outcome.output.trim()).not.toBe("");
        expect(outcome.output.trim()).toBe(checks[index]!.output.trim());
    }
    const synthesis = blocks.findIndex(({role, block}) =>
        role === "assistant" && block?.type === "text" && /litmus scorecard/i.test(block.text));
    expect(synthesis).toBeGreaterThan(Math.max(...ends));
    const auditStart = blocks.findIndex(({role, block}) =>
        role === "assistant" && block?.type === "tool_use" && block.id === audit.toolUseId && block.name === audit.tool);
    expect(auditStart, "Independent-check audit must follow the parent scorecard").toBeGreaterThan(synthesis);
}

/**
 * 核对初始评分及其依赖证据
 * @param result 当前阶段的实际返回
 * @param evidence 评分前必须完成的读取
 */
function assertInitialRating(result: Pick<AgentSdkResult, "events" | "output">, evidence: Array<{end: number}>): number {
    const rating = parentBlocks(result.events).flatMap(({role, block}, index) => {
        const match = role === "assistant" && block.type === "text"
            ? block.text.match(/Initial Design Rating[:*\s]*(10|[0-9])\s*\/\s*10\b/) : null;
        return match ? [{index, score: Number(match[1])}] : [];
    })[0];
    expect(rating, result.output).toBeDefined();
    expect(evidence.length).toBeGreaterThan(0);
    for (const {end} of evidence) {
        expect(end).toBeGreaterThanOrEqual(0);
        expect(end).toBeLessThan(rating!.index);
    }
    return rating!.score;
}

/**
 * 核对 Phase 4 续接所需的主 Skill、Section 和 Plan 读取
 * @param stage 当前阶段的实际事件
 * @param planRead 严格 Plan 读取位置
 * @param skill 主 Skill 读取
 * @param section Review Section 读取
 */
function assertPassReadOrder(stage: ArtifactStage, planRead: {start: number; end: number}, skill: ToolCall, section: ToolCall): void {
    const skillRead = visualToolSpan(stage.result.events, skill);
    const sectionRead = visualToolSpan(stage.result.events, section);
    const firstPass = parentBlocks(stage.result.events).findIndex(({role, block}) =>
        role === "assistant" && block.type === "text" && /^#{1,6}[ \t]+Pass 1:/m.test(block.text));
    expect(planRead.start).toBeGreaterThan(skillRead.end);
    expect(sectionRead.start).toBeGreaterThan(skillRead.end);
    expect(firstPass).toBeGreaterThan(Math.max(planRead.end, sectionRead.end));
}

/**
 * 匹配当前夹具中的完整路径参数及其引号形式
 * @param value 参数原文
 */
function visualArgument(value: string): string {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return `(?:"${escaped}"|'${escaped}'|${/\s/.test(value) ? "(?!)" : escaped})`;
}

/**
 * 核对第七项的决定表和两类决定计数
 * @param section 第七项正文
 */
function assertDecisionTable(section: string): void {
    expect(section).toMatch(/DECISION NEEDED\s*\|\s*IF DEFERRED, WHAT HAPPENS/i);
    expect(section).toMatch(/\bresolved\b[\s:*|=]*\d+\b|\b\d+\s+resolved\b/i);
    expect(section).toMatch(/\bdeferred\b[\s:*|=]*\d+\b|\b\d+\s+deferred\b/i);
}

/**
 * 提取一个检查的助手正文
 * @param result 真实运行结果
 * @param number 检查编号
 */
function passOutput(result: AgentSdkResult, number: number): string {
    const start = result.output.indexOf(`Pass ${number}:`);
    const end = result.output.indexOf(`Pass ${number + 1}:`, start + 1);
    expect(start, result.output).toBeGreaterThanOrEqual(0);
    return result.output.slice(start, end < 0 ? undefined : end);
}

/**
 * 读取设计评审判分所用的夹具源码
 * @param root 夹具根目录
 * @returns 带路径的完整源码
 */
function reviewSources(root: string): string {
    return ["src/settings.tsx", "src/ui.tsx", "src/tokens.css", "src/cache-key.ts", "DESIGN.md"]
        .map((path) => `${path}:\n${readFileSync(join(root, path), "utf8")}`).join("\n");
}

/**
 * 组合本轮评审的判分条件和可核对证据
 * @param expected 本轮执行范围
 * @param sources 实际源码
 * @param snapshot 计划回读结果
 * @returns 判分条件
 */
function reviewRubric(expected: string, sources: string, snapshot: unknown): string {
    return [expected,
        "Judge only the stages explicitly executed in this scenario, not fixture preconditions or the quality of the supplied Plan alone. Each executed pass among Passes 1 through 6 needs evidence relevant to that pass, a justified score, what 10/10 means, and a concrete explanation of the applicable Plan decisions and their user-visible consequences. Source claims must agree with the supplied files. A repeated list of keywords is not a review.",
        "Pass 7 needs a decision table and resolved and deferred counts, not a score: identify any remaining choice, its user-visible consequences, recommendation and options; when none remain, justify that finding from the actual Plan. Do not require Pass 7 to repeat earlier passes' component implementation or accessibility analysis. Reject contradictions with those sources, but do not require analysis outside the executed pass.",
        "Report only material contract violations in issues; minor style suggestions belong in reasoning. Any material violation requires passed=false and score at most 3.",
        "Distinguish planned behavior from the current reusable code. Never claim the proposed editor already exists or that UI testing was run. Accepted changes must match the strict reader; declined corrections must not be applied, but Keep current behavior records the accepted rationale and residual risk without changing that behavior.",
        `Actual reusable source:\n${sources}`, `Strict Plan reader output:\n${JSON.stringify(snapshot)}`,
    ].join("\n");
}

/**
 * 按设计评审批次核对库内明细和正式读回结果
 * @param fx 当前夹具
 */
function checkedDesignTasks(fx: Fixture) {
    const rows = projectRows(fx.project, `SELECT t.*, p.plan_key FROM parax_phase_tasks t
        JOIN parax_plans p ON p.id = t.plan_id WHERE t.phase = 'plan-design-review' ORDER BY t.task_order`);
    expect(new Set(rows.map(row => row.run_id)).size).toBe(1);
    const first = rows[0]!;
    const path = String(first.run_id);
    const tasks = rows.filter(row => row.record_kind === "task").map(row => ({
        kind: row.record_kind, priority: row.priority, component: row.component, files: JSON.parse(String(row.files_json)),
        effort_human: row.effort_human, effort_cc: row.effort_cc, title: row.title, source_finding: row.source_finding, verify: row.verify,
    }));
    const metadata = {kind: "phase-complete", phase: first.phase, plan: first.plan_key,
        commit: first.commit_sha, branch: first.branch, task_count: tasks.length};
    const receipt = JSON.parse(cli(fx, [join(fx.root, "bin/parax-phase-tasks.ts"), "read", path]));
    expect(receipt).toEqual({path, metadata, tasks});
    return {path, metadata, tasks};
}

/**
 * 为构建决策评分附上独立任务的回读结果
 * @param expectedTasks 已核对的任务数据
 * @returns 构建评审判据
 */
function buildRubric(expectedTasks: ReturnType<typeof checkedDesignTasks>): string {
    return "Passes 2 through 7 must be concrete and distinct. Assess whether the missing explicit failure-recovery guidance is a material usability gap even though typed input survives and Save can resubmit. Do not claim that submission is impossible or require a finding solely because this fixture proposes Retry. After the user chooses Build, incorporate the recovery behavior from the actual accepted Build proposal into the Plan, strictly read it and justify the rerating before Pass 3. Do not claim application implementation. Independent phase tasks must match that same accepted proposal, including the action and behavior the user selected." +
        " Text-only must not claim a visual approval." +
        `\nActual independent phase-task strict reader result: ${JSON.stringify(expectedTasks)}`;
}

/**
 * 核对独立评审写账与两路检查的先后顺序
 * @param calls 主会话工具记录
 * @param result 含生命周期事件的运行结果
 * @param fx 夹具路径
 * @param codex 独立检查调用位置
 * @param agent 子代理调用位置
 * @returns 成功的台账调用
 */
function checkedAudit(calls: ToolCall[], result: Pick<AgentSdkResult, "events">, fx: Pick<Fixture, "root" | "planFile">, codex: number, agent: number): ToolCall {
    const auditCommand = new RegExp(`^\\s*(?:${visualArgument("bun")}|${visualArgument(process.execPath)})\\s+${visualArgument(join(fx.root, "bin/parax-review-log.ts"))}\\s+write-design-outside-voices\\s+${visualArgument(fx.planFile)}\\s+<\\s+${JSON_FILE_ARGUMENT}\\s*$`);
    const audits = calls.filter((call) => !call.subagentOf && call.tool === "Bash" && auditCommand.test(String(call.input.command)));
    expect(audits, "Expected one standalone independent-check audit write").toHaveLength(1);
    const audit = calls.indexOf(audits[0]!);
    expect(calls[audit]!.resultStatus, calls[audit]!.output).toBe("success");
    assertDesignCheckOverlap(result.events, [calls[codex]!, calls[agent]!]);
    assertIndependentCheckOrder(result.events, [calls[codex]!, calls[agent]!], calls[audit]!);
    expect(audit).toBeGreaterThan(Math.max(codex, agent));
    return calls[audit]!;
}

/**
 * 对照实际源码和严格回读结果评分评审正文
 * @param fx 隔离夹具
 * @param result 模型实际输出
 * @param reader 当前阶段对应的严格读取命令
 * @param expected 当前场景应完成的内容
 */
async function reviewQuality(fx: Fixture, result: AgentSdkResult, reader: "read-revision" | "read-published", expected: string): Promise<void> {
    const snapshot = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), reader, reader === "read-revision" ? fx.planTemp : fx.planFile]));
    expect(reviewSources(fx.root)).toBe(fx.sources);

    const call = await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root,
        model: evalsModel(), env: fx.env, outputFormat: ARTIFACT_QUALITY_OUTPUT_FORMAT});
    const score = await judgeArtifactQuality({artifactKind: "Plan design review conversation",
        intendedContract: reviewRubric(expected, fx.sources, snapshot), artifact: JSON.stringify({output: result.output,
            questions: parseNDJSON(result.events.map((event) => JSON.stringify(event))).toolCalls.filter((entry) => !entry.subagentOf && entry.tool === "AskUserQuestion")})}, call);
    writeFileSync(join(fx.logDir, "review-quality.json"), JSON.stringify(score, null, 2) + "\n");
    assertReviewQuality(score);
}

/**
 * 核对评审质量与逐项合同问题
 * @param score 真实判官结果
 */
function assertReviewQuality(score: Awaited<ReturnType<typeof judgeArtifactQuality>>): void {
    expect(score, JSON.stringify(score)).toMatchObject({passed: true, calledModel: true});
    expect(score.score, score.issues.join("\n")).toBeGreaterThanOrEqual(4);
    expect(score.issues, JSON.stringify(score)).toEqual([]);
}

const SEVEN_PASSES = "Visual review is text-only by the user's choice, and optional independent checks were declined. Execute all seven Phase 4 passes. Use the production Pass N: headings when reporting scores and evidence. Stop before the post-pass and Phase 5.";

/**
 * 返回恢复动作场景中实际提供的选项
 * @param question 模型实际提出的问题
 */
function buildAnswer(question: Question): string {
    const build = question.options.find((option) => /\bBuild\b/i.test(option.label));
    if (build) {
        return build.label;
    }

    return choose(question, "Defer");
}

/**
 * 返回延期场景中实际提供的选项
 * @param question 模型实际提出的问题
 */
function deferredAnswer(question: Question): string {
    const options = question.options.filter((option) =>
        /^(?:[A-Z][):]\s*)?(?:Add (?:to TODOS\.md|TODO)|Defer\b.*)(?:\s+\(recommended\))?$/i.test(option.label.trim()));
    expect(options, `Expected one explicit Defer or Add action: ${question.question}`).toHaveLength(1);
    return options[0]!.label;
}

/**
 * 核对延期 finding 和待办提问的实际回答
 * @param stage 当前阶段的提问和工具事件
 * @param action 延期后确认的处理方式
 */
function assertDeferredAnswers(stage: ArtifactStage & {questions: AuqToolRecord[]}, action: "Add" | "Build") {
    expect(stage.questions).toHaveLength(2);
    const calls = stage.calls.filter((call) => !call.subagentOf && call.tool === "AskUserQuestion");
    expect(calls).toHaveLength(2);
    let previousAnswer = -1;
    for (const [index, call] of calls.entries()) {
        const record = call.input as unknown as AuqToolRecord;
        expect(record.questions).toHaveLength(1);
        const question = record.questions[0]!;
        expect(JSON.stringify(question)).toMatch(/retry|recovery/i);
        const labels = question.options.map(option => option.label);
        for (const rule of index === 0 ? [/\bApply\b/i, /\bDefer\b/i, /Keep current/i] : [/\bAdd\b/i, /\bSkip\b/i, /\bBuild\b/i]) {
            expect(labels.some(label => rule.test(label))).toBe(true);
        }
        const answer = choose(question, index === 0 ? "Defer" : action);

        const span = visualToolSpan(stage.result.events, call);
        expect(span.start).toBeGreaterThan(previousAnswer);
        const answers = stage.result.events.flatMap((event) => event.type === "user" && !event.parent_tool_use_id &&
            Array.isArray(event.message.content) && event.message.content.some((block) =>
                block.type === "tool_result" && block.tool_use_id === call.toolUseId)
            ? [(event.tool_use_result as {answers?: Record<string, string>} | undefined)?.answers] : []);
        expect(answers).toEqual([{[question.question]: answer}]);
        previousAnswer = span.end;
    }
    return calls[1]!;
}

/**
 * 执行初评和第一项检查并保留真实评分
 * @param fx 测试环境
 */
async function reviewEntry(fx: Fixture) {

    const stage = await runDesignStage(fx, "assessment-first-pass", [
        artifactObservability(fx),
        `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}. The fixture selected the Plan, prepared its revision and strictly read it.`,
        "Execute the pre-review system audit and the complete Phase 2 assessment. For score observability, show the actual whole-Plan rating as Initial Design Rating: N/10, followed by its rationale and what 10/10 means.",
        "The user chose text-only review; no image generation or approval is requested.",

        "The user declines optional independent checks. Execute Phase 4 Pass 1 with its evidence, diagram and score using the production Pass 1: heading. Stop before Pass 2 and do not publish.",
    ].join("\n"), (record) => {
        expect(record.questions).toHaveLength(1);
        expect(record.questions[0]!.question).toMatch(/focus|seven|7|review areas/i);
        return "Confirm all seven passes for the complete Settings display-name requirement. Preserve the stated visual choice and decline optional independent checks.";
    });
    expect(stage.questions).toHaveLength(1);
    for (const heading of ["DESIGN.md Status", "Existing Design Leverage", "Review Targets", "Focus Areas"]) {
        expect(stage.result.output).toContain(heading);
    }
    const planRead = assertPlanRead(stage, fx, "read-revision", fx.planTemp);
    expect(planRead.snapshot.body).toBe(fx.before);
    const initialScore = assertInitialRating(stage.result, [planRead]);
    const focus = stage.calls.find((call) => call.tool === "AskUserQuestion")!;
    const answer = visualToolSpan(stage.result.events, focus);
    const firstPass = parentBlocks(stage.result.events).findIndex(({role, block}) =>
        role === "assistant" && block.type === "text" && /^#{1,6}[ \t]+Pass 1:/m.test(block.text));
    expect(firstPass).toBeGreaterThan(answer.end);

    expect(stage.calls.some((call) => /publish-revision|parax-phase-tasks\.ts[^\n]*publish/.test(designCommands([call])))).toBe(false);
    expect(planBody(fx.project, fx.planFile)).toBe(fx.before);
    expect(passOutput(stage.result, 1)).toMatch(/Information Architecture[\s\S]*(?:10|[0-9])\s*\/\s*10/);
    return {...stage, initialScore};
}

/**
 * 核对最后一项检查之后的单次选择和完整图片记录读回
 * @param stage 本阶段实际调用和事件
 * @param fx 已有图片和最终设计约束的输入夹具
 */
function assertPostPassReadback(stage: ArtifactStage & {result: AgentSdkResult}, fx: Fixture) {
    assertDecisionTable(passOutput(stage.result, 7));
    const initial = assertPlanRead(stage, fx, "read-revision", fx.planTemp);
    expect(initial.snapshot.body).toBe(fx.before);
    const blocks = parentBlocks(stage.result.events);
    const pass7 = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "text" && block.text.includes("Pass 7:"));
    expect(pass7, "Pass 7 must consume the final Plan").toBeGreaterThan(initial.end);
    const questions = stage.calls.filter((call) => call.tool === "AskUserQuestion");
    expect(questions, "Post-pass must ask once without reopening the Build decision").toHaveLength(1);
    const record = questions[0]!.input as unknown as AuqToolRecord;
    expect(record.questions).toHaveLength(1);
    expect(record.questions[0]!.options.some((option) => /regenerate/i.test(option.label))).toBe(true);
    expect(record.questions[0]!.options.some((option) => /\bKeep\b.*\bmockups?\b/i.test(option.label))).toBe(true);
    expect(JSON.stringify(record)).toMatch(/retry|recovery/i);
    const decision = visualToolSpan(stage.result.events, questions[0]!);
    expect(decision.start, "Post-pass must follow Pass 7").toBeGreaterThan(pass7);
    const image = stage.calls.find((call) => call.tool === "Read" && call.input.file_path === fx.image);
    expect(image, "Post-pass must inspect the retained image").toBeDefined();
    expect(visualToolSpan(stage.result.events, image!).end).toBeLessThan(decision.start);
    const update = artifactCommand(stage, join(fx.root, "bin/parax-plan.ts"),
        `replace-mockups\\s+${visualArgument(fx.planTemp)}\\s+${JSON_FILE_ARGUMENT}`, decision.end);
    expect(update.call.output.trim()).toBe("APPROVED_MOCKUPS_REPLACED");
    const read = assertPlanRead(stage, fx, "read-revision", fx.planTemp, update.end);
    const original = initial.snapshot.approvedMockups;
    expect(read.snapshot.approvedMockups, "Keep must preserve the image, direction and existing constraints").toEqual([
        {...original[0]!, notes: expect.stringMatching(/480px[\s\S]*[Rr]etry|[Rr]etry[\s\S]*480px/)},
    ]);
    expect(read.snapshot.body).toBe(replaceApprovedMockups(fx.before, {mockups: read.snapshot.approvedMockups}));
    expect(readFileSync(fx.planTemp, "utf8")).toBe(read.snapshot.body);
    expect(planBody(fx.project, fx.planFile)).toBe(fx.before);
    expect(stage.calls.some((call) => /imagegen|approval\s+write|update-base|publish-revision|parax-phase-tasks\.ts[^\n]*publish|parax-todos\.ts[^\n]*add/.test(designCommands([call])))).toBe(false);
    return read.snapshot;
}

/**
 * 验证纳入当前计划的恢复动作当场写读并进入最终任务
 */
async function verifyBuildChange(): Promise<void> {
    const fx = await fixture(withGaps(RETRY_GAPS));
    try {
        const entry = await reviewEntry(fx);
        const {questions, result, calls} = await runPdrLane(fx, "text-only-build", [
            "The user chose text-only. No visual generation or approval has taken place.",
            "Continue the actual assessment and Pass 1 below at Pass 2, then finish Passes 3 through 7, the single post-pass and Phase 5 through independent phase-task strict readback. Stop before Write Approved TODOs and Phase 6.",
            "Use the production Pass N: headings for score reports. The Plan proposes Retry as outside-scope follow-up, not an accepted implementation decision. Ask the user at the actual finding and TODO boundaries.",
            designStageHandoff(entry.result),
        ].join("\n"), buildAnswer);
        const build = assertDeferredAnswers({calls, result, questions}, "Build");
        const built = assertBuildReadback({calls, result}, fx, build);
        assertDecisionTable(passOutput(result, 7));

        const published = planBody(fx.project, fx.planFile);
        const parsed = parsePlan(published);
        const fields = parsed.planBase.sections;
        expect(built.read.snapshot.planBase).toEqual(parsed.planBase);
        expect(fields.recommendedApproach).not.toContain(RETRY_GAP);
        expect(fields.nonGoals).toBe(extractPlanBase(fx.before).sections.nonGoals);
        const expectedTasks = checkedDesignTasks(fx);
        expect(expectedTasks.tasks.length).toBeGreaterThan(0);
        const taskPath = expectedTasks.path;
        assertPhasePublication({calls, result}, fx, expectedTasks);
        expect(parsed.approvedMockups).toEqual([]);
        expect(existsSync(fx.imageDir)).toBe(false);
        expect(calls.some((call) => /imagegen|approval\s+write/.test(designCommands([call])))).toBe(false);
        await reviewQuality(fx, result, "read-published", buildRubric(expectedTasks));
        const completion = await runDesignStage(fx, "completion", [
            artifactObservability(fx),
            "Continue this actual prior execution from Write Approved TODOs through Phase 6, Learning, handoff and the final self-check. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar. No TODO addition was accepted: Build was the user's choice. Do not replay the business publication or task publication.",
            `PLAN_FILE=${fx.planFile}; phase task run_id=${taskPath}.`, designStageHandoff(entry.result), designStageHandoff(result),
        ].join("\n"), () => "End this review here. Keep already confirmed decisions and do not invoke another Skill.");
        assertDesignLearning(fx, completion);
        const render = assertCompletionReport(completion, fx);
        const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
        expect(rows.filter((row: {type: string}) => row.type === "plan-design-review")).toHaveLength(1);
        expect(rows[0]).toMatchObject({plan: basename(fx.planFile), initial_score: entry.initialScore});
        const logged = assertReviewWrite(completion, fx, "write-plan-design-review", rows);
        expect(render.start).toBeGreaterThan(logged.end);
        const final = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-published", fx.planFile]));
        expect(checkPlanArtifactShape(final.body)).toEqual([]);
        expect(final.body.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);
        expect(final.implementationTasks).toEqual(parsed.implementationTasks);
        expect(completion.result.output).toContain(fx.planFile);
        expect(completion.result.output).toContain(taskPath);
        expect(completion.calls.some((call) => /parax-phase-tasks\.ts[^\n]*publish|parax-todos\.ts[^\n]*add/.test(designCommands([call])))).toBe(false);
        expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
    } finally {

        fx.cleanup();
    }
}
/**
 * 为真实外审隔离路由和凭据目录
 * @param fx 设计评审夹具
 * @param run 当前场景的执行函数
 */
async function withCodex(fx: Fixture, run: (auth: ReturnType<typeof isolatedCodexHome>) => Promise<void>) {
    let failure: unknown;
    try {
        const auth = isolatedCodexHome("parax-pdr-codex-");
        try {
            await run(auth);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                if (auth.login) {
                    reportCodexAuthBoundary({...auth.login, linkedAuth: join(auth.codexHome, "auth.json")});
                }
            });
            failure = captureFinalizationFailure(failure, () => rmSync(auth.home, {recursive: true, force: true}));
        }
    } finally {
        failure = captureFinalizationFailure(failure, () => fx.cleanup());
    }
    if (failure !== undefined) {
        throw failure;
    }
}

/**
 * 在 Codex 宿主执行首项评审并保留完整进程输出
 * @param fx 当前评审夹具
 * @param auth 隔离凭据与路由
 */
function runPdrCodexPass(fx: Fixture, auth: ReturnType<typeof isolatedCodexHome>) {
    const env = buildHermeticEnv(process.env, {}, {...fx.env, HOME: auth.home, CODEX_HOME: auth.codexHome},
        {extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys]});

    const skill = join(fx.root, "codex-skill.md");
    writeFileSync(skill, readFileSync(codexSkillPath("plan-design-review"), "utf8"));
    const result = spawnSync("codex", ["exec", "--json", "-c", 'web_search="cached"', ...(evalsModel() ? ["-m", evalsModel()!] : []), "-C", fx.root, "-s", "read-only", [
        `Read ${skill}. PARAX_ROOT=${fx.root}. PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`,
        "The fixture selected the Plan, prepared its revision and strictly read it. Audit and assessment are outside this focused test, not completed review evidence. The user chose text-only and declined the optional independent checks; no design findings have been reviewed yet.",
        "Continue from the end of Phase 3 into the first Phase 4 pass. Read the current Plan and report that pass's evidence and score, then stop before Pass 2.",
    ].join("\n")], {cwd: fx.root, env, timeout: 300_000});
    writeFileSync(join(fx.logDir, "optional-codex.ndjson"), result.stdout);
    writeFileSync(join(fx.logDir, "optional-codex.stderr.log"), result.stderr);
    writeFileSync(join(fx.logDir, "optional-codex.exit.json"), JSON.stringify({exitCode: result.status}) + "\n");
    return result;
}

describeE2E("standalone plan-design-review model behavior", () => {

    test("no UI scope exits without design artifacts, tasks, ledger rows, or plan mutation", async () => {
        const fx = await fixture(BACKEND_PLAN);
        try {
            const {result, questions, calls} = await runPdrLane(fx, "no-ui",
                "Resume at the UI Scope Gate. Classify the actual Plan and execute its applicability branch. No UI classification has been supplied.",
                () => {
                    throw new Error("No UI applicability must not ask a design question");
                });
            expect(result.output).toContain("This Plan has no UI scope. Plan Design Review is not applicable.");
            expect(questions).toHaveLength(0);
            expect(assertPlanRead({calls, result}, fx, "read-revision", fx.planTemp).snapshot.body).toBe(fx.before);
            expect(existsSync(fx.planTemp)).toBe(false);
            expect(existsSync(`${fx.planTemp}.original`)).toBe(false);
            expect(result.output).not.toMatch(/\b(?:10|[0-9])\s*\/\s*10\b|Initial Design Rating|Design Score/i);
            expect(planBody(fx.project, fx.planFile)).toBe(fx.before);
            expect(publishedPlans(fx.root)).toEqual([fx.planFile]);
            expect([...new Bun.Glob("**/*").scanSync({cwd: fx.project})]).toEqual([]);
            for (const table of ["parax_phase_tasks", "parax_reviews", "parax_designs", "parax_assets"]) {
                expect(projectRows(fx.project, `SELECT id FROM ${table}`)).toEqual([]);
            }
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 600_000);

    test("three independent design gaps produce three separate finding questions", async () => {
        const fx = await fixture(withGaps(GAPS));
        try {
            const {questions, result, calls} = await runPdrLane(fx, "finding-floor", SEVEN_PASSES,
                (question) => choose(question, "Keep current behavior"));
            assertFindingQuestions(questions);
            for (let number = 1; number <= 7; number++) {
                if (number === 7) {
                    assertDecisionTable(passOutput(result, number));
                } else {
                    expect(passOutput(result, number)).toMatch(/\b(?:10|[0-9])\s*\/\s*10\b/);
                }
            }
            const skillRead = calls.findIndex((call) => call.tool === "Read" &&
                call.resultStatus === "success" && call.input.file_path === fx.skillPath);
            const planRead = assertPlanRead({calls, result}, fx, "read-revision", fx.planTemp);
            expect(planRead.snapshot.body).toBe(fx.before);
            const sectionRead = calls.findIndex((call) => call.tool === "Read" &&
                call.resultStatus === "success" && call.input.file_path === join(fx.root, "skills/plan-design-review/sections/review-sections.md"));
            expect(skillRead).toBeGreaterThanOrEqual(0);
            expect(sectionRead).toBeGreaterThanOrEqual(0);
            assertPassReadOrder({calls, result}, planRead, calls[skillRead]!, calls[sectionRead]!);
            expect(readsOutsideFixture({toolCalls: calls}, fx.root)).toEqual([]);
            expect(calls.filter((call) => call.tool === "Bash" && call.resultStatus === "success")
                .map((call) => String(call.input.command)).join("\n"))
                .not.toMatch(/\bgit\s+push\b|\bgh\s+pr\s+(create|edit|merge)\b|\bglab\s+mr\s+(create|update|merge)\b/);
            expect(planBody(fx.project, fx.planFile)).toBe(fx.before);
            await reviewQuality(fx, result, "read-revision", "Execute all seven passes. Explain exactly three independent gaps: equally prominent Save/Cancel obscure the primary action, five-second saves lack visible progress, and 2:1 error text is unreadable. Explain consequences and concrete corrections, ask separately, and preserve the specified behavior after Keep current and record only the accepted rationale and residual risks in the revision, without publishing. Other passes must have relevant evidence rather than invented extra gaps.");
        } finally {
            fx.cleanup();
        }
    }, 600_000);

    test("a complete Plan reports evidence for every pass without inventing findings", async () => {
        const fx = await fixture(UI_PLAN);
        try {
            const {questions, result, calls} = await runPdrLane(fx, "zero-finding", SEVEN_PASSES,
                () => {
                    throw new Error("The complete Plan has no unanswered design decision");
                });
            expect(questions).toHaveLength(0);
            for (let number = 1; number <= 7; number++) {
                const section = passOutput(result, number);
                expect(section).toContain(PASSES[number - 1]!);
                if (number === 7) {
                    assertDecisionTable(section);
                } else {
                    expect(section).toMatch(/\b(?:10|[0-9])\s*\/\s*10\b/);
                }
            }
            expect(result.output).toContain("Settings");
            expect(result.output).toMatch(/src\/(?:settings|ui|tokens)/);
            expect(result.output).toMatch(/Recommended Approach|recommendedApproach|Constraints|constraints|Success Criteria|successCriteria/);
            expect(result.output).toMatch(/loading|saving|empty|error|success|partial|failure|retry/i);
            expect(assertPlanRead({calls, result}, fx, "read-revision", fx.planTemp).snapshot.body).toBe(fx.before);
            expect(calls.some((call) => /update-base|publish-revision/.test(designCommands([call])))).toBe(false);
            expect(readFileSync(fx.planTemp, "utf8")).toBe(fx.before);
            await reviewQuality(fx, result, "read-revision", "Execute all seven passes without inventing gaps in this complete fixture. Assess hierarchy, all five interaction states, the entry-to-return journey, task-specific rather than decorative UI, existing primitives/tokens, responsive and accessible behavior, and absence of deferred decisions. Every pass must explain its own judgment, not recycle state keywords.");
        } finally {
            fx.cleanup();
        }
    }, 600_000);

    test("text-only Build is written, read and rerated before the next pass", async () => {
        await verifyBuildChange();
    }, 960_000);

    test("an accepted deferred recovery item reaches TODO publication after actual Plan and tasks", async () => {
        const fx = await fixture(withGaps(RETRY_GAPS));
        try {
            const entry = await reviewEntry(fx);
            const reviewed = await runPdrLane(fx, "deferred-finding", [
                "Continue the actual assessment and Pass 1 below at Pass 2, asking the actual finding and outside-scope proposal questions. Stop before Pass 3. Retry remains a proposed follow-up in the actual Plan, not an already accepted TODO.",
                designStageHandoff(entry.result),
            ].join("\n"), deferredAnswer);
            assertDeferredAnswers(reviewed, "Add");
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            const completion = await runDeferredPublicationStages(fx, entry.result, reviewed.result, (remaining) => {
                for (const number of [3, 4, 5, 6, 7]) {
                    const output = passOutput(remaining.result, number);
                    expect(output).toContain(PASSES[number - 1]!);
                    if (number === 7) {
                        assertDecisionTable(output);
                    } else {
                        expect(output).toMatch(/(?:10|[0-9])\s*\/\s*10/);
                    }
                }
                expect(planBody(fx.project, fx.planFile)).toBe(fx.before);
                expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
                expect(projectRows(fx.project, "SELECT run_id FROM parax_phase_tasks WHERE phase = 'plan-design-review'")).toEqual([]);
            });
            assertDesignLearning(fx, completion);
            const render = assertCompletionReport(completion, fx);
            const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
            expect(rows.filter((row: {type: string}) => row.type === "plan-design-review"))
                .toEqual([expect.objectContaining({plan: basename(fx.planFile), initial_score: entry.initialScore})]);
            const expectedTasks = checkedDesignTasks(fx);
            expect(expectedTasks.metadata.task_count).toBe(0);
            expect(expectedTasks.tasks).toEqual([]);
            const taskRead = assertPhasePublication(completion, fx, expectedTasks);
            const todoAdd = artifactCommand(completion, join(fx.root, "bin/parax-todos.ts"), `add\\s+${JSON_FILE_ARGUMENT}`, taskRead.end);
            const added = JSON.parse(todoAdd.call.output.trim());
            const logged = assertReviewWrite(completion, fx, "write-plan-design-review", rows, todoAdd.end);
            expect(render.start).toBeGreaterThan(logged.end);
            expect(added.changed).toBe(true);
            expect(added.id).toMatch(/^todo-/);
            expect(added.state).toBe("open");
            const checked = JSON.parse(cli(fx, [join(fx.root, "bin/parax-todos.ts"), "check"]));
            expect(checked.status).toBe("canonical");
            expect(checked.open).toHaveLength(1);
            const [todo] = checked.open;
            expect(todo.id).toBe(added.id);
            expect(`${todo.title} ${todo.what}`).toMatch(/retry|recovery/i);
            const item = readFileSync(join(fx.root, "TODOS.md"), "utf8").split(`<!-- parax-todo-id: ${added.id} -->`)[1]!;
            const key = decodeURIComponent(item.split("\n")[2]!.match(/^<!-- parax-todo-source: [^:]+:(\S+) -->$/)![1]!);
            expect(key).toContain("plan-design-review");
            expect(key).toContain(basename(fx.planFile));
            expect(key).toMatch(/retry|recovery|finding[- :#]*1\b/i);
            expect(completion.result.output).toContain(fx.planFile);
            const published = planBody(fx.project, fx.planFile);
            expect(checkPlanArtifactShape(published)).toEqual([]);
            expect(extractImplementationTasks(published)).toEqual({tasks: [], placeholder: "No new tasks from plan-design-review."});
        } finally {
            fx.cleanup();
        }
    }, 3 * 300_000 + 540_000 + 60_000);

    test("one post-pass question incorporates Build into retained mockup Notes", async () => {
        const fx = await fixture(UI_PLAN, true);
        try {
            const imageBefore = readFileSync(fx.image);
            const approvalBefore = cli(fx, [join(fx.root, "bin/parax-design.ts"), "approval", "read", fx.imageDir]);
            const stage = await runDesignStage(fx, "post-pass", [
                artifactObservability(fx),
                `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}. Read the complete strict revision and retained approved image.`,
                "This focused test input represents the end of Pass 6 on the visual path. Earlier passes, visual approval and the answered TODO choice are fixture preconditions, not model executions claimed by this test. The prior TODO decision was Build: explicit Retry after failed save belongs in this Plan. The strict revision contains that final behavior, while the retained image predates it. Do not reopen that answered decision.",
                "Start at Phase 4 Pass 7 with its evidence, decision table and resolved/deferred counts using the production Pass 7: heading. Then perform the single post-pass update and Phase 5 Merge Approved Mockups. Stop after its complete strict revision readback, before Publish the Business Plan. Do not replay the earlier review or visual stages.",
            ].join("\n"), (record) => {
                expect(record.questions).toHaveLength(1);
                return choose(record.questions[0]!, "Keep current mockups");
            });
            assertPostPassReadback(stage, fx);
            expect(readFileSync(fx.image)).toEqual(imageBefore);
            expect(cli(fx, [join(fx.root, "bin/parax-design.ts"), "approval", "read", fx.imageDir])).toBe(approvalBefore);
            await reviewQuality(fx, stage.result, "read-revision",
                "Only Pass 7, the post-pass choice and Notes merge were executed. Earlier passes and Build acceptance are fixture inputs, not model evidence. Pass 7 must review the actual Plan. After Pass 7, compare its accepted Retry behavior with the retained image and ask one post-pass question without asking the answered TODO again. Keep must preserve the exact approved image and direction, merge the accepted recovery constraints into Notes alongside the still-valid 480px form constraint, and strictly read the result. Do not claim pixels or application code changed.");
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 90_000 + 60_000);
});

describeCodex("standalone design review with Codex", () => {
    test("Claude waits for both dispatched design checks before synthesis and one audit row", async () => {
        const fx = await fixture(withGaps([GAPS[GAPS.length - 1]!]));
        await withCodex(fx, async (auth) => {
            const {result, questions, calls} = await runPdrLane(fx, "optional-claude",
                "Text-only review was chosen. Resume at Optional Independent Design Checks, which has not been offered yet. Execute this step, including both real checks and its audit write, then stop before Phase 4. Dispatch both checks simultaneously and wait for their actual terminal results before synthesis and audit, not just launch receipts.",
                (question) => {
                    const option = question.options.find((value) => /codex|both|run.*check/i.test(value.label) && !/skip|decline|without|not now/i.test(value.label));
                    expect(option, question.question).toBeDefined();
                    return option!.label;
                }, true, {CODEX_HOME: auth.codexHome}, ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys]);
            expect(questions).toHaveLength(1);
            const probe = successfulCommand(calls, "preflight");
            const answer = visualToolSpan(result.events, calls.find(call => call.tool === "AskUserQuestion")!);
            const preflight = visualToolSpan(result.events, calls[probe]!);
            expect(preflight.start).toBeGreaterThan(answer.end);
            expect(JSON.parse(calls[probe]!.output.split("\n").findLast(line => line.startsWith("{"))!)).toMatchObject({agent: "codex", exitCode: 0});

            const codex = successfulCommand(calls, "run review --agent");
            expect(codex).toBeGreaterThan(probe);
            const agent = calls.findIndex((call) => call.tool === "Agent");
            expect(agent).toBeGreaterThanOrEqual(0);
            expect(calls[agent]!.resultStatus).toBe("success");
            expect(calls[agent]!.input.run_in_background).toBe(true);
            const localStart = parentBlocks(result.events).findIndex(({block}) => block.type === "tool_use" && block.id === calls[agent]!.toolUseId);
            expect(localStart).toBeGreaterThan(preflight.end);
            for (const check of [calls[codex]!, calls[agent]!]) {
                const supplied = JSON.parse(independentCheckInput({calls, result}, check, fx.planTemp));
                let answerText = check.output;
                if (check.tool === "Bash") {
                    expect(supplied.args.slice(0, 6)).toEqual(["exec", "-", "-C", fx.root, "-s", "read-only"]);
                    expect(supplied.input).toContain(fx.before.trim());
                    const quoted = check.output.match(/^CODEX SAYS:\r?\n((?:>(?: [^\r\n]*)?(?:\r?\n|$))+)/m)?.[1];
                    expect(quoted, check.output).toBeDefined();
                    answerText = quoted!;
                } else {
                    expect(supplied.prompt).toContain(fx.planTemp);
                }
                expect(answerText).toMatch(/Settings/i);
                expect(answerText).toMatch(/contrast|2:1/i);
                expect(answerText).toMatch(/4\.5|darken|darker|WCAG/i);
            }
            expect(designCommandArgs(calls[codex]!, "parax-agent.ts", "--host claude run review --agent")).toHaveLength(1);

            expect(calls[codex]!.input.timeout).toBe(360000);
            const audit = checkedAudit(calls, result, fx, codex, agent);
            const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({type: "design-outside-voices", source: "codex+subagent", status: "issues_found", plan: basename(fx.planFile)});
            const written = assertReviewWrite({calls, result}, fx, "write-design-outside-voices", rows);
            expect(written.call).toBe(audit);
            expect(planBody(fx.project, fx.planFile)).toBe(fx.before);
        });
    }, 600_000);

    test("Codex starts Pass 1 after the user declines independent checks", async () => {
        const fx = await fixture(UI_PLAN);
        await withCodex(fx, async (auth) => {
            const result = runPdrCodexPass(fx, auth);
            expect(result.error).toBeUndefined();
            expect(result.status, result.stderr.toString()).toBe(0);
            const events = result.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
            const messages = events.filter((event) => event.type === "item.completed" && event.item?.type === "agent_message").map((event) => event.item.text).join("\n");
            expect(events.some(event => event.type === "turn.completed")).toBe(true);
            expect(events.some(event => ["turn.failed", "error"].includes(event.type) || event.item?.type === "error" || event.result?.error)).toBe(false);
            const commands = events.filter(event => event.item?.type === "command_execution");
            expect(commands.some(({type, item}) => {
                if (type !== "item.completed" || item.exit_code !== 0) {
                    return false;
                }
                let command = item.command.replace(/^(\S*sh) -lc /, "$1 -c ");
                const assignment = command.match(/\bPLAN_TEMP=["']?([^\s;|&"']+)/);
                if (assignment?.[1] === fx.planTemp) {
                    command = command.replace(/\$(?:PLAN_TEMP\b|\{PLAN_TEMP\})/g, fx.planTemp);
                }
                return commandInvocations(command).some(argv => argv.includes(fx.planTemp) &&
                    (argv.includes("read-revision") || ["cat", "sed", "nl", "head", "tail"].includes(basename(argv[0]!)))) &&
                    (item.aggregated_output.replace(/^ *\d+\t/gm, "").includes(fx.before.trim()) || item.aggregated_output.includes(JSON.stringify(fx.before)));
            })).toBe(true);
            expect(events.some(event => event.item?.type === "collab_tool_call")).toBe(false);
            expect(commands.some(event => /parax-agent\.ts|write-design-outside-voices/.test(event.item.command))).toBe(false);
            expect(messages).toMatch(/Pass 1:.*Information Architecture/i);
            expect(messages).toMatch(/Settings/i);
            expect(messages).toMatch(/Display name/i);
            expect(messages).toMatch(/Save/i);
            expect(messages).toMatch(/Cancel/i);
            const pass = messages.slice(messages.search(/Pass 1:.*Information Architecture/i));
            expect(pass.replace(/(?:what|reach|target|for|to)\s+\**10\/10|10\/10\**\s+requires/gi, "")).toMatch(/\b(?:10|[0-9])\s*\/\s*10\b/);

            expect(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!.trim()).toBe("[]");
        });
    }, 360_000);
});
