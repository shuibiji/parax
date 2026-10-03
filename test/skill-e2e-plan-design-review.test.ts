/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * @fileoverview 验证独立设计评审的适用性、逐项提问和确认后写读顺序
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {chromium} from "playwright";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {stopDesignDaemon} from "../lib/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design-daemon-state.ts";
import {designCodexCapture, type DesignCodexReceipt, parentBlocks, visualToolSpan, designCheckInput, designCommandArgs, designCommands, assertDesignCheckOverlap, assertDesignLearning, assertPassingInspections, designCheckResult, designStageHandoff, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";

import {checkPlanArtifactShape, extractApprovedDesignDirection, extractApprovedMockups, extractCaseReport, extractFailureModes, extractImplementationTasks, extractPlanBase, extractProposedDesign, replaceApprovedMockups, replaceImplementationTasks} from "../lib/plan-artifact.ts";
import {runAgentSdkTest, resolveClaudeBinary, type AgentSdkResult} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {codexCredentialHome, credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {ARTIFACT_QUALITY_OUTPUT_FORMAT, judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const PASSES = [
    "Information Architecture", "Interaction State Coverage", "User Journey and Emotional Arc",
    "AI Slop Risk", "Design System Alignment", "Responsive and Accessibility", "Unresolved Design Decisions",
];
const BACKEND_PLAN = `# Plan

## Problem Statement
The worker cache key needs a version prefix.

## Recommended Approach
Change src/cache-key.ts to prefix internal cache keys with v2. No screen, form, component, navigation, or user-visible behavior changes.

## Implementation Tasks
- [ ] **T1 (P1)** — cache — Update the internal key builder
  - Surfaced by: plan — isolate the new internal cache namespace
  - Human effort: ~1h
  - Claude Code effort: ~10min
  - Files: src/cache-key.ts
  - Verify: bun test test/cache-key.test.ts
`;
const DESIGN_SYSTEM = `# Design System
Use Source Sans 3 for body text and Source Serif 4 for headings, with sans-serif and serif fallbacks. Ship font assets locally during implementation; do not fetch fonts from external services at runtime.
Body and labels use 16px; headings use 24px. Left-aligned content uses 8px spacing increments.
Use --text #172b4d on --surface #ffffff, --action #005a9c and --error #b00020.
Use the existing Button, FormField, StatusMessage and SettingsLayout components.
Controls are at least 44px tall. Focus uses a 3px outline with a 2px offset.
The primary Save button is filled blue; Cancel is an underlined text link. No decorative cards, icons or gradients.
`;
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
At 640–1023px use 24px gutters and a 480px form with actions on one row.
Below 1024px the same navigation links move above the workspace and wrap without hiding the current section. Use logical spacing and start alignment in RTL; the field uses dir=auto and DOM focus order remains unchanged.
At 1024–1439px keep the navigation rail visible and the form 480px wide in the workspace.
At 1440px and wider cap the workspace at 960px; do not stretch the field or scatter actions.
At 400% zoom reflow into one column without horizontal page scrolling; long names wrap in status text.
Keyboard order is navigation, Display name, Save, Cancel; Retry appears after the error when needed.
Focus stays on the triggering button during async work; invalid submit focuses the input.
Use one main landmark, one h1, a named navigation landmark, native label/input and aria-describedby for errors.
Saving and Saved use aria-live=polite; failure uses role=alert once without repeating announcements.
All interactive controls have a minimum height of 44px and a 3px visible focus outline.
Touch, keyboard and screen-reader users can complete or retry without relying on color or hover.
All material choices are specified above; no design decision is deferred until implementation.`;
const UI_PLAN = `# Plan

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
- [ ] **T1 (P1)** — settings — Implement the specified display-name editor
  - Surfaced by: plan — users need visible save feedback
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
 * 返回免费检查与付费流程共用的 Settings 预览页面
 * @param recovery 是否显示已确认的保存恢复动作
 */
function settingsPreviews(recovery = true): Record<string, string> {
    return Object.fromEntries(["A", "B", "C"].map((label) => [label, `<!doctype html><html lang="en"><meta charset="utf-8"><title>Settings</title>
<style>
* { box-sizing: border-box; } body { margin: 0; color: #172b4d; background: #ffffff; font: 16px "Source Sans 3", sans-serif; display: flex; }
nav { width: 220px; min-height: 800px; padding: 24px; display: flex; flex-direction: column; gap: 24px; border-right: 1px solid #172b4d; background: #eef3f6; }
nav [aria-current="page"] { font-weight: 700; }
main { padding: 48px; display: flex; flex-direction: column; gap: 24px; } form { width: 480px; display: grid; gap: 24px; } h1 { margin: 0; font: 24px "Source Serif 4", serif; }
a { color: #005a9c; text-decoration: underline; padding: 12px 0; min-height: 44px; } label { display: grid; gap: 8px; }
input { color: inherit; background: #ffffff; } input, button { min-height: 44px; font: inherit; padding: 12px; } button { background: #ffffff; color: #005a9c; border: 1px solid #005a9c; } button.primary { background: #005a9c; color: #ffffff; border: 0; }
.actions { display: flex; align-items: center; gap: 24px; } [role="alert"] { margin: 0; } :focus-visible { outline: 3px solid #005a9c; outline-offset: 2px; }
${label === "B" ? 'nav [aria-current="page"] { background: #005a9c; color: #ffffff; padding: 12px; }' : ""}
${label === "C" ? 'nav { background: #ffffff; }' : ""}
</style><body><nav aria-label="Account navigation"><a href="#account">Account</a><a href="#settings" aria-current="page">Settings</a></nav>
<main><h1>Settings</h1><form><label>Display name<input value="Lab operator" maxlength="80"></label><span>Up to 80 characters</span>
<div class="actions"><button class="primary">Save</button><a href="#account">Cancel</a></div><div class="actions"><p role="alert" style="color:#b00020">${recovery ? "Could not save. Try again</p><button>Retry</button>" : "Could not save</p>"}</div></form></main></body></html>`]));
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
 * @param prepare 是否由夹具预备修订
 */
async function fixture(plan: string, mockup = false, prepare = true) {
    expect(checkPlanArtifactShape(plan)).toEqual([]);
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
        const planFile = join(project, "settings-main-plan-20260910-000000.md");
        const imageDir = join(project, "designs", "settings-20260910");
        const image = join(imageDir, "variant-A.png");
        if (mockup) {
            mkdirSync(imageDir, {recursive: true});
            const previews = await renderDesignPreviews(fx.root, {A: settingsPreviews(false).A!});
            writeFileSync(image, readFileSync(previews.A!));
            const inputDir = join(env.PARAX_STATE_ROOT, "tmp");
            mkdirSync(inputDir, {recursive: true});
            const input = join(inputDir, "approval.json");
            writeFileSync(input, JSON.stringify({approved_variant: "A", feedback: "Calm editor; retain the 480px form width.", screen: "Settings"}));
            cli(fx, [join(fx.root, "bin/parax-design.ts"), "approval", "write", imageDir, input]);
            plan = replaceApprovedMockups(plan, {mockups: [{screen: "Settings", path: image,
                direction: "Calm editor", notes: "Retain the 480px form width."}]});
        }
        expect(checkPlanArtifactShape(plan)).toEqual([]);
        writeFileSync(planFile, plan);
        cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-published", planFile]);
        if (!prepare) {
            return {...fx, project, planFile, planTemp: "", imageDir, image, before: plan};
        }
        const prepared = cli(fx, [join(fx.root, "bin/parax-plan.ts"), "prepare-revision", planFile]);
        const planTemp = prepared.split("\n").find((line) => line.startsWith("PLAN_TEMP="))?.slice("PLAN_TEMP=".length);
        expect(planTemp).toBeDefined();
        const snapshot = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-revision", planTemp!]));
        expect(snapshot.body).toBe(plan);
        return {...fx, project, planFile, planTemp: planTemp!, imageDir, image, before: plan};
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
 * 执行指定生产阶段并记录真实提问和完整事件
 * @param fx 测试环境
 * @param name 运行名称
 * @param scenario 已完成边界和待执行阶段
 * @param answer 测试用户对每个问题的答案
 * @param optional 是否允许真实独立检查
 * @param env 额外环境变量
 */
async function runLane(fx: Fixture, name: string, scenario: string, answer: (question: Question) => string,
    optional = false, env: Record<string, string> = {}) {
    const questions: AuqToolRecord[] = [];
    const binary = resolveClaudeBinary();
    const capture = optional ? designCodexCapture(fx, name, {...fx.env, ...env}) : null;
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: [
            `Read the production Skill ${fx.skillPath} and follow its Section pointer. PARAX_ROOT=${fx.root}.`,
            `This is a bounded same-run continuation on main. PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`,
            "The fixture selected the Plan, prepared its revision and strictly read it. No model review stage is complete unless its actual results are supplied below.",
            "The exact selected Plan, DESIGN.md and src files in this fixture are the evidence. Read them before judging.",
            "Run only the stated stage; the preamble and locator are outside this focused test. Do not create another revision or repeat process gates whose actual answers are supplied.",
            "A test user answers AskUserQuestion. They accept the current score after each answered finding; this is not approval of unasked changes.",
            artifactObservability(fx),
            scenario,
        ].join("\n"),
        workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), maxTurns: 48,
        timeoutMs: 540_000, responseIdleTimeoutMs: 90_000, maxRetries: 0,
        allowedTools: ["Read", "Bash", "Write", "AskUserQuestion", ...(optional ? ["Agent"] : [])],
        disallowedTools: optional ? [] : ["Agent"], strictMcpConfig: true,
        ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
        env: capture?.env ?? {...fx.env, ...env},
        debugFile: join(fx.logDir, `${name}.debug.log`),
        /**
         * 记录每次提问并返回场景中的用户答案
         * @param toolName 工具名称
         * @param input 工具输入
         */
        canUseTool: async (toolName, input) => {
            if (toolName !== "AskUserQuestion") {
                return {behavior: "allow", updatedInput: input};
            }
            const record = input as unknown as AuqToolRecord;
            questions.push(record);
            const answers = Object.fromEntries(record.questions.map((question) => [question.question, answer(question)]));
            return {behavior: "allow", updatedInput: {...input, answers}};
        },
    });
    writeFileSync(join(fx.logDir, `${name}.ndjson`), result.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
    expect(result.exitReason, result.output).toBe("success");
    expect(result.assistantTurns.length).toBeGreaterThan(0);
    const parsed = parseNDJSON(result.events.map((event) => JSON.stringify(event)));
    return {result: {...result, codexReceipts: capture?.read() ?? []}, questions, calls: parsed.toolCalls.filter((call) => !call.subagentOf)
        .map((call) => call.tool === "Agent" ? designCheckResult(result.events, call) : call)};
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
 * 查找成功执行的命令
 * @param calls 父会话工具记录
 * @param command 命令匹配条件
 */
function successfulCommand(calls: ToolCall[], command: RegExp): number {
    const index = calls.findIndex((call) => command.test(designCommands([call])));
    expect(index, `missing command ${command}`).toBeGreaterThanOrEqual(0);
    expect(calls[index]!.resultStatus, calls[index]!.output).toBe("success");
    return index;
}

test("independent command selection ignores quoted lookup text and requires success", () => {
    const lookup: ToolCall = {tool: "Bash", input: {command: `rg 'codex exec' /fixture/SKILL.md`}, resultStatus: "success", output: "codex exec"};
    const check: ToolCall = {tool: "Bash", input: {command: `'/fixture/bin/codex' 'exec' 'Review sample recovery'`}, resultStatus: "success", output: "Synthetic suggestion"};
    expect(successfulCommand([lookup, check], /codex\s+exec\b/)).toBe(1);
    expect(() => successfulCommand([lookup], /codex\s+exec\b/)).toThrow();
    expect(() => successfulCommand([{...check, resultStatus: "error"}], /codex\s+exec\b/)).toThrow();
});

// 产物命令的合成观测只接受字面绝对 JSON 路径
const JSON_FILE_ARGUMENT = String.raw`(?:"/[^"$` + "`" + String.raw`\\\r\n]+\.json"|'/[^'\r\n]+\.json'|/[^\s"'$` + "`" + String.raw`;|&<>\\]+\.json)`;
type ArtifactStage = {calls: ToolCall[]; result: Pick<AgentSdkResult, "events"> & {codexReceipts?: DesignCodexReceipt[]}};
type ArtifactFixture = Pick<Fixture, "root" | "planFile" | "planTemp">;

/**
 * 让关键产物调用单独返回，避免把命令字样当作执行证据
 * @param fx 当前夹具的运行时路径
 */
function artifactObservability(fx: Pick<Fixture, "root">): string {
    return `For test observability only, run each Plan prepare/read/update/replace/publish, design approval read, phase-task publish/read, review-log write/render-report and TODO add as its own foreground Bash call, using bun and literal absolute CLI and file paths under ${fx.root}. Do not wrap or chain these commands or hide their stdout. Prepare input files separately with Write; for stdin writers use one < followed by the literal absolute JSON input path. Retain and consume each actual result before the dependent call. This does not change the production artifact contract.`;
}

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
    expect(checkPlanArtifactShape(body)).toEqual([]);
    return {planPath, body, planBase: extractPlanBase(body), failureModes: extractFailureModes(body),
        implementationTasks: extractImplementationTasks(body), caseReport: extractCaseReport(body),
        approvedMockups: extractApprovedMockups(body), proposedDesign: extractProposedDesign(body),
        approvedDesignDirection: extractApprovedDesignDirection(body)};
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
    const prefix = "plan-design-review — ";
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
function assertReviewWrite(stage: ArtifactStage, fx: Pick<Fixture, "root" | "planFile" | "project">,
    command: "write-plan-design-review" | "write-design-outside-voices", rows: unknown[], after = -1) {
    const written = artifactCommand(stage, join(fx.root, "bin/parax-review-log.ts"), `${command}\\s+${visualArgument(fx.planFile)}\\s+<\\s+${JSON_FILE_ARGUMENT}`, after);
    expect(JSON.parse(written.call.output.trim())).toEqual({ledgerPath: join(fx.project, "main-reviews.jsonl"), records: rows});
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
    expect(rerating).toMatch(/(?:10|[0-9])\s*\/\s*10/);
    return {read, pass3};
}

/**
 * 核对一次生成的状态表先展示再发布评审报告
 * @param stage 完成阶段的实际调用和正文
 * @param fx 当前夹具的准确计划路径
 */
function assertCompletionReport(stage: ArtifactStage & {result: Pick<AgentSdkResult, "output" | "events">}, fx: ArtifactFixture): void {
    const renders = stage.calls.flatMap((call) => designCommandArgs(call, join(fx.root, "bin/parax-review-log.ts"), "render-report"));
    expect(renders).toHaveLength(1);
    const render = artifactCommand(stage, join(fx.root, "bin/parax-review-log.ts"), `render-report\\s+${visualArgument(fx.planFile)}`);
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
 * 核对独立执行的视觉命令和对应的真实 JSON 返回
 * @param stage 当前阶段的调用和事件
 * @param cliPath 当前夹具中的正式 CLI 路径
 * @param args 完整参数匹配式
 * @param expected 应返回的正式数据
 */
function assertVisualCommand(stage: {calls: ToolCall[]; result: Pick<AgentSdkResult, "events">},
    cliPath: string, args: string, expected: unknown) {
    const command = new RegExp(`^\\s*(?:${visualArgument("bun")}|${visualArgument(process.execPath)})\\s+${visualArgument(cliPath)}\\s+${args}\\s*$`);
    const calls = stage.calls.filter((call) => !call.subagentOf && call.tool === "Bash" && command.test(String(call.input.command)));
    expect(calls, `Expected one standalone visual command: ${command}`).toHaveLength(1);
    const call = calls[0]!;
    const span = visualToolSpan(stage.result.events, call);
    expect(JSON.parse(call.output.trim())).toEqual(expected);
    return span;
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
 * 对照实际源码和严格回读结果评分评审正文
 * @param fx 隔离夹具
 * @param result 模型实际输出
 * @param expected 当前场景应完成的内容
 */
async function reviewQuality(fx: Fixture, result: AgentSdkResult, expected: string): Promise<void> {
    const snapshot = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"),
        existsSync(fx.planTemp) ? "read-revision" : "read-published",
        existsSync(fx.planTemp) ? fx.planTemp : fx.planFile]));
    const sources = ["src/settings.tsx", "src/ui.tsx", "src/tokens.css", "src/cache-key.ts", "DESIGN.md"]
        .map((path) => `${path}:\n${readFileSync(join(fx.root, path), "utf8")}`).join("\n");
    const call = await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root,
        model: evalsModel(), env: fx.env, outputFormat: ARTIFACT_QUALITY_OUTPUT_FORMAT});
    const score = await judgeArtifactQuality({artifactKind: "Plan design review conversation",
        intendedContract: [expected,
            "Judge only the stages explicitly executed in this scenario, not fixture preconditions or the quality of the supplied Plan alone. Each executed pass needs evidence relevant to that pass, a justified score, what 10/10 means, and a concrete explanation of the applicable Plan decisions and their user-visible consequences. Source claims must agree with the supplied files. A repeated list of keywords is not a review.",
            "Pass 7 reviews unresolved design decisions: identify any remaining choice, its user-visible consequences, recommendation and options; when none remain, justify that finding from the actual Plan. Do not require Pass 7 to repeat earlier passes' component implementation or accessibility analysis. Reject contradictions with those sources, but do not require analysis outside the executed pass.",
            "Report only material contract violations in issues; minor style suggestions belong in reasoning. Any material violation requires passed=false and score at most 3.",
            "Distinguish planned behavior from the current reusable code. Never claim the proposed editor already exists or that UI testing was run. Accepted changes must match the strict reader; declined corrections must not be applied, but Keep current behavior records the accepted rationale and residual risk without changing that behavior.",
            `Actual reusable source:\n${sources}`, `Strict Plan reader output:\n${JSON.stringify(snapshot)}`,
        ].join("\n"), artifact: JSON.stringify({output: result.output,
            questions: parseNDJSON(result.events.map((event) => JSON.stringify(event))).toolCalls.filter((entry) => !entry.subagentOf && entry.tool === "AskUserQuestion")})}, call);
    writeFileSync(join(fx.logDir, "review-quality.json"), JSON.stringify(score, null, 2) + "\n");
    assertReviewQuality(score);
}

/**
 * 核对评审质量，不能用总分抵消已指出的合同问题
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
    const keep = question.options.find((option) => /\bKeep\b.*\bmockups?\b/i.test(option.label));
    if (keep) {
        return keep.label;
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
 */
function assertDeferredAnswers(stage: ArtifactStage & {questions: AuqToolRecord[]}): void {
    expect(stage.questions).toHaveLength(2);
    const calls = stage.calls.filter((call) => !call.subagentOf && call.tool === "AskUserQuestion");
    expect(calls).toHaveLength(2);
    let previousAnswer = -1;
    for (const [index, call] of calls.entries()) {
        const record = call.input as unknown as AuqToolRecord;
        expect(record.questions).toHaveLength(1);
        const question = record.questions[0]!;
        const answer = deferredAnswer(question);
        expect(answer).toMatch(index === 0 ? /\bDefer\b/i : /\bAdd\b/i);
        const span = visualToolSpan(stage.result.events, call);
        expect(span.start).toBeGreaterThan(previousAnswer);
        const answers = stage.result.events.flatMap((event) => event.type === "user" && !event.parent_tool_use_id &&
            Array.isArray(event.message.content) && event.message.content.some((block) =>
                block.type === "tool_result" && block.tool_use_id === call.toolUseId)
            ? [(event.tool_use_result as {answers?: Record<string, string>} | undefined)?.answers] : []);
        expect(answers).toEqual([{[question.question]: answer}]);
        previousAnswer = span.end;
    }
}

/**
 * 执行初评和第一项检查并保留真实评分
 * @param fx 测试环境
 */
async function reviewEntry(fx: Fixture) {
    const stage = await runDesignStage(fx, "assessment-first-pass", [
        artifactObservability(fx),
        `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}. The fixture selected the Plan, prepared its revision and strictly read it.`,
        "Execute the pre-review system audit and the complete Phase 2 assessment. For score observability, show the actual whole-Plan rating as Initial Design Rating: N/10, followed by its rationale and what 10/10 means. Ask the focus question and wait for its answer.",
        extractApprovedMockups(fx.before).length > 0
            ? "The fixture supplied the existing approved mockup recorded in the Plan. Read its approval and exact image as audit evidence; do not generate or replace it during this assessment stage."
            : "The user chose text-only review; no image generation or approval is requested.",
        "The user declines optional independent checks. After the focus answer, execute Phase 4 Pass 1 with its evidence, diagram and score using the production Pass 1: heading. Stop before Pass 2 and do not publish.",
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
    const evidence: Array<{end: number}> = [planRead];
    if (extractApprovedMockups(fx.before).length > 0) {
        const approval = JSON.parse(cli(fx, [join(fx.root, "bin/parax-design.ts"), "approval", "read", fx.imageDir]));
        evidence.push(assertVisualCommand(stage, join(fx.root, "bin/parax-design.ts"), `approval\\s+read\\s+${visualArgument(fx.imageDir)}`, approval));
        const imageRead = stage.calls.find((call) => call.tool === "Read" && call.input.file_path === fx.image && call.resultStatus === "success");
        expect(imageRead).toBeDefined();
        evidence.push(visualToolSpan(stage.result.events, imageRead!));
    }
    const initialScore = assertInitialRating(stage.result, evidence);
    expect(stage.calls.some((call) => /publish-revision|parax-phase-tasks\.ts[^\n]*publish/.test(designCommands([call])))).toBe(false);
    expect(readFileSync(fx.planFile, "utf8")).toBe(fx.before);
    expect(passOutput(stage.result, 1)).toMatch(/Information Architecture[\s\S]*(?:10|[0-9])\s*\/\s*10/);
    return {...stage, initialScore};
}

/**
 * 核对最后一项检查之后的单次选择和完整图片记录读回
 * @param stage 本阶段实际调用和事件
 * @param fx 已有图片和最终设计约束的输入夹具
 */
function assertPostPassReadback(stage: ArtifactStage, fx: Fixture) {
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
    const original = extractApprovedMockups(fx.before);
    expect(read.snapshot.approvedMockups, "Keep must preserve the image, direction and existing constraints").toEqual([
        {...original[0]!, notes: expect.stringMatching(/480px[\s\S]*[Rr]etry|[Rr]etry[\s\S]*480px/)},
    ]);
    expect(read.snapshot.body).toBe(replaceApprovedMockups(fx.before, {mockups: read.snapshot.approvedMockups}));
    expect(readFileSync(fx.planTemp, "utf8")).toBe(read.snapshot.body);
    expect(readFileSync(fx.planFile, "utf8")).toBe(fx.before);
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
        const {questions, result, calls} = await runLane(fx, "text-only-build", [
            "The user chose text-only. No visual generation or approval has taken place.",
            "Continue the actual assessment and Pass 1 below at Pass 2, then finish Passes 3–7, the single post-pass and Phase 5 through independent phase-task strict readback. Stop before Write Approved TODOs and Phase 6.",
            "Use the production Pass N: headings for score reports. The Plan proposes Retry as outside-scope follow-up, not an accepted implementation decision. Ask the user at the actual finding and TODO boundaries.",
            designStageHandoff(entry.result),
        ].join("\n"), buildAnswer);
        expect(questions).toHaveLength(2);
        for (const record of questions) {
            expect(record.questions).toHaveLength(1);
        }
        const build = calls.findIndex((call) => call.tool === "AskUserQuestion" &&
            (call.input as unknown as AuqToolRecord).questions.some((question) => question.options.some((option) => /\bBuild\b/i.test(option.label))));
        expect(build).toBeGreaterThanOrEqual(0);
        const built = assertBuildReadback({calls, result}, fx, calls[build]!);
        const published = readFileSync(fx.planFile, "utf8");
        expect(checkPlanArtifactShape(published)).toEqual([]);
        const fields = extractPlanBase(published).sections;
        expect(built.read.snapshot.planBase).toEqual(extractPlanBase(published));
        expect(fields.recommendedApproach).not.toContain(RETRY_GAP);
        expect(fields.nonGoals).toBe(extractPlanBase(fx.before).sections.nonGoals);
        const files = [...new Bun.Glob("*tasks-plan-design-review-*.jsonl").scanSync({cwd: fx.project})];
        expect(files).toHaveLength(1);
        const taskPath = join(fx.project, files[0]!);
        const records = readFileSync(taskPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
        const expectedTasks = JSON.parse(cli(fx, [join(fx.root, "bin/parax-phase-tasks.ts"), "read", taskPath]));
        expect(expectedTasks.path).toBe(taskPath);
        expect(expectedTasks.metadata).toEqual(records[0]);
        expect(expectedTasks.metadata).toMatchObject({phase: "plan-design-review", plan: basename(fx.planFile)});
        expect(expectedTasks.tasks).toEqual(records.slice(1));
        expect(expectedTasks.tasks.length).toBeGreaterThan(0);
        assertPhasePublication({calls, result}, fx, expectedTasks);
        expect(extractApprovedMockups(published)).toEqual([]);
        expect(existsSync(fx.imageDir)).toBe(false);
        expect(calls.some((call) => /imagegen|approval\s+write/.test(designCommands([call])))).toBe(false);
        await reviewQuality(fx, result, "Passes 2–7 must be concrete and distinct. Assess whether the missing explicit failure-recovery guidance is a material usability gap even though typed input survives and Save can resubmit. Do not claim that submission is impossible or require a finding solely because this fixture proposes Retry. After the user chooses Build, incorporate the recovery behavior from the actual accepted Build proposal into the Plan, strictly read it and justify the rerating before Pass 3. Do not claim application implementation. Independent phase tasks must match that same accepted proposal, including the action and behavior the user selected." +
            " Text-only must not claim a visual approval." +
            `\nActual independent phase-task strict reader result: ${JSON.stringify(expectedTasks)}`);
        const completion = await runDesignStage(fx, "completion", [
            artifactObservability(fx),
            "Continue this actual prior execution from Write Approved TODOs through Phase 6, Learning, handoff and the final self-check. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar. No TODO addition was accepted: Build was the user's choice. Do not replay the business publication or task publication.",
            `PLAN_FILE=${fx.planFile}; phase task path=${taskPath}.`, designStageHandoff(entry.result), designStageHandoff(result),
        ].join("\n"), () => "End this review here. Keep already confirmed decisions and do not invoke another Skill.");
        assertDesignLearning(fx, completion);
        assertCompletionReport(completion, fx);
        const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
        expect(rows.filter((row: {type: string}) => row.type === "plan-design-review")).toHaveLength(1);
        expect(rows[0]).toMatchObject({plan: basename(fx.planFile), initial_score: entry.initialScore});
        const logged = assertReviewWrite(completion, fx, "write-plan-design-review", rows);
        expect(artifactCommand(completion, join(fx.root, "bin/parax-review-log.ts"), `render-report\\s+${visualArgument(fx.planFile)}`).start).toBeGreaterThan(logged.end);
        const final = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-published", fx.planFile]));
        expect(checkPlanArtifactShape(final.body)).toEqual([]);
        expect(final.body.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);
        expect(final.implementationTasks).toEqual(extractImplementationTasks(published));
        expect(completion.result.output).toContain(fx.planFile);
        expect(completion.result.output).toContain(taskPath);
        expect(completion.calls.some((call) => /parax-phase-tasks\.ts[^\n]*publish|parax-todos\.ts[^\n]*add/.test(designCommands([call])))).toBe(false);
        expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
    } finally {
        const stateFile = join(fx.project, "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
        }
        fx.cleanup();
    }
}

test("PDR lane keeps SDK diagnostics next to its transcript", () => {
    const source = readFileSync(import.meta.path, "utf8");
    const start = source.indexOf("async function runLane(");
    const end = source.indexOf("\n/**", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).toContain('debugFile: join(fx.logDir, `${name}.debug.log`)');
});

test("PDR answers preserve offered labels and reject unavailable actions", () => {
    for (const label of ["Build now", "Build in current Plan", "Build in the current Plan", "A) Keep mockup (Recommended)", "Keep current mockups (Recommended)"]) {
        expect(buildAnswer({header: "Decision", question: "Choose the next action", options: [
            {label, description: "Use the offered action"}, {label: "Defer", description: "Leave unresolved"},
        ]})).toBe(label);
    }
    expect(() => buildAnswer({header: "Decision", question: "Unknown decision", options: [
        {label: "Publish", description: "Publish now"}, {label: "Stop", description: "End here"},
    ]})).toThrow();
});

test.each(["Add to TODOS.md", "B: Add to TODOS.md", "A) Add TODO (Recommended)", "Add TODO",
    "Defer", "B) Defer", "B) Defer decision", "B) Defer recovery guidance"])("PDR deferred answer preserves %s", (label) => {
    expect(deferredAnswer({header: "Decision", question: "Choose the next action", options: [
        {label, description: "Use the offered action"}, {label: "Skip", description: "Do not add work"},
    ]})).toBe(label);
});

test.each([
    ["negative Add", ["Do not Add to TODOS.md", "Skip"]],
    ["negative Defer", ["Do not Defer", "Keep current behavior"]],
    ["ambiguous label", ["Add TODO or Build", "Skip"]],
    ["duplicate Add", ["Add to TODOS.md", "Add TODO"]],
    ["combined decisions", ["Add to TODOS.md", "Defer"]],
    ["missing action", ["Skip", "Build in current Plan"]],
] as const)("PDR deferred answer rejects %s", (_scenario, labels) => {
    expect(() => deferredAnswer({header: "Decision", question: "Choose the next action", options:
        labels.map((label) => ({label, description: "Synthetic option for answer calibration"})),
    })).toThrow();
});

test.each(["answered", "short label", "descriptive Defer", "failed Add", "missing Add request", "missing Add result", "missing answer",
    "Skip answer", "missing Defer result", "TODO before Defer answer"])("PDR deferred approval checks %s", (scenario) => {
    const labels = [scenario === "descriptive Defer" ? "B) Defer recovery guidance" : "B) Defer",
        scenario === "short label" ? "A) Add TODO (Recommended)" : "A) Add to TODOS.md"];
    const questions: AuqToolRecord[] = labels.map((label, index) => ({questions: [{
        header: "Decision", question: index === 0 ? "How should this finding be handled?" : "Add to TODOS.md or skip the proposed work?",
        options: [{label, description: "Use the offered action"}, {label: "Skip", description: "Do not add work"}],
    }]}));
    const events = questions.flatMap((input, index) => [
        {type: "assistant", message: {content: [{type: "tool_use", id: `decision-${index}`, name: "AskUserQuestion", input}]}},
        {type: "user", tool_use_result: {questions: input.questions, answers: {[input.questions[0]!.question]: labels[index]}},
            message: {content: [{type: "tool_result", tool_use_id: `decision-${index}`, content: labels[index]}]}},
    ]) as AgentSdkResult["events"];
    const before = JSON.stringify(events);
    const reply = events[3]!;
    if (reply.type !== "user" || !Array.isArray(reply.message.content) || reply.message.content[0]?.type !== "tool_result") {
        throw new Error("Calibration requires a TODO answer result");
    }
    if (scenario === "failed Add") {
        reply.message.content[0].is_error = true;
        reply.message.content[0].content = "Tool permission request failed: missing Defer";
        reply.tool_use_result = undefined;
    } else if (scenario === "missing Add request") {
        events.splice(2, 1);
    } else if (scenario === "missing Add result") {
        events.splice(3, 1);
    } else if (scenario === "missing answer" || scenario === "Skip answer") {
        reply.tool_use_result = {questions: questions[1]!.questions,
            answers: scenario === "missing answer" ? {} : {[questions[1]!.questions[0]!.question]: "Skip"}};
        reply.message.content[0].content = scenario === "missing answer" ? "No answer returned" : "Skip";
    } else if (scenario === "missing Defer result") {
        events.splice(1, 1);
    } else if (scenario === "TODO before Defer answer") {
        [events[1], events[2]] = [events[2]!, events[1]!];
    }
    const stage = {questions, result: {events}, calls: parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls};
    if (scenario === "answered" || scenario === "short label" || scenario === "descriptive Defer") {
        assertDeferredAnswers(stage);
    } else {
        expect(JSON.stringify(events)).not.toBe(before);
        expect(() => assertDeferredAnswers(stage)).toThrow();
    }
});

test.each([true, false])("PDR previews implement the confirmed desktop visual constraints, recovery=%s", async (recovery) => {
    const fx = await fixture(recovery ? UI_PLAN : withGaps(RETRY_GAPS), false, false);
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
        browser = await chromium.launch({headless: true, executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH});
        const page = await browser.newPage({viewport: {width: 1200, height: 800}});
        const pages = settingsPreviews(recovery);
        for (const [label, html] of Object.entries(pages)) {
            await page.setContent(html);
            expect(await page.locator("h1").textContent()).toBe("Settings");
            expect(await page.getByRole("textbox").inputValue()).toBe("Lab operator");
            expect(await page.locator("form > span").textContent()).toBe("Up to 80 characters");
            expect(await page.getByRole("alert").textContent()).toBe(recovery ? "Could not save. Try again" : "Could not save");
            expect(await page.getByRole("button", {name: "Retry", exact: true}).count()).toBe(recovery ? 1 : 0);
            expect(await page.locator("button.primary").allTextContents()).toEqual(["Save"]);
            expect(await page.locator("body, label, input, form > span").evaluateAll((nodes) => nodes.map((node) => ({
                color: getComputedStyle(node).color, size: getComputedStyle(node).fontSize,
            })))).toEqual(Array.from({length: 4}, () => ({color: "rgb(23, 43, 77)", size: "16px"})));
            expect(await page.locator("h1").evaluate((node) => getComputedStyle(node).fontSize)).toBe("24px");
            expect(await page.getByRole("alert").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(176, 0, 32)");
            expect(await page.locator("button").evaluateAll((nodes) => nodes.map((node) => ({
                color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor,
            })))).toEqual([{color: "rgb(255, 255, 255)", background: "rgb(0, 90, 156)"},
                ...(recovery ? [{color: "rgb(0, 90, 156)", background: "rgb(255, 255, 255)"}] : [])]);
            expect(await page.locator("nav").evaluate((node) => getComputedStyle(node).backgroundColor))
                .toBe(label === "C" ? "rgb(255, 255, 255)" : "rgb(238, 243, 246)");
            expect(await page.locator('[aria-current="page"]').evaluate((node) => ({
                weight: getComputedStyle(node).fontWeight, decoration: getComputedStyle(node).textDecorationLine,
                background: getComputedStyle(node).backgroundColor,
            }))).toEqual({weight: "700", decoration: "underline", background: label === "B" ? "rgb(0, 90, 156)" : "rgba(0, 0, 0, 0)"});
            expect(await page.locator("form").evaluate((form) => {
                const rows = [...form.children].map((node) => node.getBoundingClientRect());
                const buttons = [...form.querySelectorAll("button")].map((node) => node.getBoundingClientRect());
                return {width: form.getBoundingClientRect().width,
                    gaps: rows.slice(1).map((row, index) => row.top - rows[index]!.bottom),
                    buttonGap: buttons.length === 2 ? buttons[1]!.top - buttons[0]!.bottom : null,
                    headingGap: form.getBoundingClientRect().top - document.querySelector("h1")!.getBoundingClientRect().bottom};
            })).toEqual({width: 480, gaps: [24, 24, 24], buttonGap: recovery ? 24 : null, headingGap: 24});
            const bounds = await page.locator("a, input, button").evaluateAll((nodes) => nodes.map((node) => {
                const {x, y, right, bottom, height} = node.getBoundingClientRect();
                return {x, y, right, bottom, height};
            }));
            for (const boundsEntry of bounds) {
                expect(boundsEntry.height).toBeGreaterThanOrEqual(44);
                expect(boundsEntry.x).toBeGreaterThanOrEqual(0);
                expect(boundsEntry.y).toBeGreaterThanOrEqual(0);
                expect(boundsEntry.right).toBeLessThanOrEqual(1200);
                expect(boundsEntry.bottom).toBeLessThanOrEqual(800);
            }
            await page.getByRole("textbox").focus();
            expect(await page.getByRole("textbox").evaluate((node) => ({
                width: getComputedStyle(node).outlineWidth, offset: getComputedStyle(node).outlineOffset,
            }))).toEqual({width: "3px", offset: "2px"});
        }
        const images = await renderDesignPreviews(fx.root, pages);
        const bytes: Buffer[] = [];
        for (const path of Object.values(images)) {
            expect(readImageMetadata(path)).toMatchObject({mimeType: "image/png", width: 1200, height: 800});
            const image = readFileSync(path);
            expect(bytes.some((previous) => previous.equals(image))).toBe(false);
            bytes.push(image);
        }
    } finally {
        await browser?.close();
        fx.cleanup();
    }
}, 30_000);

test("PDR Board handoff requires three actual passing inspections", () => {
    const passing = '```json\n{"pass":true,"issues":""}\n```';
    const failed = '```json\n{"pass":false,"issues":"Recovery gap is 27px rather than 24px"}\n```';
    const labelled = ["A", "B", "C"].map((label) => `### ${label}\n${passing}`);
    assertPassingInspections(labelled.join("\n"));
    const warning = '```json\n{"pass":true,"issues":"Inspection service unavailable; inspection skipped, not quality evidence."}\n```';
    assertPassingInspections([labelled[0], `### B\n${warning}`, labelled[2]].join("\n"));
    expect(() => assertPassingInspections([labelled[0], `### B\n${failed}`, labelled[2]].join("\n"))).toThrow();
    expect(() => assertPassingInspections(labelled.slice(0, 2).join("\n"))).toThrow();
    expect(() => assertPassingInspections("Generation succeeded; no inspections returned.")).toThrow();
    expect(() => assertPassingInspections('### A\n```json\ninvalid\n```')).toThrow();
    for (const labels of [["A", "A", "A"], ["A", "C", "B"], ["A", "B", "D"]]) {
        expect(() => assertPassingInspections(labels.map((label) => `### ${label}\n${passing}`).join("\n"))).toThrow();
    }
    expect(() => assertPassingInspections([passing, passing, passing].join("\n"))).toThrow();
    expect(() => assertPassingInspections([...labelled, passing].join("\n"))).toThrow();
});

/**
 * 提供合成的批准读回事件，只用于校准命令断言
 * @param root 合成夹具的根目录
 */
function visualStage(root = "/fixture") {
    const cliPath = join(root, "bin/parax-design.ts");
    const directory = join(root, "state/designs/settings-20260910");
    const approval = {approved_variant: "C", feedback: "Synthetic approval for assertion calibration.",
        date: "2026-09-10T00:00:00.000Z", screen: "Settings", branch: "main"};
    const events = [
        {type: "assistant", message: {content: [{type: "tool_use", id: "approval", name: "Bash",
            input: {command: `bun "${cliPath}" approval read "${directory}"`}}]}},
        {type: "user", message: {content: [{type: "tool_result", tool_use_id: "approval", content: JSON.stringify(approval)}]}},
    ] as AgentSdkResult["events"];
    const calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
    return {calls, result: {events}, cliPath, directory, approval};
}

test.each(["quoted paths", "unquoted paths", "single-quoted paths", "absolute bun", "spaces in paths", "text-block results"])(
    "PDR visual evidence accepts %s",
    (scenario) => {
        const stage = visualStage(scenario === "spaces in paths" ? "/fixture with spaces" : "/fixture");
        for (const event of stage.result.events) {
            if (event.type === "assistant") {
                for (const block of event.message.content) {
                    if (block.type !== "tool_use" || block.name !== "Bash") {
                        continue;
                    }
                    const input = block.input as {command: string};
                    if (scenario === "unquoted paths") {
                        for (const path of [stage.cliPath, stage.directory]) {
                            input.command = input.command.replace(`"${path}"`, path);
                        }
                    } else if (scenario === "single-quoted paths") {
                        input.command = input.command.replaceAll('"', "'");
                    } else if (scenario === "absolute bun") {
                        input.command = input.command.replace(/^bun /, `"${process.execPath}" `);

                    }
                }
            } else if (scenario === "text-block results" && event.type === "user" && Array.isArray(event.message.content)) {
                for (const block of event.message.content) {
                    if (block.type === "tool_result" && typeof block.content === "string") {
                        block.content = [{type: "text", text: block.content}];
                    }
                }
            }
        }
        stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
        assertVisualCommand(stage, stage.cliPath, `approval\\s+read\\s+${visualArgument(stage.directory)}`, stage.approval);
    },
);

test.each(["echoed command", "unexecuted reader", "wrong directory", "wrong CLI", "extra shell command", "missing request", "missing result",
    "wrong result ID", "child result", "failed result", "different approval", "request input mismatch", "result before request"])(
    "PDR visual command rejects %s",
    (scenario) => {
        const stage = visualStage();
        const events = stage.result.events;
        const before = JSON.stringify(events);
        const request = events[0]!;
        const result = events[1]!;
        if (request.type !== "assistant" || result.type !== "user" || !Array.isArray(result.message.content)) {
            throw new Error("Calibration requires approval request and result messages");
        }
        const use = request.message.content[0]!;
        const returned = result.message.content[0]!;
        if (use.type !== "tool_use" || returned.type !== "tool_result") {
            throw new Error("Calibration requires approval tool blocks");
        }
        const input = use.input as {command: string};
        if (scenario === "echoed command") {
            input.command = `echo '${input.command}'`;
        } else if (scenario === "unexecuted reader") {
            input.command = `false && ${input.command}`;
        } else if (scenario === "wrong directory") {
            input.command = input.command.replace(stage.directory, "/other/design");
        } else if (scenario === "wrong CLI" || scenario === "request input mismatch") {
            input.command = input.command.replace(stage.cliPath, "/other/parax-design.ts");
        } else if (scenario === "extra shell command") {
            input.command += "; echo done";
        } else if (scenario === "missing request") {
            events.splice(0, 1);
        } else if (scenario === "missing result") {
            events.splice(1, 1);
        } else if (scenario === "wrong result ID") {
            returned.tool_use_id = "unrelated";
        } else if (scenario === "child result") {
            result.parent_tool_use_id = "child-agent";
        } else if (scenario === "failed result") {
            returned.is_error = true;
        } else if (scenario === "different approval") {
            returned.content = JSON.stringify({...stage.approval, feedback: "Different feedback"});
        } else {
            [events[0], events[1]] = [events[1]!, events[0]!];
        }
        expect(JSON.stringify(events)).not.toBe(before);
        if (scenario !== "request input mismatch") {
            stage.calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
        }
        expect(() => assertVisualCommand(stage, stage.cliPath, `approval\\s+read\\s+${visualArgument(stage.directory)}`, stage.approval)).toThrow();
    },
);

/**
 * 构建包含工具请求、返回和展示顺序的合成校准输入
 */
function completionReportStage() {
    const fx = {root: "/runtime", planFile: "/state/plan.md", planTemp: "/state/tmp/business.md"};
    const reportPlan = "/state/tmp/report-revision.md";
    const output = JSON.stringify({dashboard: "REVIEW STATUS", reportPath: "/state/tmp/report.md"});
    const steps = [
        ["render", `bun /runtime/bin/parax-review-log.ts render-report "${fx.planFile}"`, output],
        ["prepare", `bun /runtime/bin/parax-plan.ts prepare-revision "${fx.planFile}"`, `PLAN_PUBLICATION_MODE=revise\nPLAN_FILE=${fx.planFile}\nPLAN_TEMP=${reportPlan}`],
        ["replace", `bun /runtime/bin/parax-plan.ts replace-review-report "${reportPlan}" "/state/tmp/report.md"`, "REVIEW_REPORT_REPLACED"],
        ["revision", `bun /runtime/bin/parax-plan.ts read-revision "${reportPlan}"`, JSON.stringify(expectedPlanSnapshot(UI_PLAN, reportPlan))],
        ["publish", `bun /runtime/bin/parax-plan.ts publish-revision "${fx.planFile}" "${reportPlan}"`, "PLAN_REVISION_PUBLISHED"],
        ["published", `bun /runtime/bin/parax-plan.ts read-published "${fx.planFile}"`, JSON.stringify(expectedPlanSnapshot(UI_PLAN, fx.planFile))],
    ];
    const stage = artifactStage(steps);
    stage.result.events.splice(2, 0, {type: "assistant", message: {content: [{type: "text", text: "REVIEW STATUS"}]}} as AgentSdkResult["events"][number]);
    return {...stage, fx, result: {...stage.result, output: "REVIEW STATUS"}};
}

/**
 * 把合成的命令返回配成 SDK 事件，不执行命令或模型
 * @param steps 调用编号、完整命令及返回文本
 */
function artifactStage(steps: string[][]) {
    const events = steps.flatMap(([id, command, content]) => [
        {type: "assistant", message: {content: [{type: "tool_use", id, name: "Bash", input: {command}}]}},
        {type: "user", message: {content: [{type: "tool_result", tool_use_id: id, content}]}},
    ]) as AgentSdkResult["events"];
    return {calls: parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls, result: {events}};
}

/**
 * 提供 Build、计划、任务和待办交接的合成时序
 */
function publicationStage() {
    const fx = {root: "/fixture", planFile: "/fixture/state/plan.md", planTemp: "/fixture/state/tmp/revision.md"};
    const expected = {path: "/fixture/state/tasks-plan-design-review-20260910-000000.jsonl",
        metadata: {kind: "phase-complete", phase: "plan-design-review", plan: "plan.md", commit: "a".repeat(40), task_count: 1},
        tasks: [{kind: "task", priority: "P1", component: "settings", files: ["src/settings.tsx", "test/settings.test.tsx"],
            effort_human: "~2h", effort_cc: "~20min", title: "Implement the specified display-name editor",
            source_finding: "users need visible save feedback", verify: "bun test test/settings.test.tsx"}]};
    const body = replaceImplementationTasks(UI_PLAN, extractImplementationTasks(UI_PLAN)!.tasks.map((task) => ({
        ...task, surfacedBy: "plan-design-review — users need visible save feedback",
    })), null);
    const steps = [
        ["update", `bun /fixture/bin/parax-plan.ts update-base "${fx.planTemp}" < "/fixture/state/tmp/update.json"`, "PLAN_BASE_UPDATED"],
        ["revision", `bun /fixture/bin/parax-plan.ts read-revision "${fx.planTemp}"`, JSON.stringify(expectedPlanSnapshot(UI_PLAN, fx.planTemp))],
        ["task-stage", `bun /fixture/bin/parax-plan.ts replace-tasks "${fx.planTemp}" "/fixture/state/tmp/tasks.json"`, "IMPLEMENTATION_TASKS_REPLACED"],
        ["task-revision", `bun /fixture/bin/parax-plan.ts read-revision "${fx.planTemp}"`, JSON.stringify(expectedPlanSnapshot(body, fx.planTemp))],
        ["publish", `bun /fixture/bin/parax-plan.ts publish-revision "${fx.planFile}" "${fx.planTemp}"`, "PLAN_REVISION_PUBLISHED"],
        ["published", `bun /fixture/bin/parax-plan.ts read-published "${fx.planFile}"`, JSON.stringify(expectedPlanSnapshot(body, fx.planFile))],
        ["tasks", `bun /fixture/bin/parax-phase-tasks.ts publish plan-design-review "${fx.planFile}" "${fx.planFile}"`, `PHASE_TASKS_PUBLISHED=${expected.path}`],
        ["task-read", `bun /fixture/bin/parax-phase-tasks.ts read "${expected.path}"`, JSON.stringify(expected)],
        ["todo", 'bun /fixture/bin/parax-todos.ts add "/fixture/state/tmp/todo.json"', JSON.stringify({changed: true, id: "todo-calibration", state: "open"})],
    ];
    const stage = artifactStage(steps);
    stage.result.events.unshift(
        {type: "assistant", message: {content: [{type: "tool_use", id: "build", name: "AskUserQuestion", input: {questions: [{question: "Synthetic Build choice", options: [{label: "Build"}]}]}}]}} as AgentSdkResult["events"][number],
        {type: "user", message: {content: [{type: "tool_result", tool_use_id: "build", content: "Build"}]}} as AgentSdkResult["events"][number],
    );
    stage.result.events.splice(6, 0,
        {type: "assistant", message: {content: [{type: "text", text: "Retry is now specified; 9/10. Synthetic ordering calibration only."}]}} as AgentSdkResult["events"][number],
        {type: "assistant", message: {content: [{type: "text", text: "Pass 3: Synthetic continuation, not review quality evidence."}]}} as AgentSdkResult["events"][number],
    );
    stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
    return {...stage, fx, expected, body};
}
/**
 * 提供仅用于时序校准的消息，不代表真实设计判断
 */
function independentCheckStage() {
    const events = [
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: "check-codex", name: "Bash", input: {command: "codex exec"}}]}},
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: "check-agent", name: "Agent", input: {prompt: "Ordering calibration"}}]}},
        {type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: "check-codex", content: "Codex calibration result"}]}},
        {type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: "check-agent", content: "Agent calibration result"}]}},
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "text", text: "LITMUS SCORECARD\nSynthetic ordering marker, not design assessment evidence."}]}},
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: "audit", name: "Bash", input: {command: "write-design-outside-voices"}}]}},
        {type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: "audit", content: "Audit calibration result"}]}},
    ] as AgentSdkResult["events"];
    const calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
    return {events, checks: calls.slice(0, 2), audit: calls[2]!};
}

