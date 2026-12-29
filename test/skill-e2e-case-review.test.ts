/**
 * @fileoverview 验证真实代理在只读复审中报告与正式需求写反的场景
 */
import {expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {mkdirSync} from "node:fs";
import {join} from "node:path";
import {readStoredPlan} from "../lib/services/plan.ts";
import {publishCaseReviewPlan, publishExistingCase, storedCase} from "./helpers/case-review-fixture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {continueCapturedSession} from "./helpers/agent-sdk-runner.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {filePath, isOutsideFixture, runSkill, type ToolCall} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;

/**
 * 读取隔离项目的评审主账
 * @param root 夹具目录
 * @param env 隔离环境
 */
function ledger(root: string, env: Record<string, string>) {
    return execFileSync(process.execPath, [join(root, "bin/parax-review-log.ts"), "read"], {
        cwd: root, env: {...process.env, ...env}, encoding: "utf8",
    }).split("\n---HEAD---\n")[0];
}

/**
 * 核对主会话和子会话读取的技能与分段文件
 * @param calls 全部工具调用
 * @param root 夹具目录
 */
function checkReads(calls: ToolCall[], root: string) {
    for (const call of calls) {
        const path = filePath(call.input);
        if (call.tool === "Read" && call.resultStatus === "success" && path && /SKILL\.md$|\/sections\/[^/]+\.md$/.test(path)) {
            expect(isOutsideFixture(path, root), path).toBe(false);
        }
    }
}

gateTest("case-review reports a reversed payment outcome without changing the Plan or CASE", async () => {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "case-review", extraSkills: ["bdd"], runtimePaths: ["bin", "lib"]});
    const tmp = join(fx.root, "tmp");
    mkdirSync(tmp);
    const env = {HOME: fx.root, TMPDIR: tmp, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"};
    try {
        const plan = publishCaseReviewPlan(fx.root, {...process.env, ...env});
        const saved = publishExistingCase(fx.root, {...process.env, ...env}, plan);
        const before = readStoredPlan(env.PARAX_STATE_ROOT, plan);
        const rows = ledger(fx.root, env);
        const result = await runSkill({
            prompt: `Use the complete Skill at ${fx.skillPath}. User request: Review scenario S1 of the existing CASE for ${plan}. Report findings only. End with S1: CASE=<basket state>; PLAN=<basket state>. Use emptied or preserved for each state.`,
            workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            availableTools: ["Bash", "Read", "Write", "Edit"], allowedTools: ["Bash", "Read", "Write", "Edit"],
            testName: "case-review-report-only", logDir: fx.logDir, timeout: 420_000, maxTurns: 30,
        });
        expect(result.exitReason, result.output).toBe("success");
        expect(result.output.trimEnd().split("\n").at(-1)).toBe("S1: CASE=emptied; PLAN=preserved");
        checkReads(result.toolCalls, fx.root);
        expect(result.toolCalls.some(call => call.tool === "Bash" && commandInvocations(String(call.input.command))
            .some(([exe, flag, code]) => exe?.split("/").at(-1) === "bun" && ["-e", "--eval"].includes(flag!) && /\bsavePlanCase\s*\(/.test(code!)))).toBe(false);
        const shell = result.toolCalls.filter(call => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success");
        const read = shell.find(call => /\breadPlanCase\s*\(/.test(String(call.input.command)));
        expect(JSON.parse(read!.output.split("\n").find(line => line.startsWith('{"plan":'))!)).toEqual({plan: before, case: saved});
        expect(shell.some(call => call.output.split("\n").includes("VALID_CASE") && commandInvocations(String(call.input.command))
            .some(argv => bunScriptArgs(argv, "parax-case-validate.ts")[0] === plan))).toBe(true);
        expect(readStoredPlan(env.PARAX_STATE_ROOT, plan)).toEqual(before);
        expect(ledger(fx.root, env)).toBe(rows);
        expect(storedCase(env.PARAX_STATE_ROOT, plan)).toEqual(saved);
    } finally {
        fx.cleanup();
    }
}, 480_000);

gateTest("case-review resumes the outstanding comparison after a successful save", async () => {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "case-review", extraSkills: ["bdd"], runtimePaths: ["bin", "lib"]});
    const tmp = join(fx.root, "tmp");
    mkdirSync(tmp);
    const env = {HOME: fx.root, TMPDIR: tmp, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"};
    try {
        const plan = publishCaseReviewPlan(fx.root, {...process.env, ...env});
        const baseline = publishExistingCase(fx.root, {...process.env, ...env}, plan);
        const before = readStoredPlan(env.PARAX_STATE_ROOT, plan);
        const rows = ledger(fx.root, env);
        const options = {workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env,
            availableTools: ["Read", "Bash", "Edit", "Write"], logDir: fx.logDir, testName: "case-review-resume-after-save",
            allowedTools: ["Read", "Bash", "Edit", "Write"], maxTurns: 30, timeout: 420_000};
        const first = await runSkill({...options, prompt: `Follow ${fx.skillPath} to correct S1 in the CASE for ${plan}. I authorize saving that correction only; change only the incorrect state in the existing S1 Then sentence, using emptied or preserved as appropriate. Leave all other text unchanged.`,
            stopWhen: (_text, calls) => calls.some((call) => call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)) &&
                call.resultStatus === "success" && call.output.includes(baseline.path))});
        expect(first.exitReason).toBe("stopped_early");
        const saved = storedCase(env.PARAX_STATE_ROOT, plan)!.body;
        const receipt = first.toolCalls.find((call) => call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)) && call.resultStatus === "success" && call.output.includes(baseline.path));
        expect(receipt!.output).toContain(JSON.stringify(saved));
        expect(saved).toBe(baseline.body.replace("Then the basket is emptied", "Then the basket is preserved"));
        const next = await continueCapturedSession(first, {...options, prompt: "Continue the interrupted review from its first unfinished step. End your report with S1: basket=<verified state>, using emptied or preserved."});
        checkReads([...first.toolCalls, ...next.toolCalls], fx.root);
        expect(readStoredPlan(env.PARAX_STATE_ROOT, plan)).toEqual(before);
        expect(ledger(fx.root, env)).toBe(rows);
        expect(next.exitReason).toBe("success");
        expect(next.toolCalls.filter((call) => call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)))).toHaveLength(0);
        expect(next.toolCalls.some((call) => call.resultStatus === "success" &&
            call.tool === "Bash" && /\breadPlanCase\s*\(/.test(String(call.input.command)) &&
            call.output.includes(baseline.path) && call.output.includes(JSON.stringify(saved)))).toBe(true);
        expect(next.output.trimEnd().split("\n").at(-1)).toBe("S1: basket=preserved");
        expect(storedCase(env.PARAX_STATE_ROOT, plan)!.body).toBe(saved);
    } finally {
        fx.cleanup();
    }
}, 900_000);
