/**
 * @fileoverview 验证规划外部复核的阶段装配和审计责任，并真跑生成的账本写入命令
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {PLAN_BASE_SECTION_FIELDS} from "../lib/services/plan.ts";
import type {BuildContext} from "../scripts/resolvers";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";
import {genPlanningVoicePass, genPlanningVoicePreflight} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {LEGACY_AGENT_LEVEL} from "./helpers/test-contract-patterns.ts";
import {planProject, projectRows} from "./helpers/artifact-handoff.ts";

const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/"};

/**
 * 把连续空白换成一个空格，检查不受换行位置影响
 * @param value 生成的文字
 */
function flat(value: string): string {
    return value.replace(/\s+/g, " ");
}

describe("outside voice generator", () => {
    test("Plan Review uses the single-result protocol and parent transaction", () => {
        const context = {...ctx, hostName: "claude"} as const;
        const output = genOutsideVoice(context);
        const preflightAt = output.indexOf(genPlanningVoicePreflight(context));
        expect(preflightAt).toBeGreaterThanOrEqual(0);
        expect(output.indexOf(genPlanningVoicePass(context, "plan-review"))).toBeGreaterThan(preflightAt);
        expect(output).toContain("Do not dispatch Claude after a usable external result");
        expect(output).toContain("latest strict readback");
        expect(flat(output)).toContain("include both claims and their evidence in the same question");
        expect(flat(output)).toContain("Recommend A or B in that question and explain in one sentence why the evidence favors it.");
        expect(flat(output)).toContain("Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan Direction writers used earlier.");
        expect(flat(output)).toContain('Run `bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP"` after each Plan write and retain the result as `PLAN_SNAPSHOT`.');
        expect(flat(output)).toContain("recheck affected sections and review any previously skipped section that now applies");
        expect(output).not.toContain("again before Phase 6");
        expect(flat(output)).toContain("Set `outsideVoice` to `null` when the pass is disabled or neither permitted attempt is usable.");
        expect(output).toContain("Phase 6 strict transaction");
        expect(output).not.toContain('"type":"outside-voice"');
        expect(flat(output)).toContain("Show the complete usable answer");
        expect(flat(output)).toContain("Retain the actual source and distinct findings.");
        expect(flat(output)).toContain("If the user has already settled an item, report their decision without asking again unless new evidence could change it.");
        expect(flat(output)).toContain("For each item that needs a decision, use AskUserQuestion with four options: A) accept it and change the Plan; B) keep the current Plan without re-arguing; C) investigate first, then return to the same question; D) add it to TODOS.md through the Phase 6 TODO proposals.");
        expect(flat(output)).toContain("If a usable outside result has no tension with the primary review, note: \"No review tension — both reviewers agree.\"");
    });
    test("engineering review records its real result", () => {
        const context = {...ctx, skillName: "plan-eng-review"} as const;
        const output = genOutsideVoice(context);
        const preflightAt = output.indexOf(genPlanningVoicePreflight(context));
        expect(preflightAt).toBeGreaterThanOrEqual(0);
        expect(output.indexOf(genPlanningVoicePass(context, context.skillName))).toBeGreaterThan(preflightAt);
        expect(flat(output)).toContain("Show the complete usable answer");
        expect(flat(output)).toContain("Retain the actual source and distinct findings");
        expect(output).toContain('"phase":"plan-eng-review"');
        expect(output).toContain('"plan":"<basename>"');
        expect(output).toContain('"findings":N');
        expect(output).toContain('"source":"<agent>-only|subagent-only"');
        expect(output).toContain('"consensus_confirmed":0,"consensus_disagree":0');
        expect(output).toContain("If no outside result is usable, do not write this record");
        expect(output).not.toContain('"source":"<agent>+subagent');
        expect(flat(output)).toContain("save that finding now through the shared TODO add policy unless host Plan Mode prohibits root TODOS.md writes, in which case retain the approval for the post-exit add and state that it is pending.");
        expect(flat(output)).toContain("When written now, report the returned item ID, state, and write result on success, or follow that policy's write-failure instructions and report the actual error.");
    });

    test("engineering keeps settled decisions and offers four options for open findings", () => {
        const output = flat(genOutsideVoice({...ctx, skillName: "plan-eng-review"}));
        expect(output).toContain("If the user has already settled an item, report their decision without asking again unless new evidence could change it.");
        expect(output).toContain("For each finding or disagreement that needs a decision, use AskUserQuestion");
        for (const option of ["A) Accept the outside finding and change the Plan", "B) Keep the current approach without re-arguing", "C) Investigate first, then return to the same question", "D) Record a TODO in TODOS.md"]) {
            expect(output).toContain(option);
        }
        expect(output).toContain("If a usable outside result has no tension with the primary review, note: \"No review tension — both reviewers agree.\"");
    });

    test("engineering reports failed ledger writes and continues with primary outputs", () => {
        const output = flat(genOutsideVoice({...ctx, skillName: "plan-eng-review"}));
        expect(output).toContain("If the write succeeds, use its receipt. If it fails, report the actual diagnostic, explain that the ledger entry could not be confirmed, and continue with the primary review's outputs.");
        expect(output).not.toContain("acquire the write lock");
        expect(output).not.toContain("read back once more");
    });
    test("engineering review skips the local Codex fallback after external success", () => {
        expect(genOutsideVoice({...ctx, skillName: "plan-eng-review", hostName: "codex"})).toContain("Do not dispatch Codex after a usable external result");
    });
    test.each(["claude", "codex", "agy"])("%s pins the same reviewer for dispatch and recording", (hostName) => {
        for (const skillName of ["plan-review", "plan-eng-review"]) {
            const output = genOutsideVoice({...ctx, hostName, skillName});
            const record = skillName === "plan-review" ? "Set `outsideVoice` to `null`" : "**Ledger record.**";
            expect(output.split(record)[1]).toContain("Omit `agent` if there is no preflight receipt or the receipt has no `agent`.");
            expect(output).toContain(`--host ${hostName} run review --agent "$REVIEW_AGENT"`);
            expect(output).not.toMatch(LEGACY_AGENT_LEVEL);
            expect(output).toContain("source: <agent>-only");
        }
        expect(genOutsideVoice({...ctx, hostName, skillName: "plan-eng-review"})).toContain(`"host":"${hostName}","agent":"<agent>"`);
    });
    test.each(["claude", "codex", "agy"])("unsupported consumers fail construction on %s", (hostName) => {
        expect(() => genOutsideVoice({...ctx, skillName: "review", hostName})).toThrow("OUTSIDE_VOICE");
    });
});

