/**
 * @fileoverview 验证长期决定的即时记录、plan 的发布后记录、来源取值和失败处理
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {renderTemplate, SKILL_PREAMBLE_TIERS} from "../scripts/gen-skill-docs.ts";
import {DECISION_WRITE, genCaptureDecisions} from "../scripts/resolvers/gen-capture-decisions.ts";

// 在 Skill 开始处加入即时规则的入口
const IMMEDIATE = [
    "plan-review", "plan-design-review", "plan-eng-review", "plan-case-review",
    "design-consultation", "design-shotgun", "design-html", "design-review",
];

/**
 * 把换行和连续空白换成一个空格，方便检查跨行的句子
 * @param text 原文
 * @returns 换成单个空格后的文字
 */
function flat(text: string): string {
    return text.replace(/\s+/g, " ");
}

/**
 * 把本轮评审结果填进生成的摘要写入命令
 */
function summaryCommand(): string {
    const summary = genCaptureDecisions("plan-review").split("### Plan Review direction summary")[1]!;
    const command = summary.match(/```bash\n([\s\S]*?)```/)![1]!;
    return command.replace(/^\{.*\}$/m, (json) => {
        const row = JSON.parse(json);
        row.decision = row.decision.replace("<MODE>", "HOLD").replace("<SCOPE_SUMMARY>", "3 items");
        row.rationale = row.rationale.replace("<VERDICT>", "Keep the accepted scope");
        row.alternatives_considered = 'Keep "Export"\nor reduce the scope';
        return JSON.stringify(row);
    });
}

/**
 * 用模拟的决定命令执行 plan-review 摘要的写入脚本
 * @param stub 模拟命令的脚本内容
 * @returns 退出码、标准错误和模拟命令收到的输入
 */
function runSummaryWrite(stub: string): {status: number; stderr: string; received: string} {
    const runtime = mkdtempSync(join(tmpdir(), "parax-decision runtime-"));
    try {
        mkdirSync(join(runtime, "bin"));
        writeFileSync(join(runtime, "bin", "parax-decision.ts"), stub);
        const result = Bun.spawnSync(["bash", "-c", summaryCommand()], {
            cwd: runtime,
            env: {...process.env, PARAX_ROOT: runtime, DECISION_JSON: '{"decision":"An earlier decision"}'},
            stdout: "pipe",
            stderr: "pipe",
        });
        return {
            status: result.exitCode ?? -1,
            stderr: result.stderr.toString(),
            received: readFileSync(join(runtime, "received.txt"), "utf8"),
        };
    } finally {
        rmSync(runtime, {recursive: true, force: true});
    }
}

test("each tier-two skill has exactly one general decision write example across its main text and sections", () => {
    const dedicated: string[] = [];
    const shared: string[] = [];
    for (const [skill, tier] of Object.entries(SKILL_PREAMBLE_TIERS)) {
        if (tier !== 2) {
            continue;
        }
        const dir = join(import.meta.dir, "..", "skills", skill);
        const templates = ["SKILL.md.tmpl", ...new Bun.Glob("sections/*.md.tmpl").scanSync(dir)];
        const rendered = templates.map((name) => renderTemplate(readFileSync(join(dir, name), "utf8"), skill)).join("\n");
        const recovery = rendered.split("## Context Recovery (soft directive)\n")[1]!.split("\n## ")[0]!;
        expect(rendered.split(DECISION_WRITE).length - 1, skill).toBe(1);
        if (recovery.includes(DECISION_WRITE)) {
            shared.push(skill);
        } else {
            dedicated.push(skill);
            expect(recovery, skill).toContain("use this skill's Capture Decisions section");
            expect(rendered, skill).toContain("## Capture Decisions");
        }
    }
    expect(dedicated.sort()).toEqual(["plan", ...IMMEDIATE].sort());
    expect(shared).toHaveLength(11);
});