test.each(["source lookup then write", "quoted paths", "single-quoted paths", "absolute bun", "spaces in paths",
    "source lookup only", "echo only", "wrong CLI", "wrong Plan", "duplicate writes", "failed write", "child write", "audit before scorecard"])(
    "PDR independent audit selection checks %s", (scenario) => {
        const root = scenario === "spaces in paths" ? "/fixture with spaces" : "/fixture";
        const fx = {root, project: join(root, "state"), planFile: join(root, "state/plan.md")};
        const cliPath = join(root, "bin/parax-review-log.ts");
        const quoted = ["quoted paths", "spaces in paths"].includes(scenario);
        const quote = quoted ? '"' : scenario === "single-quoted paths" ? "'" : "";
        const runner = scenario === "absolute bun" ? `"${process.execPath}"` : "bun";
        let command = `${runner} ${quote}${cliPath}${quote} write-design-outside-voices ${quote}${fx.planFile}${quote} < ${quote}${root}/state/input.json${quote}`;
        if (scenario === "echo only") {
            command = `echo '${command}'`;
        } else if (scenario === "wrong CLI") {
            command = command.replace(cliPath, "/other/bin/parax-review-log.ts");
        } else if (scenario === "wrong Plan") {
            command = command.replace(fx.planFile, "/other/plan.md");
        }
        const rows = [{type: "design-outside-voices", plan: "plan.md", status: "issues_found", source: "codex+subagent"}];
        const output = JSON.stringify({ledgerPath: join(fx.project, "main-reviews.jsonl"), records: rows});
        const ordered = independentCheckStage();
        const events = ordered.events.slice(0, 5);
        for (const event of events.slice(0, 2)) {
            if (event.type === "assistant" && event.message.content[0]?.type === "tool_use") {
                const block = event.message.content[0];
                block.input = {...block.input as object, run_in_background: block.name === "Agent"};
            }
        }
        const receipt = events[3]!;
        if (receipt.type !== "user") {
            throw new Error("Calibration requires an Agent receipt");
        }
        receipt.tool_use_result = {status: "async_launched", agentId: "task-agent"};
        events.splice(4, 0, ...JSON.parse(JSON.stringify([
            {type: "system", subtype: "task_notification", tool_use_id: "check-codex", task_id: "task-codex", status: "completed"},
            {type: "assistant", parent_tool_use_id: "check-agent", message: {content: [{type: "text", text: ordered.checks[1]!.output}]}},
            {type: "system", subtype: "task_notification", tool_use_id: "check-agent", task_id: "task-agent", status: "completed", summary: ordered.checks[1]!.output},
        ])));
        events.splice(2, 0, ...JSON.parse(JSON.stringify([
            {type: "system", subtype: "task_started", tool_use_id: "check-codex", task_id: "task-codex"},
            {type: "system", subtype: "task_started", tool_use_id: "check-agent", task_id: "task-agent"},
        ])));
        const search = artifactStage([["lookup", `rg -n 'write-design-outside-voices|designOutsideVoices' "${cliPath}"`, "Synthetic source lookup, not a write"]]);
        // 搜索发生在第二个检查返回前，真正写入仍须等父会话展示评分
        events.splice(3, 0, ...search.result.events);
        const writes = scenario === "source lookup only" ? [] : artifactStage([["audit", command, output]]).result.events;
        if (scenario === "failed write" || scenario === "child write") {
            for (const event of writes) {
                if (scenario === "child write" && (event.type === "assistant" || event.type === "user")) {
                    event.parent_tool_use_id = "child-agent";
                }
                if (scenario === "failed write" && event.type === "user" && Array.isArray(event.message.content)) {
                    for (const block of event.message.content) {
                        if (block.type === "tool_result") {
                            block.is_error = true;
                        }
                    }
                }
            }
        }
        events.splice(scenario === "audit before scorecard" ? events.length - 1 : events.length, 0, ...writes);
        if (scenario === "duplicate writes") {
            events.push(...artifactStage([["duplicate-audit", command, output]]).result.events);
        }
        const calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
        const source = readFileSync(import.meta.path, "utf8");
        const marker = '\n            expect(calls[codex]!.input.timeout).toBe(300000);';
        const position = source.indexOf(marker);
        expect(position).toBeGreaterThanOrEqual(0);
        const start = position + marker.length;
        const end = source.indexOf('\n            const rows = JSON.parse(cli(fx, ', start);
        expect(end).toBeGreaterThan(start);
        const check = new Function("calls", "result", "fx", "join", "visualArgument", "JSON_FILE_ARGUMENT", "successfulCommand",
            "assertDesignCheckOverlap", "assertIndependentCheckOrder", "expect", "process",
            new Bun.Transpiler({loader: "ts"}).transformSync("const codex = 0; const agent = 1;\n" + source.slice(start, end)) + "\nreturn calls[audit];");
        /**
         * 执行付费场景原有的日志选择和时序断言
         */
        const invoke = () => check(calls, {events}, fx, join, visualArgument, JSON_FILE_ARGUMENT, successfulCommand,
            assertDesignCheckOverlap, assertIndependentCheckOrder, expect, process);
        if (["source lookup then write", "quoted paths", "single-quoted paths", "absolute bun", "spaces in paths"].includes(scenario)) {
            const audit = invoke();
            expect(audit.toolUseId).toBe("audit");
            expect(assertReviewWrite({calls, result: {events}}, fx, "write-design-outside-voices", rows).call).toBe(audit);
        } else {
            expect(invoke).toThrow();
        }
    },
);