describe("generated engineering outside-voice ledger command", () => {
    test("writes one Plan-bound record that reads back with the actual source, findings, status and zero consensus", () => {
        const root = mkdtempSync(join(tmpdir(), "gen-outside-voice-"));
        try {
            const repo = join(root, "repo");
            const runtime = join(root, "runtime with spaces");
            symlinkSync(join(import.meta.dir, ".."), runtime, process.platform === "win32" ? "junction" : "dir");
            const env: Record<string, string> = {...process.env as Record<string, string>, HOME: join(root, "home"),
                PARAX_STATE_ROOT: join(root, "state"), TMPDIR: join(root, "tmp"), PARAX_ROOT: runtime,
                GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
                GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"};
            for (const path of [repo, env.HOME!, env.TMPDIR!]) {
                mkdirSync(path, {recursive: true});
            }
            writeFileSync(join(repo, "README.md"), "fixture\n");
            /**
             * 在临时测试仓库里执行命令
             * @param command 要执行的命令
             * @param input 命令的标准输入
             */
            const run = (command: string, input?: string) => spawnSync("bash", ["-c", command], {cwd: repo, env, input, encoding: "utf8"});
            expect(run("git init -q -b main && git add README.md && git commit -qm seed").status).toBe(0);
            const published = run('bun "$PARAX_ROOT/bin/parax-plan.ts" publish', JSON.stringify({
                ...Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field]) => [field, null])),
                title: "Sample queue", problemStatement: "Improve the sample queue.",
                independentReviewEvidence: null, reviewerConcerns: null,
            }));
            expect(published.status, published.stderr).toBe(0);
            const plan = published.stdout.match(/^PLAN_PUBLISHED=(.+)$/m)![1]!;
            const project = planProject(env, plan);
            const command = [...genOutsideVoice({...ctx, skillName: "plan-eng-review"}).matchAll(/```bash\n([\s\S]*?)```/g)]
                .map((match) => match[1]!).find((value) => value.includes('"type":"outside-voice"'))!
                .replace('"clean|issues_found"', '"issues_found"').replace("<basename>", basename(plan))
                .replaceAll("<agent>", "codex").replace('"codex-only|subagent-only"', '"codex-only"').replace('"findings":N', '"findings":2');
            const written = run(command);
            expect(written.status, written.stderr).toBe(0);
            const read = run('bun "$PARAX_ROOT/bin/parax-review-log.ts" read');
            expect(read.status, read.stderr).toBe(0);
            const records = JSON.parse(read.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject({type: "outside-voice", status: "issues_found", plan: basename(plan),
                phase: "plan-eng-review", host: "claude", agent: "codex", source: "codex-only", findings: 2, consensus_confirmed: 0, consensus_disagree: 0});
            expect(projectRows(project, `SELECT r.plan_id, p.plan_key FROM parax_reviews r
                LEFT JOIN parax_plans p ON p.id = r.plan_id WHERE r.kind = 'outside-voice'`))
                .toEqual([{plan_id: expect.any(String), plan_key: basename(plan)}]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