describe("immediate capture entries", () => {
    test.each(IMMEDIATE)("%s records a durable decision as soon as it forms, without a Plan", (skill) => {
        const output = flat(genCaptureDecisions(skill));
        expect(output).toContain("Apply this rule throughout this skill, from its first step: as soon as a durable decision forms");
        expect(output).toContain("record it before continuing the current step");
        expect(output).toContain("No `PLAN_FILE`, `PLAN_SNAPSHOT`, or saved artifact is required.");
        expect(output).toContain("After each write attempt, read the active snapshot");
        expect(output).toContain("When a decision replaces an active row, pass that row's exact id through `supersede` instead");
        expect(genCaptureDecisions(skill)).not.toContain("Plan published successfully.\nDecision Log write failed");
    });

    test("user-confirmed and agent-made decisions are both recorded with their own source", () => {
        const output = flat(genCaptureDecisions("design-review"));
        expect(output).toContain("This covers decisions the user explicitly confirmed and decisions you made within the authority the user gave you.");
        expect(output).toContain("Set `source` to `user` for a decision the user confirmed or `agent` for one you made within the authority the user gave you.");
        expect(output).toContain("\"scope\":\"repo\",\"source\":\"<user|agent>\",\"confidence\":8}");
    });

    test("ordinary choices, drafts, unapproved suggestions and already recorded decisions are not written", () => {
        const output = flat(genCaptureDecisions("design-shotgun"));
        expect(output).toContain("Skip ordinary one-round choices, drafts, unapproved suggestions, and a decision the question rules already recorded in full (reuse that record and its id).");
        expect(output).toContain("Do not record every design option, image approval, or finding as a durable decision.");
    });

    test("a write or readback failure is reported and the current step continues", () => {
        const output = flat(genCaptureDecisions("plan-design-review"));
        expect(output).toContain("Report any diagnostics on stderr, even when the read succeeds.");
        expect(output).toContain("On success, use the JSON array to check the relevant records; the snapshot includes active decisions from across the project.");
        expect(output).toContain("If a write or readback fails, identify the affected decision and continue the current step.");
    });

    test("Plan Review also writes its branch direction summary, separate from the durable decisions", () => {
        const output = genCaptureDecisions("plan-review");
        expect(output).toContain("Apply this rule throughout this skill, from its first step");
        expect(flat(output)).toContain("After the accepted Plan is published and the Plan Review Ledger is written successfully, write one branch-scoped summary");
        expect(output).toContain("{\"decision\":\"Plan review (<MODE>): <SCOPE_SUMMARY>\"");
        const summary = output.split("### Plan Review direction summary")[1]!;
        expect(summary).toContain('"alternatives_considered":"<ALTERNATIVES_CONSIDERED>"');
        expect(flat(summary)).toContain("Serialize the completed object as one line of JSON");
        expect(output).toContain("\"scope\":\"branch\",\"source\":\"skill\",\"confidence\":8}");
        expect(flat(output)).toContain("It is recorded separately from the durable decisions above");
        expect(output).toContain("Decision Log write failed; the published Plan remains valid.");
        expect(flat(output)).toContain("do not roll back, block, or invalidate the already published Plan");
    });

    test("the summary write passes the record through standard input and continues after a failure", () => {
        const record = "const input = await Bun.stdin.text();\nawait Bun.write(\"received.txt\", input);\n";
        const saved = runSummaryWrite(`${record}process.stdout.write('{"id":"d-1"}');\n`);
        expect(saved.status).toBe(0);
        expect(JSON.parse(saved.received).decision).toBe("Plan review (HOLD): 3 items");
        expect(saved.stderr).not.toContain("Decision Log write failed");
        const failed = runSummaryWrite(`${record}process.stderr.write("disk full\\n");\nprocess.exit(1);\n`);
        expect(failed.status).toBe(0);
        expect(failed.stderr).toContain("disk full");
        expect(failed.stderr).toContain("Decision Log write failed; the published Plan remains valid.");
    });

    test("engineering review keeps its direction summary as a separate caller-written record", () => {
        const output = flat(genCaptureDecisions("plan-eng-review"));
        expect(output).toContain("The engineering direction summary is a separate record: this skill writes it through the existing generic writer after this run's Ledger succeeds");
        expect(output).not.toContain("Plan review (<MODE>)");
    });
});