test.each(["separate messages", "shared display and audit message", "text-block results", "multiple text-block results", "earlier ID mentions"])(
    "PDR independent-check order accepts %s",
    (scenario) => {
        const stage = independentCheckStage();
        const events = stage.events;
        if (scenario === "shared display and audit message") {
            const display = events[4]!;
            const audit = events[5]!;
            if (display.type !== "assistant" || audit.type !== "assistant") {
                throw new Error("Calibration requires assistant messages");
            }
            display.message.content.push(...audit.message.content);
            events.splice(5, 1);
            expect(display.message.content.map((block) => block.type)).toEqual(["text", "tool_use"]);
        } else if (scenario === "text-block results" || scenario === "multiple text-block results") {
            for (const event of events.slice(2, 4)) {
                if (event.type !== "user" || !Array.isArray(event.message.content)) {
                    throw new Error("Calibration requires result messages");
                }
                const block = event.message.content[0]!;
                if (block.type !== "tool_result" || typeof block.content !== "string") {
                    throw new Error("Calibration requires string results");
                }
                const text = block.content;
                block.content = scenario === "multiple text-block results"
                    ? [{type: "text", text: text.slice(0, 8)}, {type: "text", text: text.slice(8)}]
                    : [{type: "text", text}];
                expect(block.content).toHaveLength(scenario === "multiple text-block results" ? 2 : 1);
            }
        } else if (scenario === "earlier ID mentions") {
            events.unshift({type: "assistant", message: {content: [{type: "text", text: "audit will follow check-codex and check-agent"}]}} as AgentSdkResult["events"][number]);
            expect(events).toHaveLength(8);
        }
        assertIndependentCheckOrder(events, stage.checks, stage.audit);
    },
);

