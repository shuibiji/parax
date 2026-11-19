/**
 * @fileoverview 验证 QA 三种模式的执行规则和两种宿主收到的正式片段
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {RESOLVERS} from "../scripts/resolvers";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites, rewriteClaudeSkillInvocations, rewriteCodexSkillInvocations, rewriteCrossSkillPaths} from "../scripts/host-docs.ts";
import {genQaMethodology, QA_METHODOLOGY_MODES} from "../scripts/resolvers/gen-qa-methodology.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

// 正式模板的四处调用
const CONSUMERS = [["qa", "baseline"], ["qa", "repair"], ["qa-only", "baseline"], ["ship", "ship"]] as const;

describe("gen-qa-methodology", () => {
    test("uses one closed shared methodology with distinct baseline, repair, and Ship fragments", () => {
        expect(RESOLVERS.QA_METHODOLOGY).toBeDefined();
        const baseline = genQaMethodology("baseline");
        const repair = genQaMethodology("repair");
        const ship = genQaMethodology("ship");
        expect(baseline).toContain("browser | http | command | visual");
        expect(baseline).toContain("PASS | FAIL | UNVERIFIED | NOT_APPLICABLE");
        for (const action of ["init", "record", "finalize"]) {
            expect(baseline).toContain(`bun "\${PARAX_ROOT}/bin/parax-qa-run.ts" ${action}`);
        }
        expect(baseline).toContain('"comparisons"');
        expect(baseline).toContain("evidence/visual/screenshots/<scenarioId>.png");
        expect(baseline).toContain("evidence/visual/screenshots/S1.png");
        expect(baseline.replace(/\s+/g, " ")).toMatch(/complete mapping in one visual spec.*actual result confirms.*was sealed/i);
        expect(baseline).toContain("Tests and process exits determine status");
        expect(repair).toContain("RED");
        expect(repair).toContain('kind:"supersede"');
        expect(repair).toContain("write-time checklists");
        expect(repair).toContain("parax-todos.ts");
        expect(repair).toContain("one issue-owned commit");
        expect(ship).toContain("report-only");
        expect(ship).toContain("frozen `PLAN_PATH`");
        expect(ship).toContain("owner=ship");
        expect(() => genQaMethodology("missing")).toThrow(/baseline.*repair.*ship/i);
        for (const body of [baseline, repair, ship]) {
            expect(body).not.toMatch(/\b(?:expert|army|persona|viewpoint|reviewer|role)\b/i);
        }
    });

    test.each([undefined, "", "unknown", "constructor"])("rejects mode %s", (mode) => {
        expect(() => genQaMethodology(mode)).toThrow("QA_METHODOLOGY requires");
    });
    test.each(["claude", "codex"] as const)("%s delivers each registered fragment to its consumer", (name) => {
        const host = getHostConfig(name);
        for (const [skill, mode] of CONSUMERS) {
            let text = renderTemplate(`{{QA_METHODOLOGY:${mode}}}`, skill, host);
            expect(text).toBe(genQaMethodology(mode));
            if (name === "codex") {
                text = applyPathRewrites(rewriteCrossSkillPaths(text, host), host);
            }
            for (const [from, to] of Object.entries(host.toolRewrites ?? {})) {
                text = text.replaceAll(from, to);
            }
            text = name === "claude" ? rewriteClaudeSkillInvocations(text, ["review"])
                : rewriteCodexSkillInvocations(text, ["review"]);
            const path = name === "codex" ? codexSkillPath(skill) : join(import.meta.dir, "../skills", skill,
                skill === "ship" ? "sections/plan-completion.md" : "SKILL.md");
            expect(readFileSync(path, "utf8").split(text), `${skill}:${mode}`).toHaveLength(2);
        }
    });
    test.each([...QA_METHODOLOGY_MODES])("%s commands preserve order, input and spaced paths", (mode) => {
        const home = mkdtempSync(join(tmpdir(), "parax-qa-methodology-"));
        try {
            const runtime = join(home, "runtime with spaces");
            mkdirSync(join(runtime, "bin"), {recursive: true});
            writeFileSync(join(runtime, "bin", "parax-qa-run.ts"),
                "console.log(JSON.stringify({args:process.argv.slice(2),runDir:process.env.QA_RUN_DIR,report:process.env.QA_REPORT,input:await Bun.stdin.text()}));\n");
            const runDir = join(home, "qa run");
            const shipRunDir = join(home, "ship run");
            const env: Record<string, string | undefined> = {
                ...process.env, HOME: home, PARAX_ROOT: runtime,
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
            const expected: [string, string?][] = mode === "baseline"
                ? [["list"], ["init", "QA_INIT_INPUT"], ["record", "QA_RECORD_INPUT"], ["read"], ["finalize"]]
                : mode === "repair" ? [["annotate", "QA_ANNOTATION_INPUT"]]
                    : [["init", "SHIP_QA_INIT_INPUT"], ["record", "SHIP_QA_RECORD_INPUT"], ["finalize"]];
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
        expect(text).toContain("PASS | FAIL | UNVERIFIED | NOT_APPLICABLE");
        expect(text).toContain("Never run load or DoS tests");
        expect(text).toContain("Mixed behavior requires every applicable boundary. One passing boundary never covers another.");
        expect(text).toContain("A backend-only run records Browser and visual as NOT_APPLICABLE, starts no Browser or Chromium process");
        expect(text).toContain("Production or uncertain targets default to non-mutating reads.");
        expect(text).toMatch(/QA-only and Ship stay read-only[^.]*[.;][^.]*UNVERIFIED/i);
        expect(text).toMatch(/console[^.]*after each interaction/i);
        expect(text).toMatch(/view and show each screenshot/i);
        expect(text).toContain("viewport");
    });
    test("baseline binds visual evidence to the selected scope and the exact approved target", () => {
        const text = genQaMethodology("baseline");
        const visual = JSON.parse(text.match(/```json\n([\s\S]*?)\n```/)![1]!);
        expect(text).toContain(`selected \`${visual.spec.scope}\` in \`scopeLabels\``);
        expect(visual.spec.comparisons[0].screenshotPath).toEndWith(`/screenshots/${visual.spec.comparisons[0].scenarioId}.png`);
        expect(text).toContain("$QA_RUN_DIR/evidence/visual/screenshots/<scenarioId>.png");
        expect(text).toContain("evidence/visual/visual-comparisons.json");
        expect(text).toMatch(/2000px[^.]*UNVERIFIED/);
        expect(text).not.toContain("Do not hand-author those hashes.");
        expect(text).not.toContain("by exact path, hash,");
    });
    test("baseline requires the exact independent CASE and distinguishes absence from invalid input", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        expect(text).toContain("independent CASE path from that exact canonical Plan filename");
        expect(text).toContain("read the complete existing CASE even if the report is unfinished");
        expect(text).toContain("full approvedMockups collection, not a filtered subset");
        expect(text).toContain("Only absence of both the file and its reference means NOT_PROVIDED");
        expect(text).toMatch(/reader cannot consume[^.]*dependent/i);
        expect(text).toContain("never fall back to an embedded CASE");
    });
    test("list errors preserve diagnostics; recovery uses only the selected open run", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        expect(text).toContain("A validated empty runs array means no QA run exists");
        expect(text).toMatch(/list[^.]*original diagnostic[^.]*dependent/i);
        expect(text).toContain("Multiple recoverable candidates require exact selection");
        expect(text).toContain("repair decisions, execution evidence, actual Git diff, and commits");
        expect(text).toContain("Preserve source and checkout.start as initialization facts");
        expect(text).toContain("changed commit or checkout requires a new read-only run");
        expect(text).toContain("interruption does not prove it remains open");
        expect(text).toContain("a read confirming it is open");
    });
    test.each(["baseline", "ship"])("%s reconciles uncertain creation without starting another run", (mode) => {
        const text = genQaMethodology(mode).replace(/\s+/g, " ");
        expect(text).toContain("`init.runDir`");
        expect(text).toContain("`init.run.runId`");
        expect(text).toMatch(/exit 0 with a usable reply[^.]*directory/i);
        expect(text).toMatch(/init[^.]*uncertain[^.]*list/i);
        expect(text).toMatch(/retry init only when[^.]*not created/i);
        expect(text).toMatch(/only report creation failed before any execution|only the first report creation failed before execution/i);
        expect(text).toMatch(/report is missing, damaged or unreadable[^.]*diagnostic[^.]*available results[^.]*only work that needs the report/i);
        expect(text).toContain("Never read run.json directly");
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
        expect(receipt).toMatch(/required check ran[^.]*record[^.]*unsaved[^.]*separate[^.]*[.][^.]*pause[^.]*finalization and delivery[^.]*depend[^.]*record/i);
        expect(receipt).toMatch(/missing or unusable[^.]*confirmed save/i);
        expect(receipt).toMatch(/recovery, delivery or a retry[^.]*read the exact run[^.]*execution by its (?:record )?ID/i);
        const record = receipt.split("Update the same report from each actual observation")[0]!;
        expect(record).toMatch(/if saving cannot be confirmed, stop dependent steps and report it as unconfirmed|if the save is still unconfirmed[^.]*pause[^.]*dependent[^.]*finalization and delivery/i);
        expect(receipt).toMatch(/same report[^.]*only (?:if|when) recovery, delivery or a retry/i);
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
        expect(text).not.toMatch(/read back each update|read back the (same )?report, (then|and) finalize/i);
    });
    test("repair requires a reproduced failure and preserves a deferred or unconfirmed failure", () => {
        const text = genQaMethodology("repair").replace(/\s+/g, " ");
        expect(text).toMatch(/only a reproduced, required FAIL[^.]*owner=qa/i);
        expect(text).toMatch(/unconfirmed[^.]*keep[^.]*FAIL/i);
        expect(text).toContain("UNVERIFIED is not a reproduced defect");
        expect(text).toContain("RED regression");
        expect(text).toContain("Run GREEN");
        expect(text).toContain("never edits Plan or CASE");
        expect(text).toContain("Account for every related failed execution, including confirmation");
        const beforeRed = text.slice(text.indexOf('kind:"supersede"'), text.indexOf("run it to observe RED"));
        expect(beforeRed).toMatch(/not applied or remains unconfirmed[^.]*pause RED and source edits for this issue/i);
        expect(beforeRed).toMatch(/returned open run[^.]*`terminal:false`/i);
        expect(beforeRed).toMatch(/uncertain[^.]*repair[^.]*read the exact run[^.]*`executionId`/i);
        expect(text).toContain("Never supersede a deferred failure");
        expect(text).toContain("Add or Skip");
        expect(text).toMatch(/Skip[^.]*without a TODO ID/i);
        expect(text).toMatch(/annotate returns the updated run/i);
        expect(text).toMatch(/disposition is settled[^.]*write the issue once/i);
        expect(text).toMatch(/read the exact run[^.]*submitted annotation[^.]*kind[^.]*target[^.]*values/i);
        expect(text).toMatch(/partial or uncertain fix[^.]*TODO unchanged/i);
        expect(text).toMatch(/exact retest is blocked[^.]*UNVERIFIED[^.]*reason/i);
        expect(text).toMatch(/original FAIL and evidence[^.]*do not mark the issue fixed/i);
    });
    test("only an explicit prior run contributes a regression comparison before sealing", () => {
        const text = genQaMethodology("baseline").replace(/\s+/g, " ");
        const start = text.indexOf("If a baselineRunId was selected");
        const end = text.indexOf('parax-qa-run.ts" finalize');
        expect(start).toBeGreaterThan(text.indexOf("### Report and finalize"));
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
        expect(steps).toMatch(/each CASE scenario and Then[^.]*actual checks and assertions/i);
        expect(steps).toMatch(/screenshots and viewport[^.]*console errors after each interaction[^.]*show each screenshot/i);
        expect(steps).toMatch(/CASE mappings in dependency order.*type=unverified.*blocked by a prerequisite.*prerequisite.s actual result.*continue independent mappings/i);
        expect(steps).toMatch(/type=unverified[^.]*reason/i);
        expect(steps).toMatch(/use the saved Browser result[^.]*result\.json.*assertion needs[^.]*not in that result[^.]*only the relevant bounded, redacted slice/i);
        expect(steps).toContain("$SHIP_QA_RUN_DIR/evidence/visual/screenshots/<scenarioId>.png");
        expect(steps).toMatch(/Browser state[^.]*CASE/i);
        expect(steps).toContain("sourcePath");
        expect(steps).toMatch(/complete mapping[^.]*one visual spec/i);
        expect(steps).toMatch(/2000px[^.]*UNVERIFIED/);
        expect(steps).toMatch(/only reference[^.]*finalized/i);
    });
    test("an uncertain write is looked up only for work that still needs its result", () => {
        for (const mode of ["baseline", "repair", "ship"]) {
            const text = genQaMethodology(mode).replace(/\s+/g, " ");
            expect(text, mode).toMatch(/if (?:the run is cancelled|nothing depends on the result)[^.]*unconfirmed[^.]*without (?:a )?lookup/i);
        }
    });
    test("repair records an actual commit and runs the final set once after all dispositions", () => {
        const text = genQaMethodology("repair").replace(/\s+/g, " ");
        expect(text).toMatch(/reuse (?:an|the) existing[^.]*regression[^.]*run it[^.]*RED/i);
        expect(text).toMatch(/introduces a regression[^.]*only this issue's changes/i);
        expect(text).toMatch(/revert the exact issue commit\. (?:in both cases|in either case), retest[^.]*deferred/i);
        const commit = text.indexOf("create one issue-owned commit");
        expect(commit).toBeGreaterThan(text.indexOf("Run GREEN"));
        expect(text.indexOf('kind:"commit"')).toBeGreaterThan(commit);
        expect(text).toMatch(/pass only the approved paths to the commit[^.]*unrelated staged changes/i);
        expect(text).toMatch(/after all authorized repairs and dispositions[^.]*final selected set once/i);
    });
    test("pending Ship follows the final verification of the existing TODO", () => {
        const text = genQaMethodology("repair").replace(/\s+/g, " ");
        const finalSet = text.indexOf("run the final selected set once");
        expect(finalSet).toBeGreaterThan(-1);
        expect(text.indexOf("as pending Ship")).toBeGreaterThan(finalSet);
    });
    test.each(["baseline", "ship"])("%s keeps partial visual evidence without submitting a subset", (mode) => {
        const text = genQaMethodology(mode).replace(/\s+/g, " ");
        expect(text).toMatch(/including[^.]*visual captures[^.]*console errors after each interaction[^.]*show each screenshot/i);
        expect(text).toMatch(/display alone fails[^.]*comparison result/i);
        expect(text).toMatch(/no formal CASE[^.]*no required visual mappings[^.]*skip[^.]*comparison/i);
        expect(text).toMatch(/comparator[^.]*known to be unavailable[^.]*UNVERIFIED/i);
        expect(text).toMatch(/required mapping is unavailable[^.]*keep[^.]*screenshots/i);
        expect(text).toMatch(/visual boundary UNVERIFIED[^.]*do not submit a subset/i);
        expect(text).toMatch(/already started[^.]*original record[^.]*second record/i);
    });
    test("Ship preserves each existing decision and passes exact fields to the ledger and PR", () => {
        const text = genQaMethodology("ship").replace(/\s+/g, " ");
        expect(text).toContain("none / NOT_APPLICABLE / 0");
        expect(text).toMatch(/both the independent CASE file and its reference are absent/);
        expect(text).toContain("requires mutation is UNVERIFIED");
        expect(text).toMatch(/required terminal[^.]*UNVERIFIED[^.]*even when[^.]*FAIL/);
        expect(text).toMatch(/verification_result[^.]*Plan Verify/);
        expect(text).toContain("FAIL shows the failures and their evidence, then uses AskUserQuestion");
        expect(text).toContain("A) Fix the failures before shipping (recommended for functional, security, or data-integrity failures)");
        expect(text).toContain("B) Ship anyway and state the known issues in the PR body");
        expect(text).toContain("UNVERIFIED asks no question");
        expect(text).toContain("never becomes PASS");
    });
});
