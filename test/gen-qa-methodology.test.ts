/**
 * @fileoverview 验证 QA 三种模式的执行规则和三种宿主收到的正式片段
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites, rewriteClaudeSkillInvocations, rewriteCodexSkillInvocations, rewriteCrossSkillPaths} from "../scripts/host-docs.ts";
import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

// 正式模板的四处调用
const CONSUMERS = [
    ["qa", "baseline", "execute-and-evidence"],
    ["qa", "repair", "repair-and-regression"],
    ["qa-only", "baseline", "execute-and-report"],
    ["ship", "ship", "plan-completion"],
] as const;

describe("gen-qa-methodology", () => {
    test("uses one closed shared methodology with distinct baseline, repair, and Ship fragments", () => {
        const baseline = genQaMethodology("baseline");
        const repair = genQaMethodology("repair");
        const ship = genQaMethodology("ship");
        expect(baseline.replace(/\s+/g, " ")).toMatch(/complete mapping in one visual spec.*actual result confirms.*was sealed/i);
        expect(baseline).toContain("Tests and process exits determine status");
        expect(repair).toContain('kind:"supersede"');
        expect(repair).toContain("`${PARAX_ROOT}/skills/checklists/SKILL.md`");
        expect(repair).toContain("`${PARAX_ROOT}/skills/checklists/references/<name>.md`");
        expect(repair).toContain("parax-todos.ts");
        expect(repair).toContain("one issue-owned commit");
        expect(ship).toContain("report-only");
        expect(ship).toContain("frozen `PLAN_PATH`");
        expect(ship).toContain("owner=ship");
    });

    test.each([undefined, "", "unknown", "constructor"])("rejects mode %s", (mode) => {
        expect(() => genQaMethodology(mode)).toThrow("QA_METHODOLOGY requires baseline | repair | ship");
    });
    test.each(["claude", "codex", "agy"] as const)("%s delivers each registered fragment to its consumer", (name) => {
        const host = getHostConfig(name);
        for (const [skill, mode, section] of CONSUMERS) {
            let text = renderTemplate(`{{QA_METHODOLOGY:${mode}}}`, skill, host);
            expect(text).toBe(genQaMethodology(mode, name));
            if (name !== "claude") {
                text = applyPathRewrites(rewriteCrossSkillPaths(text, host), host);
            }
            if (name === "claude") {
                text = rewriteClaudeSkillInvocations(text, ["review"]);
            } else if (name === "codex") {
                text = rewriteCodexSkillInvocations(text, ["review"]);
            }
            const body = name === "agy" ? agySkillText(skill) : readFileSync(name === "codex"
                ? codexSkillPath(skill) : join(import.meta.dir, "../skills", skill, "sections", `${section}.md`), "utf8");
            expect(body.split(text), `${skill}:${mode}`).toHaveLength(2);
        }
    });
    test.each(["baseline", "repair", "ship"] as const)("%s commands preserve order, input and spaced paths", (mode) => {
        const home = mkdtempSync(join(tmpdir(), "parax-qa-methodology-"));
        try {
            const runtime = join(home, "runtime with spaces");
            mkdirSync(join(runtime, "bin"), {recursive: true});
            writeFileSync(join(runtime, "bin", "parax-qa-run.ts"),
                "console.log(JSON.stringify({args:process.argv.slice(2),runDir:process.env.QA_RUN_DIR,report:process.env.QA_REPORT,input:await Bun.stdin.text()}));\n");
            const runDir = join(home, "qa run");
            const shipRunDir = join(home, "ship run");
            const env: Record<string, string | undefined> = {
                ...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime,
            };
            delete env.PARAX_STATE_ROOT;
            delete env.QA_RUN_DIR;
            delete env.SHIP_QA_RUN_DIR;
            delete env.QA_REPORT;
            for (const input of ["QA_INIT_INPUT", "QA_RECORD_INPUT", "QA_ANNOTATION_INPUT", "SHIP_QA_INIT_INPUT", "SHIP_QA_RECORD_INPUT"]) {
                const path = join(home, `${input} payload.json`);
                writeFileSync(path, JSON.stringify({input}));
                env[input] = path;
            }
            const commands = [...genQaMethodology(mode).matchAll(/```bash\n([\s\S]*?)```|`([^`\n]*parax-qa-run\.ts[^`\n]* read)`/g)]
                .map((match) => match[1] ?? match[2]!);
            let expected: [string, string?][];
            if (mode === "baseline") {
                expected = [["list"], ["init", "QA_INIT_INPUT"], ["record", "QA_RECORD_INPUT"], ["read"], ["finalize"]];
            } else if (mode === "repair") {
                expected = [["annotate", "QA_ANNOTATION_INPUT"], ["read"]];
            } else {
                expected = [["init", "SHIP_QA_INIT_INPUT"], ["record", "SHIP_QA_RECORD_INPUT"], ["read"], ["finalize"]];
            }
            expect(commands).toHaveLength(expected.length);
            for (const [index, [action, input]] of expected.entries()) {
                const shell = `QA_RUN_DIR="$1"\nSHIP_QA_RUN_DIR="$2"\n${commands[index]}`;
                const result = Bun.spawnSync(["bash", "-c", shell, "qa", runDir, shipRunDir], {
                    cwd: home, env, stdin: new Uint8Array(), stdout: "pipe", stderr: "pipe",
                });
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                const observed = JSON.parse(result.stdout.toString());
                expect(observed.args).toEqual([action]);
                expect(observed.input).toBe(input ? JSON.stringify({input}) : "");
                const selectedRun = mode === "ship" ? shipRunDir : runDir;
                if (["record", "read", "annotate", "finalize"].includes(action)) {
                    expect(observed.runDir).toBe(selectedRun);
                }
                if (action === "finalize") {
                    expect(observed.report).toBe(join(selectedRun, "report.md"));
                }
            }
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
    test("baseline separates execution boundaries and read-only owners", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        expect(text).toContain("browser | http | command | visual");
        expect(text).toMatch(/HTTP\/RPC[^.;]*bounded real request/i);
        expect(text).toMatch(/\bmodule\b[^.;]*\bCLI\b[^.;]*\bbuild\b[^.;]*argv-based project command or test/i);
        expect(text).toContain("PASS | FAIL | UNVERIFIED | NOT_APPLICABLE");
        expect(text).toContain("Never run load or DoS tests");
        expect(text).toContain("Mixed behavior requires every applicable boundary. One passing boundary never covers another.");
        expect(text).toContain("A backend-only run records Browser and visual as NOT_APPLICABLE, starts no Browser or Chromium process");
        expect(text).toContain("Production or uncertain targets default to non-mutating reads.");
        expect(text).toMatch(/QA-only and Ship stay read-only[^.]*[.;][^.]*UNVERIFIED/i);
        expect(text).toContain("viewport");
        const handoff = genQaMethodology("baseline").split(/\n\s*\n/).find((part) => part.includes("handoff/state/resume"));
        expect(handoff).toMatch(/independent checks/i);
        expect(text).toMatch(/interaction problem[^.]*before and after[^.]*(?:state|changed)/i);
        expect(text).toMatch(/static problem[^.]*one screenshot/i);
    });
    test("baseline binds visual evidence to the selected scope and the exact approved target", () => {
        const text = genQaMethodology("baseline");
        const visual = JSON.parse(text.match(/```json\n([\s\S]*?)\n```/)![1]!);
        expect(text).toContain(`selected \`${visual.spec.scope}\` in \`scopeLabels\``);
        expect(visual.spec.comparisons).toEqual([{
            scenarioId: "S1",
            sourcePath: "/exact/designs/dashboard-20260908/variant-A.png",
            screenshotPath: "/exact/qa-run/evidence/visual/screenshots/S1.png",
        }]);
        expect(text).toContain("$QA_RUN_DIR/evidence/visual/screenshots/<scenarioId>.png");
        expect(text).toContain("parax_qa_runs.visual_comparison_json");
        expect(text).toMatch(/2000px[^.]*UNVERIFIED/);
    });
    test("baseline requires the exact independent CASE and distinguishes absence from invalid input", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        expect(text).toContain("reuse the complete `PLAN_SNAPSHOT` for its exact `PLAN_FILE`.");
        expect(text).toContain("Reuse the `readPlanCase` receipt for that snapshot and any applicable validation result.");
        expect(text).toContain("If the receipt is missing, call the intake reader for this same Plan, even if the report is unfinished.");
        expect(text).toContain("For a hit, use its exact `path` and full `body`. Only `null` means both the CASE record and the report link are absent.");
        expect(text).toContain("`parax-case-validate.ts` on the selected Plan or the validation in `parax-qa-run.ts init`; keep the original diagnostic");
        expect(text).toContain("For `null`, record NOT_PROVIDED.");
        expect(text).toContain("A bad link, missing linked record, read error or invalid CASE stops init before it creates a run directory");
        expect(text).toContain("results of independent checks that need no formal run");
        expect(text).toContain("never fall back to an embedded CASE, another Plan or standalone QA");
    });
    test("list errors preserve diagnostics; recovery uses only the selected open run", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        expect(text).toContain("A validated empty runs array means no QA run exists");
        expect(text).toMatch(/list[^.]*original diagnostic[^.]*dependent/i);
        const beforeList = text.split('parax-qa-run.ts" list')[0]!;
        expect(beforeList).toMatch(/already selected[^.]*open run|open run[^.]*already selected/i);
        expect(beforeList).toMatch(/(?:use|reuse)[^.]*list result/i);
        const recovery = text.slice(beforeList.length, text.indexOf('parax-qa-run.ts" init'));
        expect(recovery).toMatch(/`runDir`[^.]*`QA_RUN_DIR`|`QA_RUN_DIR`[^.]*`runDir`/);
        expect(recovery).toMatch(/`run\.runId`[^.]*`QA_RUN_ID`|`QA_RUN_ID`[^.]*`run\.runId`/);
        expect(text).toMatch(/multiple recoverable candidates[^.]*exact selection/i);
        expect(text).toContain("repair decisions, execution evidence, actual Git diff, and commits");
        expect(text).toContain("Keep the recorded source commit while the run is open. Finalize records the ending commit.");
        expect(text).toContain("changed commit or checkout requires a new read-only run");
        expect(text).toContain("interruption does not prove it remains open");
        expect(text).toContain("a read confirming it is open");
    });
    test.each(["baseline", "ship"])("%s reconciles uncertain creation without starting another run", (mode) => {
        const fragment = genQaMethodology(mode);
        const text = fragment.replace(/\s+/g, " ");
        expect(text).toContain("`init.runDir`");
        expect(text).toContain("`init.run.runId`");
        expect(text).toMatch(/exit 0 with a usable reply[^.]*directory/i);
        expect(text).toMatch(/init[^.]*uncertain[^.]*list/i);
        expect(text).toMatch(/retry init only when[^.]*not created/i);
        const selected = mode === "ship" ? "`SHIP_QA_RUN_DIR`" : "`QA_RUN_ID`";
        const recovery = text.slice(text.indexOf(selected), text.indexOf('parax-qa-run.ts" init'));
        const firstReport = fragment.split(/\n\s*\n/).find((part) => part.includes("qa-report-template.md"));
        expect(firstReport).toMatch(/\brequirements?\b|requested behavior/i);
        expect(recovery).toMatch(/initializ(?:ation|ed)[^.]*confirmed|confirmed[^.]*initializ/i);
        expect(recovery).toMatch(/no checks have run|before (?:any )?execution/i);
        expect(recovery).toMatch(/(?:first|initial)[^.]*\bwrite\b/i);
        expect(recovery).toMatch(/never started|not (?:yet )?(?:started|attempted)/i);
        expect(recovery).toMatch(/\bwrite\b[^.]*\b(?:unsaved|not saved|without saving)\b/i);
        expect(recovery).toMatch(/same (?:run )?directory/i);
        const reportRead = recovery.match(/[^.]*\b(?:same|original) (?:path|report)\b[^.]*/i);
        expect(reportRead?.[0]).toMatch(/\bonly (?:if|when)\b[^,;.]*\b(?:needs|you (?:still )?need|is missing)\b/i);
        expect(recovery).toMatch(/report is missing, damaged or unreadable[^.]*diagnostic[^.]*available results[^.]*only work that needs the report/i);
        expect(text).toContain("Use the QA CLI to read the project database");
    });
    test("baseline keeps each observation and separates confirmation from retry", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        const first = text.slice(text.indexOf("Immediately save the first observation"), text.indexOf("repeat the failing behavior once"));
        expect(first).toMatch(/(?:unsaved|not saved)[^.]*unconfirmed[^.]*pause[^.]*confirmation[^.]*disposition/i);
        expect(text).toContain("repeat the failing behavior once under the same safe");
        expect(text).toContain("Do not replay successful prerequisite writes");
        expect(text).toContain("If it recurs, retain both results");
        expect(text).toContain("If it does not recur, retain both");
        expect(text).toContain("confirmation was not completed");
        expect(text).toContain("count the issue once");
        expect(text).toContain("a later PASS does not erase it");
        expect(text).toMatch(/new record ID for each actual execution/i);
        expect(text).toMatch(/one unchanged retry[^.]*not executed/i);
        expect(text).toMatch(/two tool failures[^.]*UNVERIFIED/i);
    });
    test.each(["baseline", "ship"])("%s consumes saved executions and the matching finalized run", (mode) => {
        const text = genQaMethodology(mode).replace(/\s+/g, " ");
        const runDir = mode === "ship" ? "$SHIP_QA_RUN_DIR" : "$QA_RUN_DIR";
        expect(text).toContain("${PARAX_ROOT}/skills/qa/templates/qa-report-template.md");
        expect(text).toContain(`QA_REPORT="${runDir}/report.md"`);
        expect(text).toMatch(/record exits? 0[^.]*saved/i);
        expect(text).toMatch(/`status`[^.]*`assertions`[^.]*`evidence`/);
        const receipt = text.slice(text.indexOf("When record exits 0"), text.indexOf("Use required terminal executions"));
        expect(receipt).toContain("Keep confirmed saves even without a usable reply");
        expect(receipt).toContain("Only look up missing details if recovery, delivery or a retry needs them:");
        expect(receipt).toContain(`- To verify an execution, run \`QA_RUN_DIR="${runDir}" bun "\${PARAX_ROOT}/bin/parax-qa-run.ts" read\` and match its ID. `
            + `- To check whether a report update was saved or recover missing report text, read \`${runDir}/report.md\` directly.`);
        expect(receipt).toContain("Complete only a save known to be missing and supported by the interface. Never replay an action to save its record");
        expect(receipt).toContain("If a required record is still uncertain, or is unsaved after execution with no separate save available, pause only steps that need it, including finalization and delivery. Continue independent checks");
        const beforeSeal = text.slice(text.indexOf("Use required terminal executions"), text.indexOf('parax-qa-run.ts" finalize'));
        expect(beforeSeal).toMatch(/required report update[^.]*unsaved or (?:still )?unconfirmed[^.]*pause finalization and dependent delivery/i);
        expect(beforeSeal).toMatch(/every selected scope needs a terminal record; the run as a whole needs at least one required terminal record/i);
        expect(text).toMatch(/required terminal executions[^.]*FAIL[^.]*UNVERIFIED[^.]*PASS/i);
        expect(text).toContain('`state:"finalized"`');
        expect(text).toMatch(/`overall`[^.]*0\/PASS[^.]*2\/FAIL[^.]*3\/UNVERIFIED/);
        expect(text).toMatch(/missing[^.]*mismatched reply/i);
        expect(text).toMatch(/rejected before (?:any )?sealing write[^.]*diagnostic/i);
        expect(text).toMatch(/read the exact run only (?:if|when)[^.]*uncertain[^.]*(?:delivery|handoff)[^.]*retry/i);
        const afterSeal = text.slice(text.indexOf('parax-qa-run.ts" finalize'));
        expect(afterSeal).toMatch(/retain[^.]*run directory[^.]*report path[^.]*diagnostic/i);
        expect(text).toContain("Confirmed open");
    });
    test("repair requires a reproduced failure and preserves a deferred or unconfirmed failure", () => {
        const text = genQaMethodology("repair").replace(/\s+/g, " ");
        expect(text).toMatch(/only a reproduced, required FAIL[^.]*owner=qa/i);
        expect(text).toMatch(/unconfirmed[^.]*keep[^.]*FAIL/i);
        expect(text).toContain("UNVERIFIED is not a reproduced defect");
        expect(text).toContain("RED regression");
        expect(text).toMatch(/separate required execution[^.]*expected RED[^.]*`supersede`[^.]*execution ID/i);
        expect(text).toMatch(/automated regression[^.]*new (?:test )?file/i);
        expect(text).toMatch(/existing tests and CI (?:configuration )?unchanged/i);
        expect(text).toContain("Run GREEN");
        expect(text).toContain("never edits Plan or CASE");
        expect(text).toContain("Account for every related failed execution, including confirmation");
        const start = text.indexOf('kind:"supersede"');
        const red = text.indexOf("run it to observe RED");
        expect(start).toBeGreaterThanOrEqual(0);
        expect(red).toBeGreaterThan(start);
        const beforeRed = text.slice(start, red);
        expect(text).toMatch(/target file[^.]*(?:outside|other|unrelated)[^.]*(?:decision|ask)/i);
        expect(beforeRed).toMatch(/not applied or remains unconfirmed[^.]*pause RED and source edits for this issue/i);
        expect(beforeRed).toMatch(/already[^.]*`terminal:false`[^.]*[,.;][^.]*do not (?:resubmit|submit[^.]*again)/i);
        expect(beforeRed).toMatch(/returned open run[^.]*`terminal:false`/i);
        expect(beforeRed).toMatch(/uncertain[^.]*repair[^.]*read the exact run[^.]*`executionId`/i);
        expect(text).toContain("Never supersede a deferred failure");
        expect(text).toContain("Add or Skip");
        expect(text).toMatch(/if neither has been chosen[^.]*TODO proposal flow/i);
        expect(text).toMatch(/Skip[^.]*without a TODO ID/i);
        expect(text).toMatch(/annotate returns the updated run/i);
        expect(text).toMatch(/disposition is settled[^.]*write the issue once/i);
        expect(text).toMatch(/partial or uncertain fix[^.]*TODO unchanged/i);
        expect(text).toMatch(/exact retest is blocked[^.]*UNVERIFIED[^.]*reason/i);
        expect(text).toMatch(/retest screenshot[^.]*this execution[^.]*without overwriting[^.]*sealed comparison/i);
        expect(text).toContain("If a required new formal comparison is blocked by the sealed comparison, record UNVERIFIED for that check; keep the earlier result");
        expect(text).toMatch(/original FAIL and evidence[^.]*do not mark the issue fixed/i);
    });
    test("only an explicit prior run contributes a regression comparison before sealing", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        const start = text.indexOf("If a baselineRunId was selected");
        const end = text.indexOf('parax-qa-run.ts" finalize');
        const report = text.indexOf("### Report and finalize");
        expect(report).toBeGreaterThanOrEqual(0);
        expect(start).toBeGreaterThan(report);
        expect(end).toBeGreaterThan(start);
        const comparison = text.slice(start, end);
        expect(comparison).toContain("selected finalized run");
        expect(comparison).toMatch(/fixed, new, persistent and unverified/i);
        expect(comparison).toContain("Fixes and Regression");
        expect(comparison).toMatch(/do not replay historical failures/i);
    });
    test("Ship captures only its mapped visual targets in this run", () => {
        const text = genQaMethodology("ship").replace(/\s+/g, " ");
        const steps = text.slice(text.indexOf("Execute only exact required CASE mappings"), text.indexOf('parax-qa-run.ts" record'));
        expect(steps).toMatch(/named external target[^.]*named scope/i);
        expect(steps).toContain("Never run load or DoS tests");
        expect(steps).toMatch(/commands use argv.*cwd stays inside the repository.*timeout and environment names are bounded/i);
        expect(steps).toMatch(/shared Browser Profile.*current-target Cookie import.*headed handoff/i);
        expect(steps).toMatch(/handoff\/state\/resume only when[^.]*blocks/i);
        expect(steps).toMatch(/one unchanged retry[^.]*not executed/i);
        expect(steps).toMatch(/two tool failures[^.]*UNVERIFIED/i);
        expect(steps).toMatch(/each CASE scenario and Then[^.]*actual checks and assertions/i);
        expect(steps).toMatch(/screenshots and viewport[^.]*console errors after each interaction[^.]*show each screenshot/i);
        expect(steps).toMatch(/CASE mappings in dependency order.*type=unverified.*blocked by a prerequisite.*prerequisite.s actual result.*continue independent mappings/i);
        expect(steps).toMatch(/type=unverified[^.]*reason/i);
        expect(text).toContain("Update the same report from each actual observation as soon as it is available, and include its evidence path.");
        expect(steps).toMatch(/use the saved Browser result[^.]*result\.json.*assertion needs[^.]*not in that result[^.]*only the relevant bounded, redacted slice/i);
        expect(steps).toContain("$SHIP_QA_RUN_DIR/evidence/visual/screenshots/<scenarioId>.png");
        expect(steps).toMatch(/Browser state[^.]*CASE/i);
        expect(steps).toContain("sourcePath");
        expect(steps).toMatch(/complete mapping[^.]*one visual spec/i);
        expect(steps).toMatch(/2000px[^.]*UNVERIFIED/);
        expect(steps).toMatch(/only reference[^.]*finalized/i);
    });
    test("an uncertain write is looked up only for work that still needs its result", () => {
        for (const mode of ["baseline", "ship"]) {
            expect(genQaMethodology(mode)).toContain("If nothing depends on the result, leave it unconfirmed without a lookup.");
        }
        const repair = genQaMethodology("repair").replace(/\s+/g, " ");
        expect(repair).toContain("If the run is cancelled, leave the outcome unconfirmed without a lookup.");
        expect(repair).toContain("Only look up an uncertain save if further work depends on it:");
        expect(repair).toContain('- To verify an annotation, run `QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" read` and match the submitted kind, target and values. '
            + '- To check whether a report update was saved or recover missing report text, read `$QA_RUN_DIR/report.md` directly.');
        expect(repair).toContain("Never replay a repair to save its annotation");
        expect(genQaMethodology("ship")).toContain("Check the affected consumer only if a retry needs its state; retry only a missing write, never QA or a completed action");
    });
    test("repair records an issue-owned commit with its message after verification", () => {
        const text = genQaMethodology("repair").replace(/\s+/g, " ");
        expect(text).toMatch(/reuse (?:an|the) existing[^.]*regression[^.]*run it[^.]*RED/i);
        expect(text).toMatch(/introduces a regression[^.]*only this issue's changes/i);
        const revert = text.search(/revert[^.]*exact issue commit/i);
        const rerun = text.search(/\brerun\b/i);
        const results = text.indexOf("both results");
        expect(revert).toBeGreaterThanOrEqual(0);
        expect(rerun).toBeGreaterThan(revert);
        expect(results).toBeGreaterThan(rerun);
        const blocked = text.indexOf("If the exact retest is blocked");
        expect(blocked).toBeGreaterThan(rerun);
        const retests = text.slice(revert, blocked);
        expect(retests).toContain("original failing check");
        expect(retests).toContain("exposed the regression");
        expect(retests).toMatch(/\brestor\w* (?:the )?code\b/i);
        expect(retests).not.toMatch(/\bbefore\b[^.]*restor/i);
        expect(text.slice(results)).toMatch(/both results[^.]*same run[^.]*deferred/i);
        const commit = text.match(/`(git commit [^`]+)`/);
        expect(commit?.index ?? -1).toBeGreaterThan(text.indexOf("Run GREEN"));
        expect(commit?.[1]).toContain("--only");
        expect(commit?.[1]).toMatch(/(?:-m|--message)[ =]["']fix\(qa\): [^"']+ — [^"']+["']/);
        expect(commit?.[1]).toMatch(/ -- .+/);
        expect(text.indexOf('kind:"commit"')).toBeGreaterThan(commit!.index!);
        expect(text.slice(0, commit!.index)).toMatch(/(?:every|all) changes?[^.]*\b(?:fix|issue)\b[^.]*approved/i);
        expect(text).toMatch(/(?:stay out|excluded)[^.]*(?:do not|never)[^.]*stage[^.]*commit[^.]*(?:whole|entire) file/i);
        expect(text).toMatch(/(?:keep|leave)[^.]*commit[^.]*annotation[^.]*pending/i);
        expect(text).toMatch(/pass only the approved paths to the commit[^.]*unrelated staged changes/i);
    });
    test("final verification runs once after dispositions and before marking the existing TODO", () => {
        const text = genQaMethodology("repair").replace(/\s+/g, " ");
        const dispositions = text.search(/\bdispositions?\b/i);
        const todo = text.indexOf("as pending Ship");
        expect(dispositions).toBeGreaterThanOrEqual(0);
        expect(todo).toBeGreaterThan(dispositions);
        expect(text).toMatch(/all issues were deferred[^.]*without rerunning/i);
        const finalStep = text.slice(dispositions, todo);
        expect(finalStep).toContain("dispositions are settled, run the final selected set once under the original permissions if this run has a fix to verify.");
        expect(finalStep).not.toMatch(/\bper fix\b/i);
        expect(finalStep).toMatch(/regression[^.]*withdraw[^.]*retest[^.]*defer/i);
    });
    test.each(["baseline", "ship"])("%s keeps partial visual evidence without submitting a subset", (mode) => {
        const text = genQaMethodology(mode).replace(/\s+/g, " ");
        expect(text).toMatch(/including[^.]*visual captures[^.]*console errors after each interaction[^.]*view and show each screenshot/i);
        expect(text).toMatch(/display alone fails[^.]*comparison result/i);
        expect(text).toMatch(/no formal CASE[^.]*no required visual mappings[^.]*skip[^.]*comparison/i);
        expect(text).toMatch(/comparator[^.]*known to be unavailable[^.]*UNVERIFIED/i);
        expect(text).toMatch(/required mapping is unavailable[^.]*keep[^.]*screenshots/i);
        expect(text).toMatch(/visual boundary UNVERIFIED[^.]*do not submit a subset/i);
        expect(text).toMatch(/already started[^.]*original record[^.]*second record/i);
    });
    test("Ship keeps the identified run when a recovery read fails", () => {
        const text = genQaMethodology("ship").replace(/\s+/g, " ");
        const beforeInit = text.split('parax-qa-run.ts" init')[0]!;
        const resume = beforeInit.match(/[^.]*`SHIP_QA_RUN_DIR`.*/)?.[0] ?? "";
        expect(resume).toMatch(/\b(?:keep|retain|reuse)\b[^.]*\b(?:run\s*)?ID\b/i);
        expect(resume).toMatch(/unknown[^.]*read/i);
        const handoff = /finalized[^.]*(?:handoff|hand off|ledger)/i;
        expect(resume).toMatch(handoff);
        expect(resume.indexOf("For a new check, or if CASE details are needed")).toBeGreaterThan(resume.search(handoff));
        expect(resume).toMatch(/checkout[^.]*changed[^.]*new read-only run/i);
        const read = resume.indexOf("read that run");
        const checkout = resume.indexOf("If the checkout");
        expect(read).toBeGreaterThanOrEqual(0);
        expect(checkout).toBeGreaterThan(read);
        const failedRead = resume.slice(read, checkout);
        expect(failedRead).toMatch(/read fails[^.]*diagnostic[^.]*results/i);
        expect(failedRead).toMatch(/pause only[^.]*depend[^.]*state[^.]*independent work/i);
    });
    test("Ship preserves each existing decision and passes exact fields to the ledger and PR", () => {
        const text = genQaMethodology("ship").replace(/\s+/g, " ");
        expect(text).toContain("none / NOT_APPLICABLE / 0");
        expect(text).toMatch(/known target revision as `targetRevision` or `null` if unknown/);
        expect(text).toContain("If that reference has not yet been read, get its snapshot once through the formal reader.");
        expect(text).toContain("Reuse the `readPlanCase` receipt for that snapshot and any applicable validation result.");
        expect(text).toContain("If the receipt is missing, call the intake reader for this same Plan, even if the report is unfinished.");
        expect(text).toContain("For a hit, use its exact `path` and full `body`. Only `null` means both the CASE record and the report link are absent.");
        expect(text).toContain("For `null`, the Plan-bound check is NOT_APPLICABLE. Use the no-run handoff in that case.");
        expect(text).toContain("On a bad link, missing linked record, read error or invalid CASE, keep the diagnostic and stop only dependent QA and delivery claims");
        expect(text).toContain("requires mutation is UNVERIFIED");
        expect(text).toMatch(/`qa_run_id`[^.`]*`runId`/);
        expect(text).toMatch(/`qa_result`[^.`]*`overall`/);
        expect(text).toMatch(/`qa_unverified`[^.]*required terminal[^.]*UNVERIFIED[^.]*even when[^.]*FAIL/);
        expect(text).toMatch(/verification_result[^.]*Plan Verify/);
        const fail = text.slice(text.indexOf("`verification_result`"), text.indexOf("A)"));
        expect(fail).toMatch(/(?:follow|reuse|honor|use)[^.]*\b(?:decision|choice)\b[^.]*\b(?:result|invocation)\b/i);
        for (const [hostName, tool] of [["claude", "AskUserQuestion"], ["codex", "request_user_input or the preamble fallback"], ["agy", "ask_question"]] as const) {
            const ship = genQaMethodology("ship", hostName).replace(/\s+/g, " ");
            expect(ship).toContain(`If there is no decision yet, show the failures and their evidence and use ${tool}: A)`);
            expect(ship.includes("AskUserQuestion")).toBe(hostName === "claude");
        }
        expect(text).toContain("A) Fix the failures before shipping (recommended for functional, security, or data-integrity failures)");
        expect(text).toMatch(/B\) Ship anyway[^.]*PR body[^.]*recommended if all failures are cosmetic/i);
        const handoff = text.match(/[^.]*\b(?:carry|pass|write)\b[^.]*three (?:QA )?fields[^.]*ledger[^.]*\bPR\b[^.]*/i);
        expect(handoff?.index ?? -1).toBeGreaterThan(text.indexOf("B)"));
        expect(text).toMatch(/\bA,\s*[^.]*\bpause\b[^.]*\bbefore\b[^.]*\bledger\b[^.]*\bPR\b/i);
        const releaseCondition = handoff?.[0].match(/\b(?:if|when)\s+([^,;.]+)/i)?.[1]?.trim();
        expect(releaseCondition).toMatch(/\b(?:continu\w*|proceed\w*|ahead)\b/i);
        expect(releaseCondition).not.toMatch(/\b(?:not|paus\w*|stop\w*)\b/i);
        expect(text).toContain("UNVERIFIED asks no question");
        expect(text).toContain("never becomes PASS");
    });
});