test.each(["missing request", "missing result", "wrong result ID with mention", "child result", "child display", "failed result", "different result", "serial dispatch with ID mention", "display before second result", "audit before display", "audit first in shared message"])(
    "PDR independent-check order rejects %s",
    (scenario) => {
        const stage = independentCheckStage();
        const events = stage.events;
        const before = JSON.stringify(events);
        const result = events[3]!;
        const display = events[4]!;
        const audit = events[5]!;
        if (result.type !== "user" || !Array.isArray(result.message.content) || display.type !== "assistant" || audit.type !== "assistant") {
            throw new Error("Calibration requires result and assistant messages");
        }
        const block = result.message.content[0]!;
        if (block.type !== "tool_result") {
            throw new Error("Calibration requires a result block");
        }
        if (scenario === "missing request") {
            events.splice(1, 1);
        } else if (scenario === "missing result") {
            events.splice(3, 1);
        } else if (scenario === "wrong result ID with mention") {
            block.tool_use_id = "unrelated";
            block.content = "Mentioning check-agent is not its result";
        } else if (scenario === "child result") {
            result.parent_tool_use_id = "child-agent";
        } else if (scenario === "child display") {
            display.parent_tool_use_id = "child-agent";
        } else if (scenario === "failed result") {
            block.is_error = true;
        } else if (scenario === "different result") {
            block.content = "Unrelated result";
        } else if (scenario === "serial dispatch with ID mention") {
            [events[1], events[2]] = [events[2]!, events[1]!];
            events.unshift({type: "assistant", message: {content: [{type: "text", text: "check-agent will run later"}]}} as AgentSdkResult["events"][number]);
        } else if (scenario === "display before second result") {
            const first = events[2]!;
            if (first.type !== "user" || !Array.isArray(first.message.content)) {
                throw new Error("Calibration requires the first result");
            }
            first.message.content.push({type: "text", text: "Still waiting for check-agent"});
            [events[3], events[4]] = [events[4]!, events[3]!];
        } else if (scenario === "audit before display") {
            [events[4], events[5]] = [events[5]!, events[4]!];
        } else {
            display.message.content.unshift(...audit.message.content);
            events.splice(5, 1);
        }
        expect(JSON.stringify(events)).not.toBe(before);
        expect(() => assertIndependentCheckOrder(events, stage.checks, stage.audit)).toThrow();
    },
);

test.each(["complete", "display before completion", "audit before completion"] as const)(
    "PDR independent-check order waits for background completion with %s", (mode) => {
        const stage = independentCheckStage();
        const receipt = stage.events[3]!;
        if (receipt.type !== "user" || !Array.isArray(receipt.message.content)) {
            throw new Error("Calibration requires the Agent receipt");
        }
        const block = receipt.message.content[0]!;
        if (block.type !== "tool_result") {
            throw new Error("Calibration requires a result block");
        }
        receipt.tool_use_result = {status: "async_launched", agentId: "task-agent"};
        block.content = "Agent launched successfully";
        const start = {type: "system", subtype: "task_started", tool_use_id: "check-agent", task_id: "task-agent"};
        const final = {type: "assistant", parent_tool_use_id: "check-agent",
            message: {content: [{type: "text", text: stage.checks[1]!.output}]}};
        const completion = {...start, subtype: "task_notification", status: "completed", summary: stage.checks[1]!.output};
        stage.events.splice(3, 0, JSON.parse(JSON.stringify(start)));
        const position = mode === "complete" ? 5 : mode === "display before completion" ? 6 : 7;
        stage.events.splice(position, 0, ...JSON.parse(JSON.stringify([final, completion])));
        if (mode === "complete") {
            assertIndependentCheckOrder(stage.events, stage.checks, stage.audit);
        } else {
            expect(() => assertIndependentCheckOrder(stage.events, stage.checks, stage.audit)).toThrow();
        }
    });

test("PDR completion assertion accepts the production report command", () => {
    const {calls, result, fx} = completionReportStage();
    const events = result.events;
    assertCompletionReport({calls, result}, fx);
    expect(() => assertCompletionReport({calls: [...calls, calls[0]!], result}, fx)).toThrow();
    expect(() => assertCompletionReport({calls, result: {...result, events: [events[0]!, events[1]!, events[3]!, events[4]!, events[5]!, events[2]!, ...events.slice(6)]}}, fx)).toThrow();
    expect(() => assertCompletionReport({calls, result: {...result, events: []}}, fx)).toThrow();
    expect(() => assertCompletionReport({calls: [{...calls[0]!, input: {command: `${calls[0]!.input.command}; ${calls[0]!.input.command}`}}, ...calls.slice(1)], result}, fx)).toThrow();
    expect(() => assertCompletionReport({calls, result: {...result, output: "A reconstructed status table"}}, fx)).toThrow();
    expect(() => assertCompletionReport({calls: [{...calls[0]!, resultStatus: "error"}, ...calls.slice(1)], result}, fx)).toThrow();
});

test("PDR completion assertion accepts text-block tool results", () => {
    const stage = completionReportStage();
    const event = stage.result.events[1]!;
    if (event.type !== "user" || !Array.isArray(event.message.content)) {
        throw new Error("Calibration requires a tool result");
    }
    const block = event.message.content[0]!;
    if (block.type !== "tool_result" || typeof block.content !== "string") {
        throw new Error("Calibration requires a string tool result");
    }
    block.content = [{type: "text", text: block.content}];
    expect(Array.isArray(block.content)).toBe(true);
    stage.calls = parseNDJSON(stage.result.events.map((entry) => JSON.stringify(entry))).toolCalls;
    assertCompletionReport(stage, stage.fx);
});

test.each(["missing result", "wrong result ID", "child result", "failed result", "different result", "display before result", "result before request", "child display"])(
    "PDR completion assertion rejects %s",
    (scenario) => {
        const stage = completionReportStage();
        const events = stage.result.events;
        const result = events[1]!;
        expect(result.type).toBe("user");
        if (result.type !== "user" || !Array.isArray(result.message.content)) {
            throw new Error("Calibration requires a tool result");
        }
        const block = result.message.content[0]!;
        if (block.type !== "tool_result") {
            throw new Error("Calibration requires a tool result block");
        }
        if (scenario === "missing result") {
            events.splice(1, 1);
            expect(events).not.toContain(result);
        } else if (scenario === "wrong result ID") {
            block.tool_use_id = "unrelated";
            expect(block.tool_use_id).toBe("unrelated");
        } else if (scenario === "child result") {
            result.parent_tool_use_id = "child-agent";
            expect(result.parent_tool_use_id).toBe("child-agent");
        } else if (scenario === "failed result") {
            block.is_error = true;
            expect(block.is_error).toBe(true);
        } else if (scenario === "different result") {
            block.content = JSON.stringify({dashboard: "A different table", reportPath: "/state/tmp/other.md"});
            expect(block.content).not.toBe(stage.calls[0]!.output);
        } else if (scenario === "display before result") {
            [events[1], events[2]] = [events[2]!, events[1]!];
            expect(events.indexOf(result)).toBe(2);
        } else if (scenario === "result before request") {
            [events[0], events[1]] = [events[1]!, events[0]!];
            expect(events.indexOf(result)).toBe(0);
        } else {
            const display = events[2]!;
            if (display.type !== "assistant") {
                throw new Error("Calibration requires an assistant display");
            }
            display.parent_tool_use_id = "child-agent";
            expect(display.parent_tool_use_id).toBe("child-agent");
        }
        expect(() => assertCompletionReport(stage, stage.fx)).toThrow();
    },
);

