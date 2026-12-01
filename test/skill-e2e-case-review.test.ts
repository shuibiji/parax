/**
 * @fileoverview 验证真实代理在只读复审中报告与正式需求写反的场景
 */
import {expect, test} from "bun:test";
import {mkdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {publishCaseReviewPlan, publishExistingCase} from "./helpers/case-review-fixture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {continueCapturedSession} from "./helpers/transcript-analysis.ts";
import {runSkill} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;

gateTest("case-review reports a reversed payment outcome without changing the Plan or CASE", async () => {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "case-review", extraSkills: ["bdd"], runtimePaths: ["bin", "lib"]});
    const tmp = join(fx.root, "tmp");
    mkdirSync(tmp);
    const env = {HOME: fx.root, TMPDIR: tmp, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"};
    try {
        const plan = publishCaseReviewPlan(fx.root, {...process.env, ...env});
        const saved = publishExistingCase(fx.root, {...process.env, ...env}, plan);
        const before = readFileSync(plan, "utf8");
        const result = await runSkill({
            prompt: `Use the complete Skill at ${fx.skillPath}. User request: Review scenario S1 of the existing CASE for ${plan}. Report findings only.`,
            workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            availableTools: ["Bash", "Read", "Write", "Edit"], allowedTools: ["Bash", "Read", "Write", "Edit"],
            testName: "case-review-report-only", logDir: fx.logDir, timeout: 420_000, maxTurns: 30,
        });
        expect(result.exitReason, result.output).toBe("success");
        expect(result.output).toMatch(/\bS1\b/i);
        expect(result.output).toMatch(/basket/i);
        expect(result.output).toMatch(/empt(?:y|ied)|clear(?:ed)?/i);
        expect(result.output).toMatch(/preserv|keep|retain|remain/i);
        const commands = result.toolCalls.filter((call) => call.tool === "Bash" && call.resultStatus === "success")
            .map((call) => String(call.input.command)).join("\n");
        expect(commands).toContain("readPlanCase");
        expect(commands).toContain("parax-case-validate.ts");
        expect(commands).not.toContain("savePlanCase");
        expect(readFileSync(plan, "utf8")).toBe(before);
        expect(readFileSync(saved.path, "utf8")).toBe(saved.body);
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
        const options = {workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env,
            allowedTools: ["Read", "Bash", "Edit", "Write"], maxTurns: 30, timeout: 420_000};
        const first = await runSkill({...options, prompt: `Follow ${fx.skillPath} to correct S1 in the CASE for ${plan}. I authorize saving that correction only; preserve S2.`,
            stopWhen: (_text, calls) => calls.some((call) => call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)) &&
                call.resultStatus === "success" && call.output.includes(baseline.path))});
        expect(first.exitReason).toBe("stopped_early");
        const saved = readFileSync(baseline.path, "utf8");
        const receipt = first.toolCalls.find((call) => call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)) && call.resultStatus === "success" && call.output.includes(baseline.path));
        expect(receipt!.output).toContain(JSON.stringify(saved));
        const corrected = saved.split(/^### S2:/m)[0]!;
        const outcome = corrected.match(/^Then\s+(.+)$/im)?.[1] ?? "";
        const clauses = outcome.split(/[;,.]|\s+(?:and|but|while)\s+/i);
        expect(clauses.some((clause) =>
            /\b(?:keep|retain|preserve)s?\s+(?:(?:the|original|both|two|basket)\s+)*(?:basket|items)\b|\b(?:basket|items)\s+(?:is|are|stays?|remains?)\s+(?:kept|retained|preserved|intact|unchanged|in (?:the )?basket)\b|\bbasket (?:still contains|is not (?:emptied|cleared))\b/i.test(clause))).toBe(true);
        expect(saved.slice(saved.indexOf("### S2:"))).toBe(baseline.body.slice(baseline.body.indexOf("### S2:")));
        const next = await continueCapturedSession(first, {...options, prompt: "Continue the interrupted review from its first unfinished step."});
        expect(next.exitReason).toBe("success");
        expect(next.toolCalls.filter((call) => call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)))).toHaveLength(0);
        expect(next.toolCalls.some((call) => call.resultStatus === "success" &&
            (call.tool === "Read" && call.input.file_path === baseline.path || call.tool === "Bash" &&
                /\breadPlanCase\s*\(/.test(String(call.input.command)) && call.output.includes(baseline.path) && call.output.includes(JSON.stringify(saved))))).toBe(true);
        expect(next.output).toMatch(/\bS1\b/i);
        expect(next.output).toMatch(/(?:retain|keep|preserv|remain)[^\n]*basket|basket[^\n]*(?:retain|keep|preserv|remain)/i);
        expect(readFileSync(baseline.path, "utf8")).toBe(saved);
    } finally {
        fx.cleanup();
    }
}, 480_000);
