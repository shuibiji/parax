/**
 * @fileoverview 验证 Codex 生成技能使用宿主原生协议和安全接线
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genImplementationParallelismAdvisory} from "../scripts/resolvers/gen-implementation-parallelism-advisory.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";
import {genShipSubagentProtocol} from "../scripts/resolvers/gen-ship-subagent-protocol.ts";
import type {BuildContext} from "../scripts/resolvers";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

/**
 * 生成后的 Skill 文档
 */
interface GeneratedSkillDocument {
    skill: string;
    body: string;
}

/**
 * Claude 代理语法违规位置
 */
interface AgentSyntaxViolation {
    kind: string;
    line: number;
    match: string;
}

// Claude 宿主专用的代理调用语法
const CLAUDE_AGENT_SYNTAX = [
    {kind: "agent-tool", pattern: /\bAgent tool\b/gi},
    {kind: "subagent-type", pattern: /\bsubagent_type\b/g},
    {kind: "agent-type", pattern: /\bagent_type\b/g},
    {kind: "worktree-isolation", pattern: /\bisolation\s*:\s*["']worktree["']/g},
    {kind: "background-parameter", pattern: /\brun_in_background\b/g},
    {kind: "call-agent", pattern: /\bcall an Agent\b/gi},
    {kind: "claude-subagent", pattern: /\bClaude sub-?agent\b/gi},
] as const;

/**
 * 生成全部受支持的 Codex Skill 文档
 * @param root 仓库根目录
 * @returns 按名称排序的 Skill 文档
 */
function generatedCodexSkillDocuments(root: string): GeneratedSkillDocument[] {
    const host = getHostConfig("codex");
    return templateDirectories(root).map((skill) => {
        const tmplPath = join(root, "skills", skill, "SKILL.md.tmpl");
        const generated = buildExternalSkill(host, skill, tmplPath, root);
        return {skill, body: generated.files[0]!.content};
    });
}

/**
 * 查找文档中的 Claude 代理专用语法
 * @param body Skill 文档正文
 * @returns 按行号排序的违规位置
 */
function claudeAgentSyntaxViolations(body: string): AgentSyntaxViolation[] {
    const violations: AgentSyntaxViolation[] = [];
    for (const rule of CLAUDE_AGENT_SYNTAX) {
        for (const match of body.matchAll(rule.pattern)) {
            const offset = match.index;
            violations.push({
                kind: rule.kind,
                line: body.slice(0, offset).split("\n").length,
                match: match[0],
            });
        }
    }
    return violations.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
}

const ROOT = join(import.meta.dir, "..");
const DOCUMENTS = generatedCodexSkillDocuments(ROOT);
const CLAUDE_CONTEXT: BuildContext = {
    skillName: "review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    hostName: "claude",
};
const CODEX_CONTEXT: BuildContext = {...CLAUDE_CONTEXT, hostName: "codex"};

/**
 * 读取指定 Codex Skill 的生成正文
 * @param name Skill 名称
 * @returns Skill 正文
 */
function skill(name: string): string {
    const document = DOCUMENTS.find((item) => item.skill === name);
    if (!document) {
        throw new Error(`missing generated Codex skill: ${name}`);
    }
    return document.body;
}

/**
 * 统计短语在正文中的出现次数
 * @param body 待检查正文
 * @param phrase 目标短语
 * @returns 出现次数
 */
function occurrences(body: string, phrase: string): number {
    return body.split(phrase).length - 1;
}

describe("host-aware agent resolvers", () => {
    test("Plan and Autoplan select one external target and keep a native fallback", () => {
        for (const [context, local, tool] of [
            [CLAUDE_CONTEXT, "Claude", "Agent tool"],
            [CODEX_CONTEXT, "Codex", "spawn_agent"],
        ] as const) {
            const review = genPlanIndependentReview(context);
            expect(review).toContain(`parax-agent.ts" --host ${context.hostName} run review --agent "$REVIEW_AGENT"`);
            expect(review).toContain("Keep the preflight JSON's `agent` as `REVIEW_AGENT`");
            expect(review).toContain(`dispatch one fresh ${local} subagent with the ${tool}`);
            expect(review).toContain("Keep at most one usable result");
            const setup = genAutoplanVoiceRules(context, "setup");
            expect(setup).toContain(`blind-subagent/contextual-external participants`);
            expect(setup).toContain(`--host ${context.hostName} preflight`);
            expect(setup).not.toContain("single-host review");
        }
    });

    test("review checklists and implementation parallelism follow the target host", () => {
        expect(genReviewParallelChecklists("review", "codex")).toContain("spawn_agent");
        expect(genImplementationParallelismAdvisory(CLAUDE_CONTEXT))
            .toContain('isolation: "worktree"');
        expect(genImplementationParallelismAdvisory(CODEX_CONTEXT))
            .toContain("separate git worktrees or parallel workspaces");
    });

    test("fragment resolvers reject missing and unknown fragment names", () => {
        expect(() => genAutoplanVoiceRules(CODEX_CONTEXT)).toThrow(
            "AUTOPLAN_VOICE_RULES requires a fragment name",
        );
        expect(() => genAutoplanVoiceRules(CODEX_CONTEXT, "missing")).toThrow(
            'unknown AUTOPLAN_VOICE_RULES fragment "missing"',
        );
        expect(() => genShipSubagentProtocol(CODEX_CONTEXT)).toThrow(
            "SHIP_SUBAGENT_PROTOCOL requires a fragment name",
        );
        expect(() => genShipSubagentProtocol(CODEX_CONTEXT, "missing")).toThrow(
            'unknown SHIP_SUBAGENT_PROTOCOL fragment "missing"',
        );
    });
});

describe("Codex generated skills use the native agent protocol", () => {
    test("automatically checks all 29 supported Codex skills", () => {
        expect(DOCUMENTS).toHaveLength(29);
        expect(DOCUMENTS.map(({skill}) => skill)).toContain("case-review");
        const violations = DOCUMENTS.flatMap((document) =>
            claudeAgentSyntaxViolations(document.body).map((violation) => ({
                skill: document.skill,
                ...violation,
            })),
        );
        expect(violations).toEqual([]);
    });

    test("uses the Codex model family instead of the Claude behavior patch", () => {
        expect((getHostConfig("codex") as {defaultModel?: string}).defaultModel).toBe("gpt");
        for (const document of DOCUMENTS) {
            expect(document.body, document.skill)
                .not.toContain("## Model-Specific Behavioral Patch (claude)");
        }
    });

    test("generates the Codex safety skills with real Hook activation", () => {
        expect(DOCUMENTS.map(({skill}) => skill)).toEqual(expect.arrayContaining([
            "careful",
            "freeze",
            "unfreeze",
        ]));
        const careful = skill("careful");
        const freeze = skill("freeze");
        const unfreeze = skill("unfreeze");
        expect(careful).toContain("parax-codex-safety.ts careful-enable");
        expect(careful).toContain("careful-approve <token>");
        expect(careful).toContain("consumed once for MEDIUM or PASS");
        expect(freeze).toContain("hooks/codex/safety-hook");
        expect(freeze).toContain("PreToolUse(apply_patch)");
        expect(freeze).toContain('parax-freeze.ts" activate');
        expect(freeze).toContain("hookSpecificOutput.additionalContext");
        expect(freeze).not.toContain("Otherwise use AskUserQuestion");
        expect(unfreeze).toContain("hooks/codex/safety-hook");
        expect(unfreeze).toContain("$parax-freeze");
        for (const document of [careful, freeze, unfreeze]) {
            expect(document).not.toContain("Claude Code only");
            expect(document).not.toContain("hosts/claude/hooks");
            expect(document).not.toContain("hooks/claude");
            expect(document).not.toContain("hooks/hooks.json");
        }
    });

    test("ship dispatches and waits for both independent audits with fresh context", () => {
        const out = skill("ship");
        const start7 = out.indexOf("## Step 7: Test Coverage Audit");
        const start8 = out.indexOf("## Step 8: Plan Completion Audit");
        const end8 = out.indexOf("## Step 8.1: Plan Verification");
        expect(start7).toBeGreaterThanOrEqual(0);
        expect(start8).toBeGreaterThan(start7);
        expect(end8).toBeGreaterThan(start8);
        const coverage = out.slice(start7, start8);
        const completion = out.slice(start8, end8);
        const standalone = completion.indexOf("`SHIP_MODE=standalone` → do **not** call `spawn_agent` for Step 8");
        expect(standalone).toBeGreaterThanOrEqual(0);
        expect(completion.indexOf("**Dispatch the pipeline audit with `spawn_agent`")).toBeGreaterThan(standalone);
        for (const [section, task, sender, spawnCount] of [
            [coverage, "coverage_audit", "COVERAGE_AGENT_TASK", 1],
            [completion, "plan_completion_audit", "PLAN_AUDIT_AGENT_TASK", 2],
        ] as const) {
            expect(occurrences(section, "spawn_agent")).toBe(spawnCount);
            expect(occurrences(section, "wait_agent")).toBe(1);
            expect(occurrences(section, 'fork_turns: "none"')).toBe(1);
            const dispatch = section.indexOf("with `spawn_agent`.**");
            const prompt = section.indexOf("**Subagent prompt:**");
            const collect = section.indexOf("**Collect the audit result before parent processing.**");
            const parent = section.indexOf("**Parent processing:**");
            expect(dispatch).toBeGreaterThanOrEqual(0);
            expect(prompt).toBeGreaterThan(dispatch);
            expect(collect).toBeGreaterThan(prompt);
            expect(parent).toBeGreaterThan(collect);
            expect(section.slice(dispatch, prompt)).toContain(`task_name: "${task}"`);
            expect(section.slice(collect, parent)).toContain(`\`Sender\` matches \`${sender}\``);
        }
    });

    test.each(["review", "ship"])("%s hands both checklist prompts to native read-only tasks", (consumer) => {
        const text = skill(consumer);
        const [start, end] = consumer === "review"
            ? ["### 2.4 Quality checklists", "### 2.5 Fix-First Review"]
            : ["## Step 9: Pre-Landing Review", "## Step 11: Adversarial review"];
        const section = text.slice(text.indexOf(start), text.indexOf(end));
        const domain = section.slice(section.indexOf("Each subagent's prompt:"), section.indexOf("### Merge findings"));
        const gap = section.slice(section.indexOf('Prompt: "The first N checklists'), section.indexOf("### Record hit rates"));
        for (const prompt of [domain, gap]) {
            expect(prompt).toContain("Review the current diff and any necessary source files read-only");
            expect(prompt).toContain("the parent handles edits and test execution");
            expect(prompt).toContain("read-only file tools or shell");
            expect(prompt).toContain("read its link text, not the target");
        }
        expect(section).toContain("$parax-implement reads the same baseline");
        expect(section).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/skills/checklists/references/simplification.md");
        expect(occurrences(section, "spawn_agent")).toBe(2);
        expect(occurrences(section, "wait_agent")).toBe(1);
        expect(section.slice(section.indexOf("### Gap sweep"), section.indexOf('Prompt: "The first N checklists')))
            .toContain("Collect its result using the rules under **Parallel dispatch**.");
        expect(section).toContain("mark each affected check as `error`");
        expect(section).toContain("Use the material-read error rule above");
    });

    test("Ship writes a checklist score through a spaced runtime path and reads it from the same branch", () => {
        const ship = skill("ship");
        const step = ship.slice(ship.indexOf("## Step 9: Pre-Landing Review"), ship.indexOf("## Step 11: Adversarial review"));
        const writer = step.match(/^echo '.*"via":"ship".*' \| (bun [^\n]+parax-review-log\.ts" write)$/m)?.[1];
        expect(writer).toBeDefined();
        expect(step).toContain("forced checks run sequentially on a small diff");
        expect(step).toContain("no checklist was attempted and there is no error to record");
        const cwd = mkdtempSync(join(tmpdir(), "parax-checklist-ledger-"));
        try {
            const runtime = join(cwd, "runtime with spaces");
            symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
            const env = {...process.env, HOME: cwd, PARAX_ROOT: runtime, PARAX_STATE_ROOT: join(cwd, "state"), PARAX_PROJECT_SLUG: "fixture"};
            for (const args of [["init", "-q", "-b", "topic"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "fixture"]]) {
                const git = Bun.spawnSync(["git", ...args], {cwd, env});
                expect(git.exitCode, git.stderr.toString()).toBe(0);
            }
            const row = {type: "review", plan: "none", via: "ship", status: "issues_found", issues_found: 1, critical: 0,
                informational: 1, quality_score: 9.5, checklists: {testing: {dispatched: true, findings: 1, critical: 0, informational: 1}}};
            const written = Bun.spawnSync(["bash", "-c", writer!], {cwd, env, stdin: Buffer.from(JSON.stringify(row))});
            expect(written.exitCode, written.stderr.toString()).toBe(0);
            const receipt = JSON.parse(written.stdout.toString());
            expect(receipt.ledgerPath).toBe(join(env.PARAX_STATE_ROOT, "parax.db"));
            expect(receipt.records).toEqual([expect.objectContaining(row)]);
            const read = Bun.spawnSync([process.execPath, join(runtime, "bin/parax-review-log.ts"), "read", "--branch"], {cwd, env});
            expect(read.exitCode, read.stderr.toString()).toBe(0);
            expect(JSON.parse(read.stdout.toString().split("\n---HEAD---")[0]!)).toEqual(receipt.records);
        } finally {
            rmSync(cwd, {recursive: true, force: true});
        }
    });

    test("learn resolves the installed Codex runtime from HOME", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-codex-default-path-"));
        try {
            const runtimeRoot = join(home, ".parax", "runtimes", "codex");
            mkdirSync(runtimeRoot, {recursive: true});
            symlinkSync(join(ROOT, "bin"), join(runtimeRoot, "bin"), "junction");
            const expression = skill("learn").match(/\$\{PARAX_ROOT:-[^}]+\}/)?.[0];
            const check = `test "${expression}" = "$HOME/.parax/runtimes/codex" && test -d "${expression}/bin"`;
            const probe = Bun.spawnSync(["sh", "-c", check], {
                cwd: home, env: {HOME: home, PATH: process.env.PATH},
            });
            expect(probe.exitCode, probe.stderr.toString()).toBe(0);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("review-chain skills avoid substituting local Codex for external review", () => {
        expect(skill("codex")).toContain('parax-agent.ts" --host codex preflight');
        expect(skill("codex")).toContain("--host codex run challenge");
        expect(skill("plan-review")).toContain("## Phase 5: Outside Voice");
        expect(skill("plan-eng-review")).toContain("## Outside Voice");
        for (const name of ["plan-review", "plan-eng-review"]) {
            const out = skill(name);
            expect(out).toContain('--host codex run review --agent "$REVIEW_AGENT"');
            expect(out).toContain("`host: codex` and `agent: <agent>`");
            expect(out).toContain("fresh Codex subagent with the spawn_agent");
            expect(out).not.toContain("parax-plan-review-voices.ts");
        }
        expect(skill("plan-review")).toMatch(/### Spec Review\s+After the first strict readback, dispatch one reviewer with `spawn_agent`/);
        for (const name of ["plan-case-review", "autoplan"]) {
            const out = skill(name);
            expect(out, name).toContain("blind and contextual outside voices");
            expect(out, name).toContain("Invoke the blind reviewer as a Codex subagent (spawn_agent");
            expect(out, name).toContain('--host codex run review --agent "$REVIEW_AGENT"');
            expect(out, name).not.toContain("[external-claude-unavailable]");
            expect(out, name).not.toContain("single-host review");
        }
        expect(skill("autoplan")).toContain("blind-subagent/contextual-external participants");
    });

    test("plan offers one independent external review between premises and alternatives", () => {
        const out = skill("plan");
        const premise = "## Phase 3: Premise Challenge";
        const review = "## Independent Review (optional)";
        const alternatives = "## Phase 4: Alternatives Generation";
        for (const heading of [premise, review, alternatives]) {
            expect(occurrences(out, heading)).toBe(1);
        }
        expect(out.indexOf(premise)).toBeLessThan(out.indexOf(review));
        expect(out.indexOf(review)).toBeLessThan(out.indexOf(alternatives));
        expect(out).toContain("SECOND OPINION (<agent>):");
        expect(out).not.toContain("SECOND OPINION (Codex):");
    });

    test("plan engineering review gives host-neutral workspace guidance before implementation tasks", () => {
        const out = skill("plan-eng-review");
        const advisory = "\n### Implementation parallelism\n";
        const tasks = "\n### Implementation Tasks\n";
        expect(occurrences(out, advisory)).toBe(1);
        expect(occurrences(out, tasks)).toBe(1);
        const start = out.indexOf(advisory);
        const end = out.indexOf(tasks);
        expect(start).toBeLessThan(end);
        expect(out.slice(start, end)).toContain("separate git worktrees or parallel workspaces");
        expect(out).not.toContain('isolation: "worktree"');
    });
});