describe("plan records after publication", () => {
    test("waits for the accepted Plan and its snapshot, records both sources and reuses recorded decisions", () => {
        const output = flat(genCaptureDecisions("plan"));
        expect(output).toContain("After plan has published the accepted Plan and received its strict snapshot (`PLAN_SNAPSHOT`)");
        expect(output).toContain("those the user confirmed and those you made within the authority the user gave you");
        expect(output).toContain("reuse that record and its id instead of writing it again");
        expect(output).not.toContain("Apply this rule throughout this skill");
    });

    test("writes nothing when no decision is durable, and still reads the snapshot", () => {
        const output = flat(genCaptureDecisions("plan"));
        expect(output).toContain("If nothing crosses that durability boundary, write nothing.");
        expect(output).toContain("After all write attempts, or immediately when there is nothing durable to write, read the active snapshot");
    });

    test("supports the three scopes, writing and superseding", () => {
        const output = genCaptureDecisions("plan");
        expect(output).toContain("Use `scope:\"branch\"` for a decision that applies only to the current branch, or `scope:\"issue\"` with an explicit `issue` value");
        expect(output).toContain("printf '%s' \"$DECISION_JSON\" | bun \"${PARAX_ROOT}/bin/parax-decision.ts\" write");
        expect(output).toContain("| bun \"${PARAX_ROOT}/bin/parax-decision.ts\" supersede \"<target-id>\"");
        expect(output).toContain("bun \"${PARAX_ROOT}/bin/parax-decision.ts\" read-active");
    });

    test("a failed write reports the error and leaves the Plan on its original return path", () => {
        const output = genCaptureDecisions("plan");
        expect(output).toContain("Plan published successfully.\nDecision Log write failed: <actual error>");
        expect(output).toContain("Continue with any remaining decisions.");
        expect(output).toContain("For a standalone Plan, continue to Handoff. If another workflow called Plan, finish the applicable post-publication steps and return the published Plan path and snapshot to the caller.");
    });

    test("a readback failure is not reported as a write failure", () => {
        const output = flat(genCaptureDecisions("plan"));
        expect(output).toContain("If the command fails or stdout is not a JSON array, explain why the snapshot could not be read.");
        expect(output).toContain("A readback error does not undo a confirmed write.");
    });
});

describe("generated decision write commands", () => {
    test("the extracted commands replace a decision and preserve review summary alternatives", () => {
        const root = join(import.meta.dir, "..");
        const repo = mkdtempSync(join(tmpdir(), "parax-capture-decisions-run-"));
        try {
            const runtime = join(repo, "runtime with spaces");
            symlinkSync(root, runtime);
            const base = {...process.env, HOME: repo, PARAX_STATE_ROOT: join(repo, ".state"), PARAX_ROOT: runtime};
            Bun.spawnSync(["git", "init", "-q", "-b", "main"], {cwd: repo});
            const [write, supersede, readActive] = [...genCaptureDecisions("plan-design-review").matchAll(/```bash\n([\s\S]*?)```/g)]
                .map((match) => match[1]!.trim()) as [string, string, string];
            /**
             * 生成一条用户确认的仓库范围决定输入
             * @param text 决定内容
             */
            const decision = (text: string) => JSON.stringify({decision: text, rationale: "test", alternatives_considered: "none", scope: "repo", source: "user", confidence: 8});
            const first = Bun.spawnSync(["bash", "-c", write], {cwd: repo, env: {...base, DECISION_JSON: decision("Use the first layout")}, stdout: "pipe", stderr: "pipe"});
            expect(first.exitCode, first.stderr.toString()).toBe(0);
            const id = (JSON.parse(first.stdout.toString()) as {id: string}).id;
            const second = Bun.spawnSync(["bash", "-c", supersede.replace("<target-id>", id)], {cwd: repo, env: {...base, DECISION_JSON: decision("Use the second layout")}, stdout: "pipe", stderr: "pipe"});
            expect(second.exitCode, second.stderr.toString()).toBe(0);
            const active = Bun.spawnSync(["bash", "-c", readActive], {cwd: repo, env: base, stdout: "pipe", stderr: "pipe"});
            expect(active.exitCode, active.stderr.toString()).toBe(0);
            expect((JSON.parse(active.stdout.toString()) as {decision: string}[]).map((entry) => entry.decision)).toEqual(["Use the second layout"]);

            const saved = Bun.spawnSync(["bash", "-c", summaryCommand()], {
                cwd: repo,
                env: {...base, DECISION_JSON: decision("An earlier decision")},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(saved.exitCode, saved.stderr.toString()).toBe(0);
            expect(JSON.parse(saved.stdout.toString()).alternatives_considered).toBe('Keep "Export"\nor reduce the scope');
            const readback = Bun.spawnSync(["bash", "-c", readActive], {cwd: repo, env: base, stdout: "pipe", stderr: "pipe"});
            expect(readback.exitCode, readback.stderr.toString()).toBe(0);
            expect(JSON.parse(readback.stdout.toString())).toContainEqual(expect.objectContaining({
                decision: "Plan review (HOLD): 3 items",
                rationale: "Keep the accepted scope",
                alternatives_considered: 'Keep "Export" or reduce the scope',
                scope: "branch",
                branch: "main",
                source: "skill",
                confidence: 8,
            }));
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });
});
