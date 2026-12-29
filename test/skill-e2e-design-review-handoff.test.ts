/**
 * @fileoverview 验证评审报告收尾与既有 TODO 交接
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, mkdirSync} from "node:fs";
import {join} from "node:path";

import {withProjectRead} from "../lib/db";
import {
    createDesignReport, readDesignBaseline, readDesignReport, writeDesignBaseline, writeDesignReportFinding,
    writeDesignReportScores, writeDesignReportSection,
} from "../lib/design/design-audit.ts";
import {addTodo, initializeTodos, inspectTodos} from "../lib/services/todos.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture, server} from "./helpers/design-review-e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("standalone Design Review report-only handoff", () => {
    test("finalizes a deferred finding and updates only an existing root TODO file", async () => {
        const fx = fixture("report-only-handoff");
        const page = server();
        const url = `http://127.0.0.1:${page.port}/`;
        const todoPath = join(fx.root, "TODOS.md");
        const errors: unknown[] = [];
        try {
            initializeTodos(todoPath);
            addTodo(todoPath, {component: "Checkout", title: "Preserve basket count", what: "Restore the count after refresh",
                why: "Keep checkout state", context: "Basket page", effort: "S", priority: "P2", sourceKey: "checkout:basket-count"});
            const initialTodos = inspectTodos(todoPath);
            if (initialTodos.status !== "canonical") {
                throw new Error(initialTodos.errors.join("; "));
            }
            const [originalTodo] = initialTodos.snapshot.open;
            mkdirSync(join(fx.root, "docs"), {recursive: true});
            copyFileSync(join(import.meta.dir, "../docs/TODOS-format.md"), join(fx.root, "docs/TODOS-format.md"));
            const report = createDesignReport(join(fx.root, ".parax"), "fixture",
                {url, mode: "Quick", pages: [url], references: [], limitations: "Single-page report-only fixture; earlier phase text and grades are synthetic"});
            const screenshot = join(report.reportPath, "..", "screenshots", "checkout-small-target.png");
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                TMPDIR: fx.browserTmp, SLUG: "fixture"};
            let buttonHeight = 0;
            for (const args of [["status"], ["goto", url], ["viewport", "375", "900"],
                ["screenshot", screenshot], ["js", "document.querySelector('button').getBoundingClientRect().height"]]) {
                const child = Bun.spawn([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args],
                    {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
                const [stdout, stderr, exitCode] = await Promise.all([
                    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
                ]);
                expect(exitCode, stderr).toBe(0);
                if (args[0] === "js") {
                    buttonHeight = (JSON.parse(stdout) as {result: {value: number}}).result.value;
                }
            }
            expect(buttonHeight).toBeLessThan(44);
            expect(readImageMetadata(screenshot)).toMatchObject({mimeType: "image/png", width: 375});
            writeDesignReportFinding(report.reportPath, "FINDING-001", {
                title: "Checkout button has a small touch target", impact: "medium", category: "interaction",
                page: url, evidence: [screenshot], observation: "The rendered Pay now button is shorter than 44px.",
                recommendation: "Increase the touch target to at least 44px.",
            });
            for (const section of ["First Impression", "Inferred Design System", "Quick Wins"]) {
                writeDesignReportSection(report.reportPath, section, {
                    body: `Synthetic ${section} input for the isolated publication stage; not an earlier model audit`,
                });
            }
            writeDesignReportScores(report.reportPath, "baseline", {
                designScore: "B", aiSlopScore: "B", categoryGrades: {
                    hierarchy: "B", typography: "B", spacing: "B", color: "B", interaction: "B-",
                    responsive: "B", content: "B", aiSlop: "B", motion: "B", performance: "B",
                }, rationale: "Synthetic Phase 6 grades for publication testing, not a model assessment",
            });
            const baseline = writeDesignBaseline(report.reportPath);
            const initialBaseline = readDesignBaseline(baseline.path);
            const prepared = readDesignReport(report.reportPath);
            const projectDir = join(fx.root, ".parax", "projects", "fixture");
            /**
             * 读取当前项目的评审索引
             */
            const readIndexes = () => withProjectRead(env.PARAX_STATE_ROOT, env.SLUG, (db, project) =>
                db.query<{run_key: string; content: string}, [string]>(
                    "SELECT run_key, content FROM parax_designs WHERE project_id = ? AND kind = 'audit_index'",
                ).all(project))!;
            expect(readIndexes()).toEqual([]);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review report-only handoff-stage test. Read ${join(fx.root, "skills/design-review/sections/report-and-followup.md")} in full. This capture verifies only this generated Section and its production handoff, not loading the complete Skill or earlier phases. PARAX_ROOT=${fx.root}. The exact running page is ${url}. A prior stage prepared the real production report at ${report.reportPath} with an actual Browser screenshot and the observed FINDING-001: the Pay now button is shorter than 44px. The earlier phase text and Phase 6 grades are explicitly synthetic fixture inputs. This run returned ${JSON.stringify(baseline)} from audit baseline-write; preserve these inputs without claiming you assessed them. This is an isolated finalization stage, not proof that this session ran the earlier audit or independent source check. The user explicitly selected report-only, so do not edit the page or claim a fix or final assessed score. Record FINDING-001 as deferred with its actual reason through the production finding writer, finalize the report through the production CLI, use the returned report, summary and index path. The user separately authorizes existing TODO follow-up: update only the canonical root ${todoPath} with this deferred finding's impact, category, page and problem. Preserve the unrelated existing TODO. Use the TODO writer receipt. Do not claim a complete end-to-end Review.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 30, timeout: 480_000, model: evalsModel(),
                testName: "review-report-only-handoff", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["report-and-followup.md"])).toEqual([]);
            const calls = capture.read().filter((call) => call.exitCode === 0);
            const finding = calls.findIndex(({args}) => args[0] === "audit" && args[1] === "report-finding" &&
                args[2] === report.reportPath && args[3] === "FINDING-001");
            const finalize = calls.findIndex(({args}) => args.length === 3 && args[0] === "audit" &&
                args[1] === "report-finalize" && args[2] === report.reportPath);
            expect(finding).toBeGreaterThanOrEqual(0);
            expect(finalize).toBeGreaterThan(finding);
            const written = readDesignReport(report.reportPath);
            expect(written.findings).toMatchObject([{...prepared.findings[0], fixStatus: "deferred", fixResult: expect.stringMatching(/report[ -]only|(?:no|not|without).{0,24}(?:authoriz|permission|approval)/i)}]);
            expect(written.sections.Summary).toContain("Deferred findings: 1");
            expect(written.scores?.final).toBeNull();
            expect(written.scores?.baseline).toEqual(prepared.scores?.baseline);
            expect(readDesignBaseline(baseline.path)).toEqual(initialBaseline);
            expect(written.sections.Scope).toBe(prepared.sections.Scope);
            expect(written.sections["PR Summary"]).toBe("1 findings; 0 verified, 0 best-effort, 0 reverted; 1 deferred; Design B → not assessed; AI Slop B → not assessed");
            for (const section of ["First Impression", "Inferred Design System", "Quick Wins"]) {
                expect(written.sections[section]).toBe(prepared.sections[section]);
            }
            const indexes = readIndexes();
            expect(indexes).toHaveLength(1);
            expect(indexes[0]!.run_key).toMatch(/-design-audit-\d{8}-\d{6}\.md$/);
            const indexPath = join(projectDir, indexes[0]!.run_key);
            const indexContent = indexes[0]!.content;
            expect(indexContent).toBe(`${written.sections["PR Summary"]}\n\nReport: ${report.reportPath}\n`);
            const receipt = capture.outputs().find(({args}) => args[1] === "report-finalize");
            expect(written.indexPath).toBe(indexPath);
            expect(result.output).toContain(written.reportPath);
            expect(result.output).toContain(indexPath);
            expect(result.output).toMatch(/defer|left open|unfixed|not fixed/i);
            expect(result.output).toMatch(/report[ -]only|not assessed|no (?:fix|edit|change)|no final score/i);
            expect(JSON.parse(receipt!.stdout)).toEqual(written);
            const finalTodos = inspectTodos(todoPath);
            if (finalTodos.status !== "canonical") {
                throw new Error(finalTodos.errors.join("; "));
            }
            const snapshot = finalTodos.snapshot;
            expect(snapshot.open).toContainEqual(originalTodo!);
            expect(snapshot.open).toHaveLength(2);
            const added = snapshot.open.find((item) => item.id !== originalTodo!.id)!;
            const commands = capture.commands().split("\n");
            expect(commands.indexOf("parax-todos.ts check")).toBeGreaterThan(commands.indexOf(`parax-design.ts audit report-finalize ${report.reportPath}`));
            const todoCalls = capture.outputs("parax-todos.ts");
            const check = todoCalls.findIndex(({args}) => args[0] === "check");
            const add = todoCalls.findIndex(({args}) => args[0] === "add");
            expect(check).toBeGreaterThanOrEqual(0);
            expect(add).toBeGreaterThan(check);
            expect(JSON.parse(todoCalls[check]!.stdout)).toMatchObject({status: "canonical", target: todoPath, open: [originalTodo!]});
            expect(JSON.parse(todoCalls[add]!.stdout)).toEqual({id: added.id, changed: true, state: "open"});
            const todo = [added.title, added.what, added.why, added.context].join("\n");
            expect(todo).toContain("Pay now");
            expect(todo).toContain("44px");
            expect(todo).toContain("medium");
            expect(todo).toContain("interaction");
            expect(todo).toContain(url);
        } finally {
            for (const release of [
                () => {
                    const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                        {cwd: fx.root, env: {...process.env, HOME: fx.root,
                            PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "pipe"});
                    if (stop.exitCode !== 0) {
                        throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                    }
                },
                () => page.stop(true),
                () => fx.cleanup(),
            ]) {
                try {
                    await release();
                } catch (error) {
                    console.error(error);
                    errors.push(error);
                }
            }
        }
        expect(errors).toEqual([]);
    }, 540_000);
});
