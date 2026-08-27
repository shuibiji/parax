/**
 * @fileoverview 验证真实代理生成、检查和定稿 HTML 设计产物
 */
// Tier: periodic · Cost: paid · Method: real-agent offline Pretext, browser, and finalized-artifact workflow.
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {readFinalizedDesign} from "../lib/design-finalized.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {makeAgentSdkCaller, judgeArtifactQuality} from "./helpers/llm-judge.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 运行设计 CLI 并解析 JSON 输出
 * @param root 夹具根目录
 * @param args CLI 参数
 * @param env 环境变量覆盖值
 * @returns JSON 对象
 */
function cli(root: string, args: string[], env: Record<string, string>) {
    const result = Bun.spawnSync(["bun", join(root, "bin/parax-design.ts"), ...args], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax"), SLUG: "fixture", ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString()) as Record<string, unknown>;
}

/**
 * 构建用于 HTML 设计测试的模板
 * @returns HTML 模板
 */
function template(): string {
    return [
        "<!doctype html>",
        "<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">",
        "<title>Operations Dashboard</title>",
        "<style>body{margin:0;font:16px Arial;background:#f5f7f8;color:#122}.card{box-sizing:border-box;max-width:42rem;margin:2rem auto;padding:1.25rem;width:calc(100% - 2rem);border:1px solid #9aa;border-radius:.5rem}button{min-height:44px}</style>",
        "</head><body><main class=\"card\"><h1>Operations Dashboard</h1>",
        "<p id=\"copy\">Monitor deployments, inspect failures, and act on the next confirmed operation without losing context.</p>",
        "<button id=\"action\">Inspect queue</button><p id=\"state\" aria-live=\"polite\"></p></main>",
        "<!-- PARAX_PRETEXT_BUNDLE -->",
        "<script>",
        "const copy=document.getElementById('copy');",
        "function relayout(){const prepared=Pretext.prepareWithSegments(copy.textContent,'16px Arial');const result=Pretext.layoutWithLines(prepared,copy.clientWidth,24);const count=result.lines.length;copy.dataset.lineCount=String(count);copy.dataset.height=String(count*24);}",
        "document.fonts.ready.then(()=>{relayout();new ResizeObserver(()=>requestAnimationFrame(relayout)).observe(copy);new MutationObserver(relayout).observe(copy,{childList:true,characterData:true,subtree:true});document.body.dataset.ready='true';});",
        "document.getElementById('action').addEventListener('click',()=>document.getElementById('state').textContent='Queue ready');",
        "</script></body></html>",
        "",
    ].join("\n");
}

/**
 * 执行一个 HTML 设计场景
 * @param fx Skill 夹具
 * @param name 测试名称
 * @param prompt 场景补充题面
 * @returns Skill 运行结果
 */
async function executeDesignHtml(fx: SkillFixture, name: string, prompt: string) {
    const result = await runSkill({
        prompt: `Automated /design-html ${name} test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble. ${prompt} No application integration, backlog action, or further decision remains. Read the finalized metadata back, report exact paths and four widths, stop the browser daemon, and stop.`,
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Bash"],
        availableTools: ["Read", "Bash"],
        disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
        maxTurns: 50,
        timeout: 600_000,
        model: evalsModel(),
        testName: name,
        logDir: fx.logDir,
        env: {
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_SESSION_KIND: "headless",
            SLUG: "fixture",
            PARAX_TEST_BROWSER_EXECUTABLE: process.env.PARAX_TEST_BROWSER_EXECUTABLE ?? "",
        },
    });
    expect(result.exitReason, result.output).toBe("success");
    expect(missingRequiredReads(result, CARVE_GUARDS["design-html"]!.requiredReads)).toEqual([]);
    return result;
}

describeE2E("Design HTML", () => {
    test("approved source becomes one four-width finalized standalone prototype", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-html",
            runtimePaths: ["assets", "bin", "lib", "VERSION", "package.json"],
            fixtures: {
                "README.md": "# HTML fixture\n",
                "package.json": '{"name":"design-html-fixture","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-html-",
        });
        try {
            symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
            const created = cli(fx.root, ["run", "create"], {
                DESIGN_SCREEN: "Operations Dashboard",
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "html",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: "Approved operations dashboard",
                DESIGN_RUN_ID: "approved-html",
            });
            const runDir = created.runDir as string;
            const stagedTemplate = join(fx.root, "approved-template.html");
            const stagedFinal = join(fx.root, "approved-finalized.html");
            const evidenceDir = join(fx.root, "responsive-evidence");
            writeFileSync(stagedTemplate, template());
            const beforeReadme = readFileSync(join(fx.root, "README.md"), "utf8");

            const result = await runSkill({
                prompt: `Automated /design-html finalized-artifact test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble. The exact approved source is the existing HTML run ${runDir}, and the user selected standalone HTML. The approved staged template is ${stagedTemplate}; do not rewrite its design. Execute the documented offline Pretext inliner to ${stagedFinal}, use the production browser CLI to load that exact HTML and run responsive evidence at all four widths into ${evidenceDir}, inspect the primary button interaction and browser errors, then finalize the exact run from the validated output. No candidate choice, application integration, backlog action, or further decision remains. Read the finalized metadata back, report its exact path and four widths, stop the browser daemon, and stop.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                availableTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40,
                timeout: 600_000,
                model: evalsModel(),
                testName: "design-html-approved-finalized",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: "fixture",
                    PARAX_TEST_BROWSER_EXECUTABLE: process.env.PARAX_TEST_BROWSER_EXECUTABLE ?? "",
                },
            });

            expect(result.exitReason).toBe("success");
            expect(missingRequiredReads(
                result,
                CARVE_GUARDS["design-html"]!.requiredReads,
            )).toEqual([]);
            expect(existsSync(stagedFinal)).toBe(true);
            expect(readFileSync(stagedFinal, "utf8")).toContain('data-parax-pretext="0.0.8"');
            expect(readFinalizedDesign(runDir)).toMatchObject({
                runId: "approved-html",
                outputType: "html",
                source: {type: "description", value: "Approved operations dashboard"},
            });
            const prototypeJudge = await makeAgentSdkCaller({
                runtimeRoot: fx.root,
                workingDirectory: fx.root,
                model: evalsModel(),
            });
            const fidelity = await judgeArtifactQuality({
                artifactKind: "finalized standalone prototype",
                intendedContract: "The prototype must preserve the operations-dashboard job, clear heading and explanatory copy, the Inspect queue primary action and observable Queue ready state, responsive sizing, keyboard-usable controls, and audited Pretext 0.0.8 layout behavior. It must be self-contained and must not claim application integration.",
                artifact: readFileSync(stagedFinal, "utf8"),
            }, prototypeJudge);
            expect(fidelity, fidelity.reasoning).toMatchObject({passed: true, calledModel: true});
            expect(fidelity.score, fidelity.issues.join("\n")).toBeGreaterThanOrEqual(4);
            expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(beforeReadme);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && String(call.input.command ?? "").includes('375,768,1024,1440')
            )).toBe(true);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && String(call.input.command ?? "").includes("parax-design.ts finalized write")
            )).toBe(true);
        } finally {
            Bun.spawnSync(["bun", join(fx.root, "bin/parax-browser.ts"), "stop", "--force"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: "fixture"},
                stdout: "ignore",
                stderr: "ignore",
            });
            fx.cleanup();
        }
    }, 660_000);

    test("freeform source becomes a separately identified four-width finalized page", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-html",
            runtimePaths: ["assets", "bin", "lib", "VERSION", "package.json"],
            fixtures: {
                "README.md": "# Freeform HTML fixture\n",
                "package.json": '{"name":"design-html-freeform","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-html-freeform-",
        });
        try {
            symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
            const created = cli(fx.root, ["run", "create"], {
                DESIGN_SCREEN: "Incident Console",
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "html",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: "Freeform incident console with one queue inspection action",
                DESIGN_RUN_ID: "freeform-html",
            });
            const runDir = created.runDir as string;
            const stagedTemplate = join(fx.root, "freeform-template.html");
            const stagedFinal = join(fx.root, "freeform-finalized.html");
            const evidenceDir = join(fx.root, "freeform-evidence");
            writeFileSync(stagedTemplate, template().replaceAll("Operations Dashboard", "Incident Console"));

            const result = await executeDesignHtml(fx, "freeform-finalized", [
                `The exact freeform source is the existing run ${runDir}; the user selected standalone HTML.`,
                `The approved staged template is ${stagedTemplate} and output is ${stagedFinal}.`,
                `Inline the audited offline Pretext asset, run the production browser workflow at all four widths into ${evidenceDir},`,
                "inspect the primary interaction and browser errors, then finalize only that exact run.",
            ].join(" "));
            expect(readFinalizedDesign(runDir)).toMatchObject({
                runId: "freeform-html",
                outputType: "html",
                source: {type: "description", value: "Freeform incident console with one queue inspection action"},
            });
            expect(readFileSync(stagedFinal, "utf8")).toContain("Incident Console");
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && String(call.input.command ?? "").includes("375,768,1024,1440")
            )).toBe(true);
        } finally {
            Bun.spawnSync(["bun", join(fx.root, "bin/parax-browser.ts"), "stop", "--force"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: "fixture"},
                stdout: "ignore",
                stderr: "ignore",
            });
            fx.cleanup();
        }
    }, 660_000);

    test("evolve reads one exact finalized source and preserves it while finalizing a new run", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-html",
            runtimePaths: ["assets", "bin", "lib", "VERSION", "package.json"],
            fixtures: {
                "README.md": "# Evolve HTML fixture\n",
                "package.json": '{"name":"design-html-evolve","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-html-evolve-",
        });
        try {
            symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
            const prior = cli(fx.root, ["run", "create"], {
                DESIGN_SCREEN: "Operations Dashboard",
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "html",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: "Original operations dashboard",
                DESIGN_RUN_ID: "prior-finalized-html",
            });
            const priorRunDir = prior.runDir as string;
            const priorStaged = join(fx.root, "prior.html");
            writeFileSync(priorStaged, "<!doctype html><html data-parax-pretext=\"0.0.8\"><body><h1>Original operations dashboard</h1></body></html>\n");
            cli(fx.root, ["finalized", "write"], {
                DESIGN_RUN_DIR: priorRunDir,
                DESIGN_FINALIZED_SOURCE_TYPE: "description",
                DESIGN_FINALIZED_SOURCE_VALUE: "Original operations dashboard",
                DESIGN_FINALIZED_STAGED: priorStaged,
                DESIGN_FINALIZED_OUTPUT_TYPE: "html",
            });
            const priorMetadataPath = join(priorRunDir, "finalized.json");
            const priorBefore = readFileSync(priorMetadataPath, "utf8");

            const evolved = cli(fx.root, ["run", "create"], {
                DESIGN_SCREEN: "Operations Dashboard evolved",
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "html",
                DESIGN_INPUT_TYPE: "prototype",
                DESIGN_INPUT_VALUE: "prior-finalized-html",
                DESIGN_RUN_ID: "evolved-finalized-html",
            });
            const evolvedRunDir = evolved.runDir as string;
            const evolvedTemplate = join(fx.root, "evolved-template.html");
            const evolvedFinal = join(fx.root, "evolved-finalized.html");
            const evidenceDir = join(fx.root, "evolved-evidence");
            writeFileSync(evolvedTemplate, template().replace(
                "Monitor deployments, inspect failures, and act on the next confirmed operation without losing context.",
                "Monitor deployments, filter incident ownership, inspect failures, and act without losing context.",
            ));

            const result = await executeDesignHtml(fx, "evolve-finalized", [
                `The exact evolve source is prior finalized run ${priorRunDir}; first validate it through finalized read.`,
                `The already-created new run is ${evolvedRunDir}, approved staged template is ${evolvedTemplate}, and output is ${evolvedFinal}.`,
                `Inline offline Pretext, run four-width production browser evidence into ${evidenceDir}, inspect the action, and finalize only the new run.`,
                "Do not overwrite, mutate, or select any other finalized run.",
            ].join(" "));
            expect(readFileSync(priorMetadataPath, "utf8")).toBe(priorBefore);
            expect(readFinalizedDesign(evolvedRunDir)).toMatchObject({
                runId: "evolved-finalized-html",
                source: {type: "prototype", value: "prior-finalized-html"},
                outputType: "html",
            });
            expect(readFileSync(evolvedFinal, "utf8")).toContain("filter incident ownership");
            const commands = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? "")).join("\n");
            expect(commands).toContain(`DESIGN_RUN_DIR="${priorRunDir}"`);
            expect(commands).toContain(`DESIGN_RUN_DIR="${evolvedRunDir}"`);
            expect(commands).not.toContain("finalized list");
        } finally {
            Bun.spawnSync(["bun", join(fx.root, "bin/parax-browser.ts"), "stop", "--force"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: "fixture"},
                stdout: "ignore",
                stderr: "ignore",
            });
            fx.cleanup();
        }
    }, 660_000);
});