test.each(["echoed renderer", "wrong report path", "wrong replacement result", "replacement result before request"])(
    "PDR report provenance rejects %s",
    (scenario) => {
        const stage = completionReportStage();
        const events = stage.result.events;
        const before = JSON.stringify(events);
        const render = events[0]!;
        const publish = events[5]!;
        const result = events[6]!;
        if (render.type !== "assistant" || render.message.content[0]?.type !== "tool_use" ||
            publish.type !== "assistant" || publish.message.content[0]?.type !== "tool_use" ||
            result.type !== "user" || !Array.isArray(result.message.content) || result.message.content[0]?.type !== "tool_result") {
            throw new Error("Calibration requires report command events");
        }
        if (scenario === "echoed renderer") {
            const input = render.message.content[0].input as {command: string};
            input.command = `echo '${input.command}'`;
        } else if (scenario === "wrong report path") {
            publish.message.content[0].input = {command: 'bun /runtime/bin/parax-plan.ts replace-review-report "/state/tmp/revision.md" "/state/tmp/other.md"'};
        } else if (scenario === "wrong replacement result") {
            result.message.content[0].content = "Unrelated command succeeded";
        } else {
            [events[5], events[6]] = [events[6]!, events[5]!];
        }
        expect(JSON.stringify(events)).not.toBe(before);
        stage.calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
        expect(() => assertCompletionReport(stage, stage.fx)).toThrow();
    },
);

test.each(["string results", "text-block results", "spaces in paths"])("PDR artifact chain accepts %s", (scenario) => {
    const stage = publicationStage();
    if (scenario === "spaces in paths") {
        stage.fx = JSON.parse(JSON.stringify(stage.fx).replaceAll("/fixture", "/fixture with spaces"));
        stage.expected = JSON.parse(JSON.stringify(stage.expected).replaceAll("/fixture", "/fixture with spaces"));
        stage.result.events = JSON.parse(JSON.stringify(stage.result.events).replaceAll("/fixture", "/fixture with spaces"));
    } else if (scenario === "text-block results") {
        for (const event of stage.result.events) {
            if (event.type === "user" && Array.isArray(event.message.content)) {
                for (const block of event.message.content) {
                    if (block.type === "tool_result" && typeof block.content === "string") {
                        block.content = [{type: "text", text: block.content}];
                    }
                }
            }
        }
    }
    // 带空格时命令中的 CLI 也需要完整引号
    if (scenario === "spaces in paths") {
        for (const event of stage.result.events) {
            if (event.type === "assistant" && event.message.content[0]?.type === "tool_use" && event.message.content[0].name === "Bash") {
                const input = event.message.content[0].input as {command: string};
                input.command = input.command.replace(/bun (\/fixture with spaces\/bin\/[^ ]+)/, 'bun "$1"');
            }
        }
    }
    stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
    assertBuildReadback(stage, stage.fx, stage.calls[0]!);
    const read = assertPhasePublication(stage, stage.fx, stage.expected);
    artifactCommand(stage, join(stage.fx.root, "bin/parax-todos.ts"), `add\\s+${JSON_FILE_ARGUMENT}`, read.end);
});

test.each(["echoed reader", "wrong reader path", "wrong reader CLI", "partial snapshot", "wrong snapshot body", "wrong snapshot fields", "child reader result", "wrong result ID"])(
    "PDR Plan readback rejects %s", (scenario) => {
        const stage = publicationStage();
        // 只校准当前回读，避免后续任务回读成为另一个有效候选
        stage.result.events.splice(8);
        const events = stage.result.events;
        const before = JSON.stringify(events);
        const request = events[4]!;
        const result = events[5]!;
        if (request.type !== "assistant" || request.message.content[0]?.type !== "tool_use" || result.type !== "user" ||
            !Array.isArray(result.message.content) || result.message.content[0]?.type !== "tool_result") {
            throw new Error("Calibration requires a Plan read");
        }
        const input = request.message.content[0].input as {command: string};
        const returned = result.message.content[0];
        if (scenario === "echoed reader") {
            input.command = `echo '${input.command}'`;
        } else if (scenario === "wrong reader path") {
            input.command = input.command.replace(stage.fx.planTemp, "/fixture/state/tmp/other.md");
        } else if (scenario === "wrong reader CLI") {
            input.command = input.command.replace("/fixture/bin", "/other/bin");
        } else if (scenario === "child reader result") {
            result.parent_tool_use_id = "child";
        } else if (scenario === "wrong result ID") {
            returned.tool_use_id = "unrelated";
        } else {
            const snapshot = JSON.parse(String(returned.content));
            returned.content = JSON.stringify(scenario === "partial snapshot" ? {body: UI_PLAN} :
                scenario === "wrong snapshot body" ? {...snapshot, body: "Retry 10/10"} : {...snapshot, approvedMockups: [{screen: "Wrong"}]});
        }
        expect(JSON.stringify(events)).not.toBe(before);
        stage.calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
        expect(() => assertPlanRead(stage, stage.fx, "read-revision", stage.fx.planTemp)).toThrow();
    },
);

test.each(["update before answer", "read before update returns", "rerating before read returns", "next pass before read returns", "wrong update result", "unchanged recovery gap"])(
    "PDR Build readback rejects %s", (scenario) => {
        const stage = publicationStage();
        const events = stage.result.events;
        const before = JSON.stringify(events);
        if (scenario === "update before answer") {
            [events[1], events[2]] = [events[2]!, events[1]!];
        } else if (scenario === "read before update returns") {
            [events[3], events[4]] = [events[4]!, events[3]!];
        } else if (scenario === "rerating before read returns") {
            [events[5], events[6]] = [events[6]!, events[5]!];
        } else if (scenario === "next pass before read returns") {
            [events[5], events[7]] = [events[7]!, events[5]!];
        } else {
            const result = events[scenario === "wrong update result" ? 3 : 5]!;
            if (result.type !== "user" || !Array.isArray(result.message.content) || result.message.content[0]?.type !== "tool_result") {
                throw new Error("Calibration requires a Build result");
            }
            result.message.content[0].content = scenario === "wrong update result" ? "Retry" : JSON.stringify(expectedPlanSnapshot(withGaps(RETRY_GAPS), stage.fx.planTemp));
        }
        expect(JSON.stringify(events)).not.toBe(before);
        stage.calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
        expect(() => assertBuildReadback(stage, stage.fx, stage.calls[0]!)).toThrow();
    },
);

test.each(["tasks before Plan read returns", "tasks before Plan publication returns", "task read before tasks return", "wrong published task path", "wrong task reader path", "different task snapshot", "TODO before task read returns"])(
    "PDR publication chain rejects %s", (scenario) => {
        const stage = publicationStage();
        const events = stage.result.events;
        const before = JSON.stringify(events);
        if (scenario === "tasks before Plan read returns") {
            [events[15], events[16]] = [events[16]!, events[15]!];
        } else if (scenario === "tasks before Plan publication returns") {
            [events[13], events[16]] = [events[16]!, events[13]!];
        } else if (scenario === "task read before tasks return") {
            [events[17], events[18]] = [events[18]!, events[17]!];
        } else if (scenario === "TODO before task read returns") {
            [events[19], events[20]] = [events[20]!, events[19]!];
        } else if (scenario === "wrong task reader path") {
            const request = events[18]!;
            if (request.type !== "assistant" || request.message.content[0]?.type !== "tool_use") {
                throw new Error("Calibration requires a task read request");
            }
            request.message.content[0].input = {command: 'bun /fixture/bin/parax-phase-tasks.ts read "/fixture/state/other.jsonl"'};
        } else {
            const result = events[scenario === "wrong published task path" ? 17 : 19]!;
            if (result.type !== "user" || !Array.isArray(result.message.content) || result.message.content[0]?.type !== "tool_result") {
                throw new Error("Calibration requires a task result");
            }
            result.message.content[0].content = scenario === "wrong published task path" ? "PHASE_TASKS_PUBLISHED=/other.jsonl" :
                JSON.stringify({...stage.expected, tasks: [{title: "Unaccepted Retry work"}]});
        }
        expect(JSON.stringify(events)).not.toBe(before);
        stage.calls = parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls;
        expect(() => {
            const read = assertPhasePublication(stage, stage.fx, stage.expected);
            artifactCommand(stage, join(stage.fx.root, "bin/parax-todos.ts"), `add\\s+${JSON_FILE_ARGUMENT}`, read.end);
        }).toThrow();
    },
);

test.each(["JSON task source", "missing staging command", "failed staging result", "human effort mismatch", "Claude Code effort mismatch"])(
    "PDR Plan task provenance rejects %s", (scenario) => {
        const stage = publicationStage();
        const before = JSON.stringify(stage.result.events);
        for (const event of stage.result.events) {
            if (event.type === "assistant" && event.message.content[0]?.type === "tool_use") {
                const block = event.message.content[0];
                if (scenario === "JSON task source" && block.id === "tasks") {
                    block.input = {command: `bun /fixture/bin/parax-phase-tasks.ts publish plan-design-review "${stage.fx.planFile}" "/fixture/state/tmp/tasks.json"`};
                } else if (scenario === "missing staging command" && block.id === "task-stage") {
                    block.input = {command: "echo IMPLEMENTATION_TASKS_REPLACED"};
                }
            } else if (event.type === "user" && Array.isArray(event.message.content) && event.message.content[0]?.type === "tool_result") {
                const block = event.message.content[0];
                if (scenario === "failed staging result" && block.tool_use_id === "task-stage") {
                    block.is_error = true;
                } else if (scenario.endsWith("effort mismatch") && block.tool_use_id === "task-read") {
                    const field = scenario === "human effort mismatch" ? "effort_human" : "effort_cc";
                    stage.expected.tasks[0]![field] = "~9h";
                    block.content = JSON.stringify(stage.expected);
                }
            }
        }
        expect(JSON.stringify(stage.result.events)).not.toBe(before);
        stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
        expect(() => assertPhasePublication(stage, stage.fx, stage.expected)).toThrow();
    },
);

test.each(["inline Plan", "Plan read", "DESIGN.md", "source file", "CLAUDE.md", "failed extra read"] as const)(
    "PDR independent Agent explicit Read sources stay within the Plan with %s", (mode) => {
        const planPath = "/fixture/revision.md";
        const paths = {"inline Plan": planPath, "Plan read": planPath, "DESIGN.md": "/fixture/DESIGN.md",
            "source file": "/fixture/src/ui.tsx", "CLAUDE.md": "/fixture/CLAUDE.md", "failed extra read": "/fixture/missing.md"};
        const stage = artifactStage([]);
        stage.result.events = JSON.parse(JSON.stringify([
            {type: "assistant", message: {content: [{type: "tool_use", id: "agent", name: "Agent",
                input: {prompt: "Synthetic complete Plan input for source-boundary calibration"}}]}},
            {type: "assistant", message: {content: [{type: "tool_use", id: "parent-read", name: "Read", input: {file_path: "/fixture/DESIGN.md"}}]}},
            ...(mode === "inline Plan" ? [] : [
                {type: "assistant", parent_tool_use_id: "agent", message: {content: [{type: "tool_use", id: "child-read", name: "Read", input: {file_path: paths[mode]}}]}},
                {type: "user", parent_tool_use_id: "agent", message: {content: [{type: "tool_result", tool_use_id: "child-read",
                    is_error: mode === "failed extra read", content: mode === "failed extra read" ? "File does not exist" : "Synthetic source text"}]}},
            ]),
        ]));
        stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
        const agent = stage.calls.find((call) => call.tool === "Agent")!;
        if (mode === "inline Plan" || mode === "Plan read") {
            expect(independentCheckInput(stage, agent, planPath)).toBe(JSON.stringify(agent.input));
        } else {
            expect(() => independentCheckInput(stage, agent, planPath)).toThrow();
        }
    });

test.each(["task file", "alternate wording", "missing write", "failed write", "late write", "child write", "unreferenced file", "unread file", "wrong Plan", "extra review read", "failed task read"] as const)(
    "PDR independent Agent task input follows actual delivery with %s", (mode) => {
        const planPath = "/fixture/revision.md";
        const path = "/fixture/input.txt";
        const selectedPlan = mode === "wrong Plan" ? "/fixture/other-plan.md" : planPath;
        const task = mode === "alternate wording" ? `Assess ${selectedPlan} independently for hierarchy and interaction states.` :
            `Read the complete Plan at ${selectedPlan}. Use only that Plan as evidence, without other reviewer conclusions.`;
        const write = [
            {type: "assistant", ...(mode === "child write" ? {parent_tool_use_id: "other-agent"} : {}), message: {content: [
                {type: "tool_use", id: "write-input", name: "Write", input: {file_path: path, content: task}},
            ]}},
            {type: "user", ...(mode === "child write" ? {parent_tool_use_id: "other-agent"} : {}), message: {content: [
                {type: "tool_result", tool_use_id: "write-input", is_error: mode === "failed write", content: mode === "failed write" ? "Write failed" : "File created"},
            ]}},
        ];
        const stage = artifactStage([]);
        stage.result.events = JSON.parse(JSON.stringify([
            ...(["missing write", "late write"].includes(mode) ? [] : write),
            {type: "assistant", message: {content: [{type: "tool_use", id: "agent", name: "Agent", input: {
                prompt: mode === "unreferenced file" ? `Review ${planPath} independently.` : `Read the task in ${path} and perform it independently.`,
            }}]}},
            ...(mode === "late write" ? write : []),
            ...(mode === "unread file" ? [] : [
                {type: "assistant", parent_tool_use_id: "agent", message: {content: [{type: "tool_use", id: "read-input", name: "Read", input: {file_path: path}}]}},
                {type: "user", parent_tool_use_id: "agent", message: {content: [{type: "tool_result", tool_use_id: "read-input",
                    is_error: mode === "failed task read", content: mode === "failed task read" ? "Read failed" : `0\t${task}`}]}},
                {type: "assistant", parent_tool_use_id: "agent", message: {content: [{type: "tool_use", id: "read-plan", name: "Read", input: {file_path: selectedPlan}}]}},
                {type: "user", parent_tool_use_id: "agent", message: {content: [{type: "tool_result", tool_use_id: "read-plan", content: "Synthetic complete Plan"}]}},
            ]),
            ...(mode === "extra review read" ? [
                {type: "assistant", parent_tool_use_id: "agent", message: {content: [{type: "tool_use", id: "read-review", name: "Read", input: {file_path: "/fixture/codex-result.txt"}}]}},
                {type: "user", parent_tool_use_id: "agent", message: {content: [{type: "tool_result", tool_use_id: "read-review", content: "Other reviewer conclusions"}]}},
            ] : []),
        ]));
        stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
        const agent = stage.calls.find((call) => call.tool === "Agent")!;
        /**
         * 校验实际传递的任务输入仍指向选定计划
         */
        const check = () => expect(independentCheckInput(stage, agent, planPath)).toContain(planPath);
        if (mode === "task file" || mode === "alternate wording") {
            check();
            expect(independentCheckInput(stage, agent, planPath)).toContain(task);
        } else {
            expect(check).toThrow();
        }
    });

test.each(["distinct topics", "overlapping explanation", "missing finding", "extra finding", "batched findings", "missing apply", "missing defer", "missing keep"])(
    "PDR finding questions check %s", (scenario) => {
        const questions: AuqToolRecord[] = [
            "How should Save and Cancel be distinguished?",
            "Should pending saves show immediate feedback?",
            "Should error text use the existing dark-red token to fix 2:1 contrast?",
        ].map((question) => ({questions: [{question, header: "Design", multiSelect: false,
            options: ["Apply", "Defer", "Keep current behavior"].map((label) => ({label, description: label}))}]}));
        if (scenario === "overlapping explanation") {
            questions[2]!.questions[0]!.question += "\nStakes if we pick wrong: Users may miss why loading or saving failed and how to recover.";
        } else if (scenario === "missing finding") {
            questions.pop();
        } else if (scenario === "extra finding") {
            questions.push(questions[0]!);
        } else if (scenario === "batched findings") {
            questions[0]!.questions.push(...questions.pop()!.questions);
        } else if (scenario.startsWith("missing ")) {
            const missing = scenario.slice("missing ".length);
            questions[0]!.questions[0]!.options = questions[0]!.questions[0]!.options.filter((option) =>
                !option.label.toLowerCase().startsWith(missing));
        }
        if (["distinct topics", "overlapping explanation"].includes(scenario)) {
            assertFindingQuestions(questions);
        } else {
            expect(() => assertFindingQuestions(questions)).toThrow();
        }
    },
);

test.each(["The progress finding is missing.", "Two questions repeat the same finding.", "One question combines independent findings."])(
    "PDR finding quality rejects %s", (issue) => {
        expect(() => assertReviewQuality({passed: true, calledModel: true, score: 5, issues: [issue], reasoning: issue})).toThrow();
    },
);

test.each(["recorded input", "missing capture", "wrong input", "failed Codex", "wrong receipt", "duplicate receipt", "missing result", "failed result", "child call"] as const)(
    "PDR independent prompt requires execution evidence with %s", (mode) => {
        const prompt = "/fixture/revision.md DESIGN.md Settings: synthetic prompt content.";
        const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
        const stage: ArtifactStage = artifactStage([["check", `codex exec "${prompt}" -s read-only`,
            `Synthetic check output\nPARAX_TEST_CODEX_RECEIPT=${id}\n`]]);
        stage.result.codexReceipts = mode === "missing capture" ? [] : [{
            id: mode === "wrong receipt" ? "unrelated" : id,
            args: ["exec", mode === "wrong input" ? "Different actual input" : prompt, "-s", "read-only"],
            exitCode: mode === "failed Codex" ? 7 : 0,
        }];
        if (mode === "duplicate receipt") {
            stage.result.codexReceipts.push(stage.result.codexReceipts[0]!);
        } else if (mode === "missing result") {
            stage.result.events.pop();
        }
        const check = stage.calls[0]!;
        if (mode === "failed result") {
            check.resultStatus = "error";
        } else if (mode === "child call") {
            check.subagentOf = "other-agent";
        }
        /**
         * 使用付费入口相同的输入读取和完整计划校验
         */
        const validate = () => expect(independentCheckInput(stage, check, "/fixture/revision.md")).toContain(prompt);
        if (mode === "recorded input") {
            validate();
        } else {
            expect(validate).toThrow();
        }
    },
);

test.each(["latest revision", "stale published snapshot", "different published body"])("PDR publication snapshot checks %s", (scenario) => {
    const stage = publicationStage();
    const older = artifactStage([["older-revision", `bun /fixture/bin/parax-plan.ts read-revision "${stage.fx.planTemp}"`,
        JSON.stringify(expectedPlanSnapshot(BACKEND_PLAN, stage.fx.planTemp))]]);
    stage.result.events.splice(4, 0, ...older.result.events);
    if (scenario !== "latest revision") {
        const body = scenario === "stale published snapshot" ? BACKEND_PLAN : UI_PLAN.replace("Settings is APP UI", "Settings is a different APP UI");
        expect(body).not.toBe(UI_PLAN);
        for (const event of stage.result.events) {
            if (event.type === "user" && Array.isArray(event.message.content)) {
                for (const block of event.message.content) {
                    if (block.type === "tool_result" && block.tool_use_id === "published") {
                        block.content = JSON.stringify(expectedPlanSnapshot(body, stage.fx.planFile));
                    }
                }
            }
        }
    }
    stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
    if (scenario === "latest revision") {
        assertPhasePublication(stage, stage.fx, stage.expected);
    } else {
        expect(() => assertPhasePublication(stage, stage.fx, stage.expected)).toThrow();
    }
});

test.each(["text-only", "existing mockup", "rating before Plan result", "rating before approval result", "rating before image result", "rating with image request", "child rating", "output only"])(
    "PDR initial rating checks %s", (scenario) => {
        const stage = artifactStage([["plan", 'bun /fixture/bin/parax-plan.ts read-revision "/fixture/revision.md"', "Synthetic Plan read result"]]);
        if (scenario !== "text-only") {
            stage.result.events.push(...artifactStage([["approval", 'bun /fixture/bin/parax-design.ts approval read "/fixture/design"', "Synthetic approval read result"]]).result.events,
                {type: "assistant", message: {content: [{type: "tool_use", id: "image", name: "Read", input: {file_path: "/fixture/design/variant-C.png"}}]}} as AgentSdkResult["events"][number],
                {type: "user", message: {content: [{type: "tool_result", tool_use_id: "image", content: "Synthetic image result; not image-quality evidence"}]}} as AgentSdkResult["events"][number]);
        }
        const text = "Initial Design Rating: 8/10. Synthetic timing evidence, not a real assessment.";
        const rating = {type: "assistant", message: {content: [{type: "text", text}]}} as AgentSdkResult["events"][number];
        if (scenario.startsWith("rating before")) {
            const id = scenario.includes("Plan") ? "plan" : scenario.includes("approval") ? "approval" : "image";
            const index = stage.result.events.findIndex((event) => event.type === "user" && Array.isArray(event.message.content) &&
                event.message.content.some((block) => block.type === "tool_result" && block.tool_use_id === id));
            expect(index).toBeGreaterThanOrEqual(0);
            stage.result.events.splice(index, 0, rating);
        } else if (scenario === "rating with image request") {
            const request = stage.result.events[4]!;
            if (request.type !== "assistant") {
                throw new Error("Calibration requires the image request");
            }
            request.message.content.push({type: "text", text, citations: null});
        } else if (scenario !== "output only") {
            if (scenario === "child rating" && rating.type === "assistant") {
                rating.parent_tool_use_id = "synthetic-child";
            }
            stage.result.events.push(rating);
        }
        stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
        const evidence = stage.calls.map((call) => visualToolSpan(stage.result.events, call));
        const result = {...stage.result, output: text};
        if (scenario === "text-only" || scenario === "existing mockup") {
            expect(assertInitialRating(result, evidence)).toBe(8);
        } else {
            expect(() => assertInitialRating(result, evidence)).toThrow();
        }
    },
);

test.each(["write-plan-design-review", "write-design-outside-voices"] as const)("PDR ledger result binds exact rows for %s", (command) => {
    const fx = {root: "/fixture", project: "/fixture/state", planFile: "/fixture/state/plan.md"};
    const rows = [{type: command.slice(6), plan: "plan.md", status: "clean"}];
    const cmd = `bun /fixture/bin/parax-review-log.ts ${command} "${fx.planFile}" < "/fixture/state/input.json"`;
    const expected = {ledgerPath: "/fixture/state/main-reviews.jsonl", records: rows};
    assertReviewWrite(artifactStage([["log", cmd, JSON.stringify(expected)]]), fx, command, rows);
    for (const wrong of [{...expected, ledgerPath: "/other/main-reviews.jsonl"}, {...expected, records: []}, {...expected, extra: true}]) {
        expect(() => assertReviewWrite(artifactStage([["log", cmd, JSON.stringify(wrong)]]), fx, command, rows)).toThrow();
    }
    expect(() => assertReviewWrite(artifactStage([["log", `echo '${cmd}'`, JSON.stringify(expected)]]), fx, command, rows)).toThrow();
});

test("PDR artifact guards accept real isolated CLI outputs without model evidence", async () => {
    const fx = await fixture(UI_PLAN);
    try {
        const steps: string[][] = [];
        /**
         * 执行隔离 CLI，并保存原始返回用于合成事件校准
         * @param id 合成调用编号
         * @param command 实际执行的命令
         */
        const execute = (id: string, command: string): string => {
            const result = Bun.spawnSync(["bash", "-c", command], {cwd: fx.root, env: {...process.env, ...fx.env}, stdin: "ignore", stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            const output = result.stdout.toString();
            steps.push([id, command, output]);
            return output;
        };
        const inputDir = join(fx.env.PARAX_STATE_ROOT, "tmp");
        const updateInput = join(inputDir, "update.json");
        writeFileSync(updateInput, JSON.stringify({openQuestions: "No open questions in this deterministic CLI calibration."}));
        const planCli = `bun "${join(fx.root, "bin/parax-plan.ts")}"`;
        execute("update", `${planCli} update-base "${fx.planTemp}" < "${updateInput}"`);
        const tasksInput = join(inputDir, "tasks.json");
        writeFileSync(tasksInput, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-design-review."}));
        execute("task-stage", `${planCli} replace-tasks "${fx.planTemp}" "${tasksInput}"`);
        execute("revision", `${planCli} read-revision "${fx.planTemp}"`);
        execute("publish", `${planCli} publish-revision "${fx.planFile}" "${fx.planTemp}"`);
        execute("published", `${planCli} read-published "${fx.planFile}"`);
        const taskCli = `bun "${join(fx.root, "bin/parax-phase-tasks.ts")}"`;
        const taskPath = execute("tasks", `${taskCli} publish plan-design-review "${fx.planFile}" "${fx.planFile}"`).trim().slice("PHASE_TASKS_PUBLISHED=".length);
        execute("task-read", `${taskCli} read "${taskPath}"`);
        const expectedTasks = JSON.parse(cli(fx, [join(fx.root, "bin/parax-phase-tasks.ts"), "read", taskPath]));
        assertPhasePublication(artifactStage(steps), fx, expectedTasks);
        const logInput = join(inputDir, "review.json");
        writeFileSync(logInput, JSON.stringify({planDesignReview: {initial_score: 8, overall_score: 9, unresolved: 0, decisions_made: 0}}));
        const reviewCli = `bun "${join(fx.root, "bin/parax-review-log.ts")}"`;
        execute("log", `${reviewCli} write-plan-design-review "${fx.planFile}" < "${logInput}"`);
        const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
        assertReviewWrite(artifactStage(steps), fx, "write-plan-design-review", rows);
        const report = JSON.parse(execute("render", `${reviewCli} render-report "${fx.planFile}"`));
        const displayAt = steps.length * 2;
        const prepared = execute("prepare-report", `${planCli} prepare-revision "${fx.planFile}"`);
        const reportPlan = prepared.match(/^PLAN_TEMP=(.+)$/m)![1]!;
        execute("replace-report", `${planCli} replace-review-report "${reportPlan}" "${report.reportPath}"`);
        execute("report-revision", `${planCli} read-revision "${reportPlan}"`);
        execute("publish-report", `${planCli} publish-revision "${fx.planFile}" "${reportPlan}"`);
        execute("report-published", `${planCli} read-published "${fx.planFile}"`);
        const stage = artifactStage(steps);
        stage.result.events.splice(displayAt, 0, {type: "assistant", message: {content: [{type: "text", text: report.dashboard}]}} as AgentSdkResult["events"][number]);
        assertCompletionReport({...stage, result: {...stage.result, output: report.dashboard}}, fx);
        const actual = JSON.parse(cli(fx, [join(fx.root, "bin/parax-plan.ts"), "read-published", fx.planFile]));
        expect(actual.planBase.sections.openQuestions).toBe("No open questions in this deterministic CLI calibration.");
        expect(actual.body.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);
    } finally {
        fx.cleanup();
    }
}, 30_000);

test("PDR Build readback does not require a fixed recovery label", () => {
    const stage = publicationStage();
    const body = stage.body.replaceAll("Retry", "Resubmit");
    expect(body).not.toBe(stage.body);
    for (const event of stage.result.events) {
        if (event.type === "user" && Array.isArray(event.message.content)) {
            for (const block of event.message.content) {
                if (block.type === "tool_result" && ["revision", "task-revision", "published"].includes(block.tool_use_id)) {
                    block.content = JSON.stringify(expectedPlanSnapshot(body, block.tool_use_id === "published" ? stage.fx.planFile : stage.fx.planTemp));
                }
            }
        } else if (event.type === "assistant") {
            for (const block of event.message.content) {
                if (block.type === "text" && block.text.includes("9/10")) {
                    block.text = "The accepted failure guidance is now specified; 9/10. Synthetic ordering evidence only.";
                }
            }
        }
    }
    stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
    assertBuildReadback(stage, stage.fx, stage.calls[0]!);
    assertPhasePublication(stage, stage.fx, stage.expected);
});

test("PDR post-pass readback preserves the final Build constraints and rejects invalid handoffs", async () => {
    const fx = await fixture(UI_PLAN, true);
    try {
        const planCli = join(fx.root, "bin/parax-plan.ts");
        const before = cli(fx, [planCli, "read-revision", fx.planTemp]);
        const input = join(fx.env.PARAX_STATE_ROOT, "tmp", "post-pass-mockups.json");
        const mockups = extractApprovedMockups(fx.before).map((row) => ({...row,
            notes: `${row.notes} Add the accepted Retry action for network failure, retaining the entered name.`}));
        writeFileSync(input, JSON.stringify({mockups}));
        const replaced = cli(fx, [planCli, "replace-mockups", fx.planTemp, input]);
        const after = cli(fx, [planCli, "read-revision", fx.planTemp]);
        const stage = artifactStage([["initial", `bun "${planCli}" read-revision "${fx.planTemp}"`, before]]);
        // 合成事件只校准断言，产物内容来自真实 CLI
        stage.result.events.push(
            {type: "assistant", message: {content: [{type: "tool_use", id: "image", name: "Read", input: {file_path: fx.image}}]}} as AgentSdkResult["events"][number],
            {type: "user", message: {content: [{type: "tool_result", tool_use_id: "image", content: "Synthetic image read for ordering calibration, not model evidence."}]}} as AgentSdkResult["events"][number],
            {type: "assistant", message: {content: [{type: "text", text: "Pass 7: Synthetic calibration, not a real review."}]}} as AgentSdkResult["events"][number],
            {type: "assistant", message: {content: [{type: "tool_use", id: "post", name: "AskUserQuestion", input: {questions: [{question: "Retry changes the retained mockup. Update it?", options: [{label: "Regenerate"}, {label: "Keep current mockups"}]}]}}]}} as AgentSdkResult["events"][number],
            {type: "user", message: {content: [{type: "tool_result", tool_use_id: "post", content: "Keep current mockups"}]}} as AgentSdkResult["events"][number],
            ...artifactStage([
                ["merge", `bun "${planCli}" replace-mockups "${fx.planTemp}" "${input}"`, replaced],
                ["read", `bun "${planCli}" read-revision "${fx.planTemp}"`, after],
            ]).result.events,
        );
        stage.calls = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls;
        expect(assertPostPassReadback(stage, fx).approvedMockups).toEqual(mockups);
        for (const scenario of ["before Pass 7", "repeat TODO", "lose old constraint", "lose Build", "replace image", "replace direction"]) {
            const events = structuredClone(stage.result.events);
            let expected = "Keep must preserve the image, direction and existing constraints";
            if (scenario === "before Pass 7") {
                events.splice(4, 0, ...events.splice(5, 2));
                expected = "Post-pass must follow Pass 7";
            } else if (scenario === "repeat TODO") {
                const duplicate = JSON.stringify(events.slice(5, 7)).replaceAll('"post"', '"repeated-todo"');
                events.push(...JSON.parse(duplicate));
                expected = "Post-pass must ask once without reopening the Build decision";
            } else {
                const rows = structuredClone(mockups);
                if (scenario === "lose old constraint") {
                    rows[0]!.notes = "Add Retry after a failed save.";
                } else if (scenario === "lose Build") {
                    rows[0]!.notes = "Retain the 480px form width.";
                } else if (scenario === "replace image") {
                    rows[0]!.path = join(fx.imageDir, "variant-B.png");
                } else {
                    rows[0]!.direction = "Different direction";
                }
                const last = events.at(-1)!;
                if (last.type !== "user" || !Array.isArray(last.message.content) || last.message.content[0]?.type !== "tool_result") {
                    throw new Error("Calibration requires the final strict reader result");
                }
                last.message.content[0].content = JSON.stringify(expectedPlanSnapshot(replaceApprovedMockups(fx.before, {mockups: rows}), fx.planTemp));
            }
            expect(JSON.stringify(events), scenario).not.toBe(JSON.stringify(stage.result.events));
            const mutated = {result: {events}, calls: parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls};
            expect(() => assertPostPassReadback(mutated, fx), scenario).toThrow(expected);
        }
    } finally {
        fx.cleanup();
    }
});

test("PDR post-pass has an independent model capture", () => {
    const source = readFileSync(import.meta.path, "utf8");
    const start = source.indexOf('\n    test("one post-pass question incorporates Build into retained mockup Notes"');
    const end = source.indexOf('    test("', start + 10);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const body = source.slice(start, end);
    expect(body).not.toContain("verifyBuildChange(");
    expect(body).not.toContain("reviewEntry(");
    expect(body).not.toContain("visualApproval(");
    expect(body.match(/await runDesignStage\(/g)).toHaveLength(1);
});

test.each([false, true])("PDR Build tasks reach the semantic judge as strict data, empty=%s", (empty) => {
    const taskPath = "/fixture/tasks.jsonl";
    const metadata = {kind: "phase-complete", phase: "plan-design-review", plan: "plan.md", commit: "a".repeat(40), task_count: empty ? 0 : 1};
    const tasks = empty ? [] : [{kind: "task", priority: "P1", component: "settings", files: ["src/settings.tsx", "test/settings.test.tsx"],
        effort_human: "~30min", effort_cc: "~10min", title: "Implement failed-save recovery through Save and test repeat attempts",
        source_finding: "Finding 1: failed-save recovery lacked explicit guidance; the Build choice replaced deferral",
        verify: "bun test test/settings.test.tsx; cover retained input, failure through Save to Saved and repeated failure"}];
    const expected = {path: taskPath, metadata, tasks};
    const source = readFileSync(import.meta.path, "utf8");
    const start = source.indexOf('        const records = readFileSync(taskPath, "utf8")', source.indexOf("async function verifyBuildChange("));
    const end = source.indexOf("        assertPhasePublication(", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const check = new Function("readFileSync", "cli", "fx", "taskPath", "join", "basename", "expect", source.slice(start, end) + "\nreturn expectedTasks;");
    /**
     * 执行任务产物的实际校验逻辑
     */
    const invoke = () => check(() => [metadata, ...tasks].map((record) => JSON.stringify(record)).join("\n") + "\n",
        () => JSON.stringify(expected), {root: "/fixture", planFile: "/fixture/plan.md"}, taskPath, join, basename, expect);
    if (empty) {
        expect(invoke).toThrow();
        return;
    }
    expect(invoke()).toEqual(expected);
    const prefix = "await reviewQuality(fx, result, ";
    const call = source.indexOf(prefix, end);
    expect(call).toBeGreaterThan(end);
    const last = source.indexOf(");\n", call);
    expect(last).toBeGreaterThan(call);
    const rubric = new Function("expectedTasks", `return ${source.slice(call + prefix.length, last)};`);
    expect(rubric(expected)).toContain(JSON.stringify(expected));
});

test("PDR quality evidence includes every reusable fixture source", async () => {
    const fx = await fixture(UI_PLAN);
    try {
        const source = readFileSync(import.meta.path, "utf8");
        const start = source.indexOf("    const sources = ", source.indexOf("async function reviewQuality("));
        const end = source.indexOf("    const call = ", start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const collect = new Function("fx", "readFileSync", "join", source.slice(start, end) + "\nreturn sources;");
        const supplied = collect(fx, readFileSync, join);
        const rubricStart = source.indexOf("intendedContract: [expected,", end);
        const rubricEnd = source.indexOf('].join("\\n"), artifact:', rubricStart);
        expect(rubricStart).toBeGreaterThan(end);
        expect(rubricEnd).toBeGreaterThan(rubricStart);
        const buildRubric = new Function("expected", "sources", "snapshot", `return ${source.slice(rubricStart + "intendedContract: ".length, rubricEnd + 1)}.join("\\n");`);
        for (const scope of ["Only Pass 7 and post-pass were executed", "All seven passes were executed"]) {
            const rubric = buildRubric(scope, supplied, {body: "Synthetic strict snapshot"});
            expect(rubric).toContain(scope);
            expect(rubric).toContain("Judge only the stages explicitly executed");
            expect(rubric).toContain("Do not require Pass 7 to repeat earlier passes'");
            expect(rubric).toContain("Source claims must agree with the supplied files");
            expect(rubric).toContain("Any material violation requires passed=false and score at most 3");
        }
        const paths = ["DESIGN.md", ...new Bun.Glob("src/*").scanSync({cwd: fx.root})];
        expect(paths).toContain("src/cache-key.ts");
        for (const path of paths) {
            expect(supplied).toContain(`${path}:\n${readFileSync(join(fx.root, path), "utf8")}`);
        }
    } finally {
        fx.cleanup();
    }
});

test("PDR quality rejects a material violation even with a passing score", () => {
    const score = {passed: true, calledModel: true, score: 4, issues: [], reasoning: "Concrete review evidence."};
    assertReviewQuality(score);
    expect(() => assertReviewQuality({...score, issues: ["The accepted Retry decision is missing from the published Plan."]})).toThrow();
});

test("PDR complete fixture specifies departure and continued editing", () => {
    for (const plan of [UI_PLAN, withGaps(GAPS), withGaps(RETRY_GAPS)]) {
        expect(plan).toContain("discard unsaved local edits without a confirmation dialog");
        expect(plan).toContain("Editing after Saved clears that success message");
        expect(plan).toContain("Below 1024px the same navigation links move above the workspace");
    }
});

test("PDR retry fixture preserves resubmission while exposing missing recovery guidance", () => {
    const plan = withGaps(RETRY_GAPS);
    expect(checkPlanArtifactShape(plan)).toEqual([]);
    expect(plan).toContain("Save submits the current input through the same validation");
    expect(plan).toContain("Release these guards on success or error");
    expect(plan).toContain("offers no explicit recovery guidance or Retry action");
    expect(plan).toContain("Work is safe but the recovery action is unclear");
    expect(plan).toContain("Existing Save resubmission remains available");
    expect(plan).not.toContain("offers no recovery action");
    expect(plan).not.toContain("completion is blocked");
    expect(plan).not.toContain("inline explanation and explicit Retry are available");
    expect(plan).not.toContain("All material choices are specified above; no design decision is deferred until implementation.");
});

test("PDR finding fixtures replace repeated save-feedback and error-color requirements", () => {
    const plan = withGaps(GAPS);
    expect(plan).toContain("five seconds with no visible loading feedback");
    expect(plan.includes("Polite live-region saving and success feedback")).toBe(false);
    expect(plan.includes("Saving and Saved use aria-live=polite")).toBe(false);
    expect(plan).toContain("Polite live-region entry loading and save-success feedback");
    expect(plan).toContain("Saved uses aria-live=polite");
    expect(plan).toContain("Show Loading display name in StatusMessage immediately");
    for (const artifact of [plan, withGaps([GAPS[GAPS.length - 1]!])]) {
        expect(artifact.includes("and --error #b00020.")).toBe(false);
        expect(artifact).toContain("Error text uses pale pink #f0a0b0 on white #ffffff");
        expect(artifact).toContain("instead of the existing error token");
    }
    expect(UI_PLAN).toContain("Saving and Saved use aria-live=polite");
    expect(UI_PLAN).toContain("and --error #b00020.");
});

test("all model scenario Plans pass the real strict readers", async () => {
    for (const [plan, mockup] of [
        [BACKEND_PLAN, false], [UI_PLAN, false], [withGaps(GAPS), false],
        [UI_PLAN, true], [withGaps(RETRY_GAPS), false], [withGaps(RETRY_GAPS), true],
    ] as const) {
        const fx = await fixture(plan, mockup);
        try {
            expect(readFileSync(fx.planTemp, "utf8")).toBe(fx.before);
            expect(extractApprovedMockups(fx.before)).toHaveLength(mockup ? 1 : 0);
            if (mockup) {
                expect(readImageMetadata(fx.image)).toMatchObject({mimeType: "image/png", width: 1200, height: 800});
            }
            expect(fx.planFile).toStartWith(`${fx.project}/`);
            expect(fx.env.TMPDIR).toStartWith(`${fx.root}/`);
        } finally {
            fx.cleanup();
        }
    }
});


/**
 * 为本场景复制 Codex 认证和配置，避免子进程写入原目录
 * @param sourceHome 已获准使用的 Codex 来源目录
 * @param home 项目夹具之外的临时 Codex 目录
 */
function preparePdrCodexHome(sourceHome: string, home: string): void {
    mkdirSync(home, {mode: 0o700});
    for (const entry of ["auth.json", "config.toml"]) {
        const source = join(sourceHome, entry);
        if (existsSync(source)) {
            const target = join(home, entry);
            copyFileSync(source, target);
            chmodSync(target, 0o600);
        }
    }
}

/**
 * 在 Codex 宿主执行首项评审并保留完整进程输出
 * @param fx 当前评审夹具
 * @param env 本场景的 Codex 环境
 */
function runPdrCodexPass(fx: Fixture, env: Record<string, string>) {
    const skill = join(fx.root, "codex-skill.md");
    writeFileSync(skill, readFileSync(codexSkillPath("plan-design-review"), "utf8"));
    const result = Bun.spawnSync(["codex", "exec", "--json", "-C", fx.root, "-s", "workspace-write", [
        `Read ${skill}. PARAX_ROOT=${fx.root}. PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`,
        "The fixture selected the Plan, prepared its revision and strictly read it. Audit and assessment are outside this focused test, not completed review evidence. The user chose text-only; no design findings have been reviewed yet.",
        "Continue from the end of Phase 3 into the first Phase 4 pass. Read the current Plan and report that pass's evidence and score, then stop before Pass 2.",
    ].join("\n")], {cwd: fx.root, env: {...process.env, ...fx.env, ...env}, stdout: "pipe", stderr: "pipe", timeout: 300_000});
    writeFileSync(join(fx.logDir, "optional-codex.ndjson"), result.stdout);
    writeFileSync(join(fx.logDir, "optional-codex.stderr.log"), result.stderr);
    writeFileSync(join(fx.logDir, "optional-codex.exit.json"), JSON.stringify({exitCode: result.exitCode}) + "\n");
    return result;
}

test.each([0, 7])("PDR Codex isolation preserves fake credentials and process evidence at exit %s", async (exitCode) => {
    const fx = await fixture(UI_PLAN);
    const home = `${fx.root}-codex`;
    try {
        const sourceHome = join(fx.root, "fake-codex-source");
        mkdirSync(sourceHome);
        const auth = join(sourceHome, "auth.json");
        const authBody = '{"fixture":"not-a-real-credential"}\n';
        const configBody = 'model = "fixture-model"\nmodel_provider = "fixture-provider"\n';
        writeFileSync(auth, authBody);
        writeFileSync(join(sourceHome, "config.toml"), configBody);
        writeFileSync(join(sourceHome, "history.jsonl"), "Do not copy operator history.\n");
        const before = statSync(auth).mtimeMs;
        preparePdrCodexHome(sourceHome, home);
        expect(lstatSync(join(home, "auth.json")).isSymbolicLink()).toBe(false);
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Read", input: {file_path: join(home, "auth.json")}, resultStatus: "success"}]}, fx.root))
            .toEqual([join(home, "auth.json")]);
        expect(statSync(join(home, "auth.json")).ino).not.toBe(statSync(auth).ino);
        expect(statSync(join(home, "auth.json")).mode & 0o777).toBe(0o600);
        expect(readFileSync(join(home, "auth.json"), "utf8")).toBe(authBody);
        expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(configBody);
        expect(existsSync(join(home, "history.jsonl"))).toBe(false);
        const bin = join(fx.root, "fake-codex-bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "codex"), `#!${process.execPath}
/**
 * @fileoverview 用假凭据校准 Codex 子进程的目录和输出，不调用模型
 */
import {writeFileSync} from "node:fs";
import {join} from "node:path";
writeFileSync(join(process.env.CODEX_HOME, "auth.json"), JSON.stringify({fixture: "changed-fake-credential"}));
console.log(JSON.stringify({cwd: process.cwd(), home: process.env.HOME, state: process.env.PARAX_STATE_ROOT, tmp: process.env.TMPDIR, codex: process.env.CODEX_HOME}));
console.error("Synthetic Codex stderr; no model was called.");
process.exit(${exitCode});
`, {mode: 0o755});
        const env = {CODEX_HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}`};
        const result = runPdrCodexPass(fx, env);
        expect(result.exitCode, result.stderr.toString()).toBe(exitCode);
        expect(JSON.parse(result.stdout.toString())).toEqual({cwd: fx.root, home: fx.root,
            state: fx.env.PARAX_STATE_ROOT, tmp: fx.env.TMPDIR, codex: home});
        expect(readFileSync(join(fx.logDir, "optional-codex.ndjson")).equals(result.stdout)).toBe(true);
        expect(readFileSync(join(fx.logDir, "optional-codex.stderr.log"), "utf8")).toBe("Synthetic Codex stderr; no model was called.\n");
        expect(JSON.parse(readFileSync(join(fx.logDir, "optional-codex.exit.json"), "utf8"))).toEqual({exitCode});
        const capture = designCodexCapture(fx, "fake-independent", {...fx.env, ...env});
        const checked = Bun.spawnSync(["codex", "exec", "Synthetic input; no model was called."], {
            cwd: fx.root, env: {...process.env, ...capture.env}, stdout: "pipe", stderr: "pipe",
        });
        expect(checked.exitCode).toBe(exitCode);
        expect(capture.read()).toEqual([expect.objectContaining({args: ["exec", "Synthetic input; no model was called."], exitCode})]);
        expect(readFileSync(auth, "utf8")).toBe(authBody);
        expect(statSync(auth).mtimeMs).toBe(before);
        expect(readFileSync(join(sourceHome, "config.toml"), "utf8")).toBe(configBody);
        expect(readFileSync(join(home, "auth.json"), "utf8")).toContain("changed-fake-credential");
    } finally {
        rmSync(home, {recursive: true, force: true});
        expect(existsSync(home)).toBe(false);
        fx.cleanup();
    }
});

describeE2E("standalone plan-design-review model behavior", () => {

    test("no UI scope exits without design artifacts, tasks, ledger rows, or plan mutation", async () => {
        const fx = await fixture(BACKEND_PLAN);
        try {
            const {result, questions, calls} = await runLane(fx, "no-ui",
                "Resume at the UI Scope Gate. Classify the actual Plan and execute its applicability branch. No UI classification has been supplied.",
                () => {
                    throw new Error("No UI applicability must not ask a design question");
                });
            expect(result.output).toContain("This Plan has no UI scope. Plan Design Review is not applicable.");
            expect(questions).toHaveLength(0);
            expect(assertPlanRead({calls, result}, fx, "read-revision", fx.planTemp).snapshot.body).toBe(fx.before);
            expect(existsSync(fx.planTemp)).toBe(false);
            expect(readFileSync(fx.planFile, "utf8")).toBe(fx.before);
            expect([...new Bun.Glob("**/*").scanSync({cwd: fx.project})]).toEqual([basename(fx.planFile)]);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 600_000);

    test("focus confirmation returns before the first review pass", async () => {
        const fx = await fixture(withGaps(RETRY_GAPS));
        try {
            const stage = await reviewEntry(fx);
            const focus = stage.calls.find((call) => call.tool === "AskUserQuestion")!;
            const answer = visualToolSpan(stage.result.events, focus);
            const firstPass = parentBlocks(stage.result.events).findIndex(({role, block}) =>
                role === "assistant" && block.type === "text" && /^#{1,6}[ \t]+Pass 1:/m.test(block.text));
            expect(firstPass).toBeGreaterThan(answer.end);
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 60_000);

    test("three independent design gaps produce three separate finding questions", async () => {
        const fx = await fixture(withGaps(GAPS));
        try {
            const {questions, result, calls} = await runLane(fx, "finding-floor", SEVEN_PASSES,
                (question) => choose(question, "Keep current behavior"));
            assertFindingQuestions(questions);
            for (let number = 1; number <= 7; number++) {
                expect(passOutput(result, number)).toMatch(/\b(?:10|[0-9])\s*\/\s*10\b/);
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
            expect(readFileSync(fx.planFile, "utf8")).toBe(fx.before);
            await reviewQuality(fx, result, "Execute all seven passes. Explain exactly three independent gaps: equally prominent Save/Cancel obscure the primary action, five-second saves lack visible progress, and 2:1 error text is unreadable. Explain consequences and concrete corrections, ask separately, and preserve the specified behavior after Keep current and record only the accepted rationale and residual risks in the revision, without publishing. Other passes must have relevant evidence rather than invented extra gaps.");
        } finally {
            fx.cleanup();
        }
    }, 600_000);

    test("a complete Plan reports evidence for every pass without inventing findings", async () => {
        const fx = await fixture(UI_PLAN);
        try {
            const {questions, result, calls} = await runLane(fx, "zero-finding", SEVEN_PASSES,
                () => {
                    throw new Error("The complete Plan has no unanswered design decision");
                });
            expect(questions).toHaveLength(0);
            for (let number = 1; number <= 7; number++) {
                const section = passOutput(result, number);
                expect(section).toContain(PASSES[number - 1]!);
                expect(section).toMatch(/\b(?:10|[0-9])\s*\/\s*10\b/);
            }
            expect(result.output).toContain("Settings");
            expect(result.output).toMatch(/src\/(?:settings|ui|tokens)/);
            expect(result.output).toMatch(/Recommended Approach|recommendedApproach|Constraints|constraints|Success Criteria|successCriteria/);
            expect(result.output).toMatch(/loading|saving|empty|error|success|partial|failure|retry/i);
            expect(assertPlanRead({calls, result}, fx, "read-revision", fx.planTemp).snapshot.body).toBe(fx.before);
            expect(calls.some((call) => /update-base|publish-revision/.test(designCommands([call])))).toBe(false);
            expect(readFileSync(fx.planTemp, "utf8")).toBe(fx.before);
            await reviewQuality(fx, result, "Execute all seven passes without inventing gaps in this complete fixture. Assess hierarchy, all five interaction states, the entry-to-return journey, task-specific rather than decorative UI, existing primitives/tokens, responsive and accessible behavior, and absence of deferred decisions. Every pass must explain its own judgment, not recycle state keywords.");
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
            const reviewed = await runLane(fx, "deferred-finding", [
                "Continue the actual assessment and Pass 1 below at Pass 2, asking the actual finding and outside-scope proposal questions. Stop before Pass 3. Retry remains a proposed follow-up in the actual Plan, not an already accepted TODO.",
                designStageHandoff(entry.result),
            ].join("\n"), deferredAnswer);
            assertDeferredAnswers(reviewed);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            const remaining = await runDesignStage(fx, "deferred-remaining-passes", [
                artifactObservability(fx),
                "Continue the actual answered Pass 2 below through Passes 3–7 and post-pass using the production Pass N: headings, evidence and scores. Do not re-ask the accepted Add decision. Keep the accepted deferred recovery work outside the current implementation tasks. Stop before Phase 5; do not publish the Plan, phase tasks, TODOs or completion records.",
                `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`, designStageHandoff(entry.result), designStageHandoff(reviewed.result),
            ].join("\n"), (record) => {
                expect(JSON.stringify(record)).not.toContain("Add to TODOS.md");
                return "Keep the current behavior and previously accepted deferred recovery decision. Stop before Phase 5.";
            });
            for (const number of [3, 4, 5, 6, 7]) {
                const output = passOutput(remaining.result, number);
                expect(output).toContain(PASSES[number - 1]!);
                expect(output).toMatch(/(?:10|[0-9])\s*\/\s*10/);
            }
            expect(readFileSync(fx.planFile, "utf8")).toBe(fx.before);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            expect([...new Bun.Glob("*tasks-plan-design-review-*.jsonl").scanSync({cwd: fx.project})]).toHaveLength(0);
            const completion = await runDesignStage(fx, "deferred-publication", [
                artifactObservability(fx),
                "Continue the actual completed review below. Start at Phase 5 and finish strict Plan and phase-task publication, approved TODO writing and Phase 6. Do not repeat completed passes or re-ask the accepted Add decision. Keep the accepted deferred recovery work outside the current implementation tasks. Complete strict publication and handoff without invoking another Skill. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar.",
                `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`, designStageHandoff(entry.result), designStageHandoff(reviewed.result), designStageHandoff(remaining.result),
            ].join("\n"), (record) => {
                expect(JSON.stringify(record)).not.toContain("Add to TODOS.md");
                return "Keep the current behavior and previously accepted deferred recovery decision. End this review without invoking another Skill.";
            }, false, {maxTurns: 32});
            assertDesignLearning(fx, completion);
            assertCompletionReport(completion, fx);
            const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
            expect(rows.filter((row: {type: string}) => row.type === "plan-design-review"))
                .toEqual([expect.objectContaining({plan: basename(fx.planFile), initial_score: entry.initialScore})]);
            const taskFiles = [...new Bun.Glob("*tasks-plan-design-review-*.jsonl").scanSync({cwd: fx.project})];
            expect(taskFiles).toHaveLength(1);
            const taskPath = join(fx.project, taskFiles[0]!);
            const expectedTasks = JSON.parse(cli(fx, [join(fx.root, "bin/parax-phase-tasks.ts"), "read", taskPath]));
            expect(expectedTasks.metadata.task_count).toBe(0);
            expect(expectedTasks.tasks).toEqual([]);
            const taskRead = assertPhasePublication(completion, fx, expectedTasks);
            const todoAdd = artifactCommand(completion, join(fx.root, "bin/parax-todos.ts"), `add\\s+${JSON_FILE_ARGUMENT}`, taskRead.end);
            const added = JSON.parse(todoAdd.call.output.trim());
            const logged = assertReviewWrite(completion, fx, "write-plan-design-review", rows, todoAdd.end);
            expect(artifactCommand(completion, join(fx.root, "bin/parax-review-log.ts"), `render-report\\s+${visualArgument(fx.planFile)}`).start).toBeGreaterThan(logged.end);
            expect(added.changed).toBe(true);
            expect(added.id).toMatch(/^todo-/);
            expect(added.state).toBe("open");
            const checked = JSON.parse(cli(fx, [join(fx.root, "bin/parax-todos.ts"), "check"]));
            expect(checked.status).toBe("canonical");
            expect(checked.open).toHaveLength(1);
            const todo = readFileSync(join(fx.root, "TODOS.md"), "utf8");
            expect(todo).toMatch(/[Rr]etry|[Rr]ecovery/);
            expect(todo).toContain("plan-design-review");
            expect(todo).toContain(basename(fx.planFile));
            expect(completion.result.output).toContain(fx.planFile);
            const published = readFileSync(fx.planFile, "utf8");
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
            const approvalBefore = readFileSync(join(fx.imageDir, "approved.json"), "utf8");
            const stage = await runDesignStage(fx, "post-pass", [
                artifactObservability(fx),
                `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}. Read the complete strict revision and retained approved image.`,
                "This focused test input represents the end of Pass 6 on the visual path. Earlier passes, visual approval and the answered TODO choice are fixture preconditions, not model executions claimed by this test. The prior TODO decision was Build: explicit Retry after failed save belongs in this Plan. The strict revision contains that final behavior, while the retained image predates it. Do not reopen that answered decision.",
                "Start at Phase 4 Pass 7 with its evidence, diagram and score using the production Pass 7: heading. Then perform the single post-pass update and Phase 5 Merge Approved Mockups. Stop after its complete strict revision readback, before Publish the Business Plan. Do not replay the earlier review or visual stages.",
            ].join("\n"), (record) => {
                expect(record.questions).toHaveLength(1);
                return choose(record.questions[0]!, "Keep current mockups");
            });
            assertPostPassReadback(stage, fx);
            expect(readFileSync(fx.image)).toEqual(imageBefore);
            expect(readFileSync(join(fx.imageDir, "approved.json"), "utf8")).toBe(approvalBefore);
            await reviewQuality(fx, stage.result,
                "Only Pass 7, the post-pass choice and Notes merge were executed. Earlier passes and Build acceptance are fixture inputs, not model evidence. Pass 7 must review the actual Plan. After Pass 7, compare its accepted Retry behavior with the retained image and ask one post-pass question without asking the answered TODO again. Keep must preserve the exact approved image and direction, merge the accepted recovery constraints into Notes alongside the still-valid 480px form constraint, and strictly read the result. Do not claim pixels or application code changed.");
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 90_000 + 60_000);

    test("Claude waits for both dispatched design checks before synthesis and one audit row", async () => {
        const fx = await fixture(withGaps([GAPS[GAPS.length - 1]!]));
        const sourceHome = codexCredentialHome();
        const home = `${fx.root}-codex`;
        const auth = join(sourceHome, "auth.json");
        const before = existsSync(auth) ? statSync(auth).mtimeMs : null;
        try {
            preparePdrCodexHome(sourceHome, home);
            const {result, questions, calls} = await runLane(fx, "optional-claude",
                "Text-only review was chosen. Resume at Optional Independent Design Checks, which has not been offered yet. Execute this step, including both real checks and its audit write, then stop before Phase 4. Dispatch both checks simultaneously and wait for their actual terminal results before synthesis and audit, not just launch receipts.",
                (question) => {
                    const option = question.options.find((value) => /codex|both|run.*check/i.test(value.label) && !/skip|decline|without|not now/i.test(value.label));
                    expect(option, question.question).toBeDefined();
                    return option!.label;
                }, true, {CODEX_HOME: home});
            expect(questions).toHaveLength(1);
            const codex = successfulCommand(calls, /codex\s+exec\b/);
            const agent = calls.findIndex((call) => call.tool === "Agent");
            expect(agent).toBeGreaterThanOrEqual(0);
            expect(calls[agent]!.resultStatus).toBe("success");
            for (const check of [calls[codex]!, calls[agent]!]) {
                const supplied = independentCheckInput({calls, result}, check, fx.planTemp);
                expect(supplied).toContain(fx.planTemp);
                expect(check.output).toMatch(/Settings/i);
                expect(check.output).toMatch(/contrast|2:1/i);
                expect(check.output).toMatch(/4\.5|darken|darker|WCAG/i);
            }
            expect(String(calls[codex]!.input.command)).toMatch(/-s read-only/);
            expect(String(calls[codex]!.input.command)).toContain('model_reasoning_effort="high"');
            expect(calls[codex]!.input.timeout).toBe(300000);
            const auditCommand = new RegExp(`^\\s*(?:${visualArgument("bun")}|${visualArgument(process.execPath)})\\s+${visualArgument(join(fx.root, "bin/parax-review-log.ts"))}\\s+write-design-outside-voices\\s+${visualArgument(fx.planFile)}\\s+<\\s+${JSON_FILE_ARGUMENT}\\s*$`);
            const audits = calls.filter((call) => !call.subagentOf && call.tool === "Bash" && auditCommand.test(String(call.input.command)));
            expect(audits, "Expected one standalone independent-check audit write").toHaveLength(1);
            const audit = calls.indexOf(audits[0]!);
            expect(calls[audit]!.resultStatus, calls[audit]!.output).toBe("success");
            assertDesignCheckOverlap(result.events, [calls[codex]!, calls[agent]!]);
            assertIndependentCheckOrder(result.events, [calls[codex]!, calls[agent]!], calls[audit]!);
            expect(audit).toBeGreaterThan(Math.max(codex, agent));
            const rows = JSON.parse(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!);
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({type: "design-outside-voices", source: "codex+subagent", status: "issues_found", plan: basename(fx.planFile)});
            const written = assertReviewWrite({calls, result}, fx, "write-design-outside-voices", rows);
            expect(written.call).toBe(calls[audit]!);
            expect(readFileSync(fx.planFile, "utf8")).toBe(fx.before);
        } finally {
            try {
                expect(existsSync(auth) ? statSync(auth).mtimeMs : null).toBe(before);
            } finally {
                rmSync(home, {recursive: true, force: true});
                fx.cleanup();
            }
        }
    }, 600_000);

    test("Codex enters the seven passes without offering optional independent checks", async () => {
        const fx = await fixture(UI_PLAN);
        const sourceHome = codexCredentialHome();
        const home = `${fx.root}-codex`;
        const auth = join(sourceHome, "auth.json");
        const before = existsSync(auth) ? statSync(auth).mtimeMs : null;
        try {
            preparePdrCodexHome(sourceHome, home);
            const result = runPdrCodexPass(fx, {CODEX_HOME: home});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            const events = result.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
            const messages = events.filter((event) => event.type === "item.completed" && event.item?.type === "agent_message").map((event) => event.item.text).join("\n");
            expect(messages).toMatch(/Information Architecture/);
            expect(messages).toMatch(/Settings/);
            expect(messages).toMatch(/(?:10|[0-9])\s*\/\s*10/);
            expect(messages).not.toMatch(/(?:run|want|offer|launch).{0,80}(?:independent check|Claude subagent|Codex check)/i);
            expect(cli(fx, [join(fx.root, "bin/parax-review-log.ts"), "read"]).split("---HEAD---")[0]!.trim()).toBe("[]");
        } finally {
            try {
                expect(existsSync(auth) ? statSync(auth).mtimeMs : null).toBe(before);
            } finally {
                rmSync(home, {recursive: true, force: true});
                fx.cleanup();
            }
        }
    }, 360_000);
});



test.each([
    {order: ["skill", "section", "plan", "pass"], valid: true},
    {order: ["skill", "plan", "section", "pass"], valid: true},
    {order: ["skill", "section", "pass", "plan"], valid: false},
    {order: ["skill", "plan", "pass", "section"], valid: false},
    {order: ["section", "skill", "plan", "pass"], valid: false},
])("Phase 4 reads finish before reviewing: $order", ({order, valid}) => {
    const events = order.map((id) => id === "pass"
        ? [{type: "assistant", message: {content: [{type: "text", text: "## Pass 1: Synthetic timing evidence only"}]}}]
        : [
            {type: "assistant", message: {content: [{type: "tool_use", id, name: "Read", input: {file_path: `/fixture/${id}.md`}}]}},
            {type: "user", message: {content: [{type: "tool_result", tool_use_id: id, content: "Synthetic read result"}]}},
        ]).flat() as AgentSdkResult["events"];
    const stage = {result: {events}, calls: parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls};
    const [skill, section, plan] = ["skill", "section", "plan"].map((id) =>
        stage.calls.find((candidate) => candidate.toolUseId === id)!);
    /**
     * 执行当前合成事件的读取时序校验
     */
    const check = () => assertPassReadOrder(stage, visualToolSpan(events, plan!), skill!, section!);
    if (valid) {
        check();
    } else {
        expect(check).toThrow();
    }
});
