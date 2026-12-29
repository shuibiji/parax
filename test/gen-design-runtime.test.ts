/**
 * @fileoverview 验证设计生成器的后端、消费方、反馈和独立意见分支，并真跑生成的命令
 */
import {readDesignApproval} from "../lib/design/design-records.ts";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join} from "node:path";
import {stopDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import type {BuildContext} from "../scripts/resolvers";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {designBlock as block, LEGACY_AGENT_LEVEL} from "./helpers/test-contract-patterns.ts";
import {PNG_1X1_GRAY_ALPHA_BASE64} from "./helpers/test-png-samples.ts";
import {genDesignCapability, genDesignRuntime, genDesignSetup, genDesignShotgunLoop, genDesignOutsideVoices, genUXPrinciples} from "../scripts/resolvers/gen-design-runtime.ts";

const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/"};
const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from(PNG_1X1_GRAY_ALPHA_BASE64, "base64");
const fixtures: Array<{root: string; project?: string}> = [];

/**
 * 创建带一次提交的仓库、隔离状态目录和三张合成图片
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "gen-design-runtime-"));
    const registration: {root: string; project?: string} = {root};
    fixtures.push(registration);
    const repo = join(root, "repo");
    const state = join(root, "state");
    const bin = join(root, "fake-bin");
    symlinkSync(ROOT, join(root, "runtime with spaces"), process.platform === "win32" ? "junction" : "dir");
    const env: Record<string, string> = {...process.env as Record<string, string>, HOME: join(root, "home"), PARAX_STATE_ROOT: state,
        TMPDIR: join(root, "tmp"), PARAX_ROOT: join(root, "runtime with spaces"), PATH: `${bin}${delimiter}${process.env.PATH}`,
        GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
        GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"};
    for (const path of [repo, env.HOME!, env.TMPDIR!, bin]) {
        mkdirSync(path, {recursive: true});
    }
    writeFileSync(join(repo, "README.md"), "Sample queue fixture\n");
    const git = spawnSync("bash", ["-c", "git init -q -b main && git add README.md && git commit -qm seed"], {cwd: repo, env, encoding: "utf8"});
    expect(git.status, git.stderr).toBe(0);
    delete env.PARAX_PROJECT_SLUG;
    const slugResult = spawnSync("bun", [join(ROOT, "bin/parax-slug.ts")], {cwd: repo, env, encoding: "utf8"});
    expect(slugResult.status, slugResult.stderr).toBe(0);
    const slug = slugResult.stdout.trim();
    const project = join(state, "projects", slug);
    registration.project = project;
    const design = join(project, "designs", "sample-queue-20260910");
    mkdirSync(design, {recursive: true});
    const opened = join(root, "opened.txt");
    for (const label of ["A", "B", "C"]) {
        writeFileSync(join(design, `variant-${label}.png`), Buffer.concat([PNG, Buffer.from(label)]));
    }
    const fxEnv: Record<string, string> = {...env, SLUG: slug, PARAX_PROJECT_SLUG: slug, _DESIGN_DIR: design};
    return {root, repo, project, design, bin, opened, env: fxEnv};
}

/**
 * 在隔离仓库执行命令并保留实际退出结果
 * @param fx 隔离的测试环境
 * @param command 已提取的命令
 * @param env 本步骤的输入变量
 */
function run(fx: ReturnType<typeof fixture>, command: string, env: Record<string, string> = {}) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", command], {
        cwd: fx.repo, env: {...fx.env, ...env}, encoding: "utf8", timeout: 30_000,
    });
}

/**
 * 执行命令并要求成功退出
 * @param fx 隔离的测试环境
 * @param command 已提取的命令
 * @param env 本步骤的输入变量
 */
function ok(fx: ReturnType<typeof fixture>, command: string, env: Record<string, string> = {}): string {
    const result = run(fx, command, env);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return result.stdout;
}

/**
 * 读取输出中 NAME=value 形式的准确值
 * @param output 实际输出
 * @param name 变量名
 */
function marker(output: string, name: string): string {
    const line = output.split("\n").find((value) => value.startsWith(`${name}=`));
    expect(line, name).toBeDefined();
    return line!.slice(name.length + 1);
}

/**
 * 取连续 JSON 输出的最后一行
 * @param output 实际输出
 */
function last(output: string) {
    return JSON.parse(output.trim().split("\n").at(-1)!);
}

/**
 * 向已发布的 Board 提交反馈
 * @param url Board 地址
 * @param body 反馈内容
 */
function post(url: string, body: unknown): Promise<Response> {
    return fetch(`${url}api/feedback`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
}

afterEach(async () => {
    for (const fx of fixtures.splice(0)) {
        try {
            if (fx.project) {
                const stateFile = join(fx.project, "design.json");
                const state = readDesignDaemonState(stateFile);
                if (state) {
                    await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
                }
            }
        } finally {
            rmSync(fx.root, {recursive: true, force: true});
        }
    }
});

describe("gen-design-runtime", () => {

    test.each([undefined, "", "other"])("rejects runtime mode %s", (mode) => {
        expect(() => genDesignRuntime(ctx, mode)).toThrow("DESIGN_RUNTIME requires");
    });
    test.each(["consultation", "shotgun"])("%s composes existing setup and loop", (mode) => {
        const entry = {...ctx, skillName: `design-${mode}`};
        expect(genDesignRuntime(ctx, mode)).toBe(`${genDesignSetup(entry)}\n\n${genDesignShotgunLoop(entry)}`);
    });
    test.each(["claude", "codex", "agy"])("%s keeps the capability check and both image workflows on Codex", (hostName) => {
        const host = {...ctx, hostName};
        expect(genDesignCapability(host)).toContain(hostName === "codex" ? "built-in `$imagegen`" : "command -v codex");
        for (const output of [genDesignSetup(host), genDesignRuntime(host, "consultation"), genDesignRuntime(host, "shotgun")]) {
            expect(output).toContain("`$imagegen`");
            expect(output.includes('parax-design.ts" imagegen')).toBe(hostName !== "codex");
            expect(output.includes("current Codex host's `$imagegen`")).toBe(hostName === "codex");
            expect(output).not.toContain("parax-agent.ts");
        }
    });
    test("only Shotgun may remove an explicitly rejected failed item", () => {
        expect(genDesignSetup({...ctx, skillName: "design-shotgun"})).toContain("Only after explicit user agreement");
        expect(genDesignSetup({...ctx, skillName: "design-consultation"})).toContain("Generate A, B and C before publishing the Board");
        expect(genDesignSetup({...ctx, skillName: "plan-design-review"})).toContain("Generate A, B and C before publishing the Board");
    });
    test("PDR publishes failed inspections retained by the user or the Autoplan parent", () => {
        const publication = genDesignShotgunLoop({...ctx, skillName: "plan-design-review"}).split("```bash")[0]!;
        expect(publication.replace(/\s+/g, " ")).toMatch(/recorded skip.*failed inspection.*standalone PDR.*user.*keep.*Autoplan parent decides to retain/);
        expect(genDesignShotgunLoop({...ctx, skillName: "design-consultation"}))
            .toContain("Publish the retained images after following the steps above:");
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s retains feedback identity and applicable Taste", (skillName) => {
        const output = genDesignShotgunLoop({...ctx, skillName});
        expect(output).toContain('feedback read "$_DESIGN_DIR" "$BOARD_ID"');
        expect(output).toContain("Ratings may cover only some retained images.");
        expect(output).toContain("Use AskUserQuestion to confirm before saving");
        expect(output.includes("taste approved")).toBe(skillName === "design-shotgun");
        expect(output.includes("taste rejected")).toBe(skillName === "design-shotgun");
    });
    test.each([
        ["claude", "Agent tool", "AskUserQuestion"],
        ["codex", "spawn_agent", "request_user_input"],
        ["agy", "invoke_subagent", "ask_question"],
    ] as const)("%s routes design text to the preflight target and keeps its own fresh reviewer", (hostName, native, question) => {
        const local = {agy: "AGY", codex: "Codex", claude: "Claude"}[hostName];
        for (const skillName of ["plan-design-review", "design-consultation", "design-review"]) {
            const output = genDesignOutsideVoices({...ctx, hostName, skillName});
            const cli = `parax-agent.ts" --host ${hostName}`;
            expect(block(output, " preflight\n")).toContain(`${cli} preflight`);
            expect(block(output, "TIMEOUT_MS=300000")).toContain(`${cli} run review --agent "$REVIEW_AGENT"`);
            expect(output).toContain("If the host supports a 360000ms foreground timeout, use it.");
            expect(output).not.toContain("external command in the same turn with `run_in_background:false`");
            if (hostName === "claude") {
                expect(output).toContain("For a foreground external command, set `run_in_background:false`.");
                expect(output).toContain("with `run_in_background:true`");
            }
            expect(output).toContain(native);
            expect(output).toContain(`keep a usable ${local} result`);
            expect(output).toContain('Only `REVIEW_AGENT = codex` uses `web_search="cached"`');
            expect(output).toContain("`agent` as `REVIEW_AGENT`");
            expect(output).toContain('Only on `exitCode === 0`, dispatch both calls in parallel');
            expect(output).toContain("Never try a third agent");
            expect(output).toContain("`<agent>+subagent`");
            expect(output).toContain("`<agent>-only`");
            expect(output).not.toMatch(/parax-codex\.ts|--agent (?!"\$REVIEW_AGENT")|\$imagegen/);
            expect(output).not.toMatch(LEGACY_AGENT_LEVEL);
            if (skillName !== "design-review") {
                expect(output).toContain(question);
            }
            if (skillName !== "design-consultation") {
                expect(output).toContain("`[<agent>]`");
            }
            if (skillName === "plan-design-review") {
                expect(output).toContain(`Dispatch a fresh ${local} blind review`);
                expect(output).toContain("preceding requirement findings and disagreements only to the external reviewer");
                expect(output).toContain("When external review is disabled or unavailable, still run");
                expect(block(output, "TIMEOUT_MS=600000")).toContain(`${cli} run review --agent "$REVIEW_AGENT"`);
            }
        }
    });
    test("ordinary plan review has no design outside voices", () => {
        expect(genDesignOutsideVoices(ctx)).toBe("");
    });
    test("running-page review checks frontend source and preserves browser evidence", () => {
        const output = genDesignOutsideVoices({...ctx, skillName: "design-review"});
        expect(output).toContain("Independent Frontend Source Check");
        expect(output).toContain("cannot replace Browser evidence");
        expect(output).toMatch(/first check on the first screen[^:]*:[\s\S]*?1\. Is the application/);
    });
    test("declining design suggestions skips dispatch and logging", () => {
        const output = genDesignOutsideVoices({...ctx, skillName: "design-consultation"});
        expect(output.replace(/\s+/g, " ")).toContain("If declined, continue to the proposal without a call or a check log");
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s marks unavailable inspection without claiming quality", (skillName) => {
        const output = genDesignSetup({...ctx, skillName}).replace(/\s+/g, " ");
        expect(output).toMatch(/If inspection is unavailable,.*`pass:true`.*skipped check in `issues`.*on the Board.*quality is unchecked/);
        expect(output).toContain('Use `{"pass":false,"issues":"<concrete issue>"}` for a failed inspection');
        expect(output).toContain("a preexisting file is not proof of this call's success");
        if (skillName === "design-consultation") {
            expect(output).toContain("when inspection fails, regenerate once");
            expect(output).not.toContain("Revisit");
            expect(genDesignShotgunLoop({...ctx, skillName})).not.toContain("agreed removal");
        }
        if (skillName === "design-shotgun") {
            const revisit = output.indexOf("go directly to the Comparison Board");
            expect(revisit).toBeGreaterThan(-1);
            expect(revisit).toBeLessThan(output.indexOf("If the backend is unavailable"));
            expect(output).toContain("only if regeneration is requested");
        }
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s retains the current request and confirms same-Board reload", (skillName) => {
        const output = genDesignShotgunLoop({...ctx, skillName});
        const consume = output.indexOf("consume and clear only the current request after retaining its full");
        const remove = output.indexOf('feedback clear-pending "$_DESIGN_DIR" "$BOARD_ID"');
        const regenerate = output.indexOf("Merge confirmed feedback into each complete brief");
        const compare = output.search(/parax-design\.ts" compare\s*(?:\\\s*)?--images "\$_DESIGN_IMAGES" --output "\$_DESIGN_BOARD" \|\| exit \$\?/);
        for (const command of [block(output, "--serve"), block(output, "board reload")]) {
            expect(command).toContain("design-board.html");
            expect(command).toContain('--output "$_DESIGN_BOARD"');
        }
        const reload = output.indexOf('parax-design.ts" board reload');
        expect(consume).toBeGreaterThan(-1);
        expect(remove).toBeGreaterThan(consume);
        expect(regenerate).toBeGreaterThan(remove);
        expect(compare).toBeGreaterThan(regenerate);
        expect(reload).toBeGreaterThan(compare);
        expect(output).toContain("A direct regeneration reply has no pending request to clear");
        expect(output.replace(/\s+/g, " ")).toContain("retain the same source analysis, regenerate at the same retained target paths with this entry's generation rule above");
        const chat = output.indexOf("Without a Board, show the regenerated images");
        expect(chat).toBeGreaterThan(-1);
        expect(chat).toBeLessThan(compare);
        expect(output).toContain('On `{"reloaded":true}`, wait for feedback at the same URL.');
        expect(output.replace(/\s+/g, " ")).toContain("If the reload is refused or unconfirmed, stop; do not replay it.");
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s preserves completed images and writes after a later failure", (skillName) => {
        const setup = genDesignSetup({...ctx, skillName});
        const loop = genDesignShotgunLoop({...ctx, skillName});
        expect(setup).toContain("a later failure does not undo earlier successful images");
        expect(loop).toContain('When the caller supplies an existing approval as input, read it with `bun "${PARAX_ROOT}/bin/parax-design.ts" approval read "$_DESIGN_DIR"`');
        expect(loop).toContain('approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT"');
        expect(block(loop, 'parax-design.ts" approval write')).not.toContain('parax-design.ts" approval read');
        if (skillName === "design-shotgun") {
            expect(loop.replace(/\s+/g, " ")).toContain("Reading an existing approval as input does not record another approval session");
        }
    });
    test("Board fallback is limited to server startup and malformed feedback stops", () => {
        const output = genDesignShotgunLoop({...ctx, skillName: "design-shotgun"}).replace(/\s+/g, " ");
        expect(output).toContain("Capacity, active-version conflicts, invalid discovery, and HTML or publication errors stop at their actual failure");
        expect(output).toContain("If the Board server cannot start, read the actual images");
        expect(output).toContain("It filters by boardId in the project database");
        const chat = output.indexOf("With no published Board, skip the URL wait and feedback read");
        expect(chat).toBeGreaterThan(-1);
        expect(chat).toBeLessThan(output.indexOf('parax-design.ts" feedback read'));
        expect(output).toContain("Invalid current feedback stops the loop");
        expect(output).toContain("Otherwise keep waiting. A direct reply needs no stored feedback");
        expect(output).toContain("Non-selection, low ratings, failed images, and regeneration do not by themselves mean rejection");
    });

    test("images are generated only after the inputs are confirmed, in the directory under designs/", () => {
        const output = genDesignSetup({...ctx, skillName: "design-shotgun"}).replace(/\s+/g, " ");
        expect(output).toContain("At the entry, only check the image capability and keep that result. Generate only after the entry's complete design brief, exact design directory, and original-label/path list are confirmed, reusing this round's successful capability check.");
        expect(output).toContain("this run's design directory under `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/`");
        expect(output).toContain("The project database stores feedback and approval by design directory and Taste once per project");
    });

    test.each(["claude", "agy"])("%s Shotgun generates in parallel with bounded retries and falls back to one by one", (hostName) => {
        const output = genDesignSetup({...ctx, skillName: "design-shotgun", hostName}).replace(/\s+/g, " ");
        expect(output).toContain("Generate the variants in parallel: dispatch one subagent per variant");
        expect(output).toContain("when rate-limited, wait a few seconds and retry, at most 3 times");
        expect(output).toContain("exits with code 1, its stdout JSON reports `exit_code:0`, and the exact target image is missing or empty, retry once");
        expect(output).toContain("when inspection fails, regenerate once");
        expect(output).toContain("If every variant failed, switch to generating them one by one in order and tell the user.");
    });

    test("the Codex host image entry leaves the generation order to each caller", () => {
        const consultation = genDesignSetup({...ctx, skillName: "design-consultation", hostName: "codex"}).replace(/\s+/g, " ");
        expect(consultation).toContain("Save or copy its selected result to that item's exact target path.");
        expect(consultation).toContain("Dispatch generation for all of the images together");
        expect(consultation).not.toContain("before starting the next item");
        const shotgun = genDesignSetup({...ctx, skillName: "design-shotgun", hostName: "codex"}).replace(/\s+/g, " ");
        expect(shotgun).toContain("Generate the variants in parallel");
        expect(shotgun).toMatch(/succeeds[^;]*output is missing or empty, retry once/);
        expect(shotgun).not.toContain("exit_code");
        expect(genDesignSetup({...ctx, skillName: "plan-design-review", hostName: "codex"})).toContain("Generate the images one by one in order");
    });

    test("Consultation dispatches together and PDR generates one by one, both with rate-limit retries", () => {
        const consultation = genDesignSetup({...ctx, skillName: "design-consultation"}).replace(/\s+/g, " ");
        expect(consultation).toContain("Dispatch generation for all of the images together");
        expect(consultation).toContain("When a call is rate-limited, wait a few seconds and retry it, at most 3 times.");
        const pdr = genDesignSetup({...ctx, skillName: "plan-design-review"}).replace(/\s+/g, " ");
        expect(pdr).toContain("Generate the images one by one in order, finishing each output before the next. When a call is rate-limited, wait a few seconds and retry, at most 3 times.");
    });

    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s inspects every image against the full brief", (skillName) => {
        const output = genDesignSetup({...ctx, skillName}).replace(/\s+/g, " ");
        expect(output).toContain("headings, labels and body copy are legible with no misspellings");
        expect(output).toContain("every required element is present");
        expect(output).toContain("the layout and interface are coherent and look like a real product interface rather than a collage");
        const failure = output.split("A concrete problem counts as a failed inspection:")[1]?.split("Retain one inspection result")[0];
        if (skillName === "plan-design-review") {
            expect(failure).toMatch(/flag that image.*issue.*standalone PDR.*offer to regenerate.*keep it for the Board if the user declines/);
            expect(failure).toMatch(/inside Autoplan.*parent's decision rules/);
        } else {
            expect(failure).toContain("regenerate that image");
        }
    });

    test("each entry has its own exit when the image capability is unavailable", () => {
        expect(genDesignSetup({...ctx, skillName: "design-shotgun"})).toContain("stop at the unfinished visual step");
        expect(genDesignSetup({...ctx, skillName: "design-consultation"}).replace(/\s+/g, " ")).toContain("Return to the caller: when the user has not skipped previews, the caller writes the HTML preview; when the user skipped previews, go to text confirmation.");
        expect(genDesignSetup({...ctx, skillName: "plan-design-review"})).toContain("Continue the complete text review without a new image approval.");
    });

    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s saves three confirmed fields, checks the five-field readback and hands back the approved image", (skillName) => {
        const output = genDesignShotgunLoop({...ctx, skillName});
        const text = output.replace(/\s+/g, " ");
        expect(output).toContain('{"approved_variant":"<retained A–H label>","feedback":"<confirmed feedback>","screen":"<screen>"}');
        expect(text).toContain("The writer returns the saved five-field object (`approved_variant`, `feedback`, `date`, `screen`, and `branch`). Check that it matches the confirmed label, feedback, and screen, and locate `variant-<approved_variant>.png` in `$_DESIGN_DIR`.");
        const handBack = text.indexOf("Return the strict approval, exact selected PNG, confirmed direction and still-valid constraints to the entry.");
        expect(handBack).toBeGreaterThan(text.indexOf('approval write "$_DESIGN_DIR"'));
        expect(text.includes("handle Taste before returning to the entry")).toBe(skillName === "design-shotgun");
        if (skillName === "design-shotgun") {
            expect(text.indexOf("handle Taste before returning to the entry")).toBeLessThan(handBack);
        }
    });

    test("Shotgun asks before a conflicting approval updates long-term Taste", () => {
        const output = genDesignShotgunLoop({...ctx, skillName: "design-shotgun"}).replace(/\s+/g, " ");
        const show = output.indexOf("Only with a confirmed reason, check the current preferences for conflicts");
        const ask = output.indexOf("ask the user whether to update the long-term preference or use this choice only this time");
        const write = output.indexOf('parax-design.ts" taste approved');
        expect(output).toContain("Without a confirmed reason, skip the conflict check and run `taste approved` directly without `--reason`");
        expect(show).toBeGreaterThan(-1);
        expect(ask).toBeGreaterThan(show);
        expect(write).toBeGreaterThan(ask);
        expect(output.match(/parax-design\.ts" taste show/g)).toHaveLength(1);
        expect(output.slice(show, ask)).toContain("taste show --reason '<confirmed reason>'");
        expect(output.slice(show, ask)).toContain("`conflicts`");
        expect(output).toContain("Only this time: keep the saved approval and write no Taste.");
        expect(output).toContain("keep the rejection and continue with regeneration or final confirmation");
        expect(output).toContain("skip the remaining Taste operation and return the approved image");
    });

    test.each(["design-review", "design-consultation", "plan-design-review"])("%s retains the local reviewer when external preflight fails", (skillName) => {
        const output = genDesignOutsideVoices({...ctx, skillName}).replace(/\s+/g, " ");
        expect(output).toContain("If preflight fails, report the reason and run only the local check");
        expect(output).toContain("On REVIEWS_DISABLED or a setting read error, skip both calls");
        expect(output).toContain("keep a usable Claude");
    });
    test.each([
        ["design-review", "Supply the actual pages, baseline observations, applicable design constraints and exact source paths to both calls; no Plan is required.", "Wait for all dispatched calls to reach success, failure, timeout, or empty response before synthesizing."],
        ["plan-design-review", "Both calls read the complete current Plan at the exact `PLAN_TEMP` path.", "Wait for all dispatched calls to reach success, failure, timeout, or empty response before synthesizing."],
        ["design-consultation", "Supply both calls with complete task context, the confirmed memorable characteristic, system constraints, Taste, and actual research evidence. In Plan-output mode also supply the selected formal Plan reference (`parax-plan://<slug>/<plan_key>`) and applicable constraints.", "Wait for all dispatched calls to reach success, failure, timeout, or empty response before synthesizing."],
    ])("%s gives both voices its own input, a five-minute limit and waits for both before synthesis", (skillName, input, wait) => {
        const output = genDesignOutsideVoices({...ctx, skillName}).replace(/\s+/g, " ");
        expect(output).toContain(input);
        expect(output).toContain(`parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT"`);
        expect(output).toContain("300000ms");
        expect(output).toContain(wait);
    });

    test.each(["design-review", "plan-design-review"])("%s marks each finding with its source and scores the seven checks", (skillName) => {
        const output = genDesignOutsideVoices({...ctx, skillName}).replace(/\s+/g, " ");
        for (const sourceTag of ["`[<agent>]`", "`[subagent]`", "`[cross-model]`"]) {
            expect(output).toContain(sourceTag);
        }
        const scorecard = output.split("LITMUS SCORECARD")[1]!.split("```")[0]!;
        for (const check of ["App/service/screen purpose clear above the fold", "One strong visual anchor",
            "Scannable by headlines only", "Each section has one job", "Cards actually necessary",
            "Motion improves hierarchy or atmosphere", "Feels premium without decorative shadows"]) {
            expect(scorecard).toContain(check);
        }
        expect(output).toMatch(/CONFIRMED.*DISAGREE.*NOT SPEC'D/);
    });

    test("Consultation turns agreements into the proposal and offers disagreements as alternatives", () => {
        expect(genDesignOutsideVoices({...ctx, skillName: "design-consultation"}).replace(/\s+/g, " ")).toContain("Use actual agreements in the complete proposal. Present differing font, color, layout, and other suggestions as concrete alternatives with the current recommendation and reasons.");
    });

    test.each(["design-review", "design-consultation", "plan-design-review"])("%s records the outside voices with actual status and source, binding a Plan only when one was read", (skillName) => {
        const output = genDesignOutsideVoices({...ctx, skillName});
        expect(output).toContain("{\"designOutsideVoices\":{\"status\":\"<clean|issues_found>\",\"source\":\"<source>\"}}");
        for (const source of ["<agent>+subagent", "<agent>-only", "subagent-only", "unavailable"]) {
            expect(output).toContain(`\`${source}\``);
        }
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-design-outside-voices "$PLAN_FILE" || exit $?');
        expect(output.includes('bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-design-outside-voices || exit $?')).toBe(skillName !== "plan-design-review");
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("Use the writer's returned `ledgerPath` and `records`");
        expect(text).toContain("If the audit write fails or its result is unconfirmed, report the error and continue");
    });
    test.each([
        ["claude", "AskUserQuestion"], ["codex", "request_user_input or the preamble fallback"], ["agy", "ask_question"],
    ] as const)("%s PDR distinguishes automatic Autoplan image choices from standalone feedback", (hostName, question) => {
        const output = genDesignShotgunLoop({...ctx, skillName: "plan-design-review", hostName}).replace(/\s+/g, " ");
        expect(output).toContain(hostName === "claude" ? "Use AskUserQuestion to show the exact `BOARD_URL`" : "In chat, show the exact `BOARD_URL`");
        if (hostName !== "claude") {
            expect(output).not.toMatch(/\b(?:AskUserQuestion|Bash)\b/);
        }
        expect(output).toContain("If only the Board step fails inside Autoplan, report the error and continue with the automatic choice below");
        expect(output).toContain(`If the Board server cannot start, standalone PDR shows the images and collects the choice and feedback in chat with ${question}.`);
        expect(output).toContain("When PDR runs inside Autoplan, first read the actual retained images");
        expect(output).toContain("Do not wait for manual Board input or ask for another summary confirmation");
        expect(output).toContain("Keep the selected image, reasoning, and impact for the final gate");
        expect(output).toContain("record the automatic choice and its actual reason in `feedback`; do not invent user ratings or comments");
        expect(output).toContain("retain the original direction until the user accepts a change at the final gate");
        expect(output).toContain("The following wait and feedback loop is for standalone PDR");
        expect(output).toContain(`Use ${question} to confirm before saving`);
        expect(output).toContain('approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT"');
        expect(output).not.toContain("taste approved");
        for (const skillName of ["design-consultation", "design-shotgun"]) {
            const independent = genDesignShotgunLoop({...ctx, skillName, hostName});
            expect(independent).not.toContain("When PDR runs inside Autoplan");
            expect(independent).toContain(`If the Board server cannot start, read the actual images and collect a chat choice and feedback with\n${question}, then follow the same confirmation and approval below.`);
            expect(independent).toContain(`Use ${question} to confirm before saving`);
        }
    });
    test("Autoplan PDR reuses preflight and waits for blind review before preparing contextual input", () => {
        const output = genDesignOutsideVoices({...ctx, skillName: "plan-design-review"});
        const start = output.indexOf("### PDR Inside Autoplan");
        const end = output.indexOf("### Standalone PDR Dispatch");
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const automatic = output.slice(start, end).replace(/\s+/g, " ");
        expect(automatic).toContain("Reuse the parent's retained `external_reviews` switch and probe result");
        expect(automatic).toContain("Do not repeat the optional-review question, binary check, or parallel dispatch");
        const blind = automatic.indexOf("Dispatch a fresh Claude blind review");
        const contextual = automatic.indexOf("Only after the blind attempt returns or fails");
        expect(blind).toBeGreaterThan(-1);
        expect(contextual).toBeGreaterThan(blind);
        expect(automatic).toContain("`run_in_background:false`");
        expect(automatic).toContain("same complete current Plan and design questions");
        expect(automatic).toContain("preceding requirement findings and disagreements only to the external reviewer");
        expect(automatic).toContain("Do not include the blind answer");
        expect(automatic).toContain("If the host supports a 720000ms foreground timeout, use it");
        expect(automatic).toContain("Otherwise start the command in the background and wait for the same call to finish");
        expect(automatic).toContain("When external review is disabled or unavailable, still run the blind review");
        expect(automatic).toContain('`status:"ok"` with non-empty `agent_text`');
        expect(automatic).toContain("Continue at Synthesis and Audit below");
        expect(output.match(/write-design-outside-voices/g)).toHaveLength(1);
        for (const skillName of ["design-consultation", "design-review"]) {
            expect(genDesignOutsideVoices({...ctx, skillName})).not.toContain("### PDR Inside Autoplan");
        }
    });

    test("UX principles include visible navigation and touch targets", () => {
        const output = genUXPrinciples();
        expect(output).toContain("Keep navigation visible");
        expect(output).toContain("at least 44px");
    });
});

describe("generated design runtime commands", () => {
    test.each(["plan-design-review", "design-consultation", "design-review"])("%s stops on malformed review settings without agent preflight", (skillName) => {
        const fx = fixture();
        writeFileSync(join(fx.env.PARAX_STATE_ROOT!, "parax.db"), "{broken");
        const called = join(fx.root, "preflight-called");
        const command = block(genDesignOutsideVoices({...ctx, skillName}), "get external_reviews");
        expect(command).toContain('parax-config.ts" get external_reviews');
        const result = run(fx, `bun() {
  if [[ "$1" == */parax-agent.ts && "\${*: -1}" == preflight ]]; then
    printf called > "${called}"
    return 1
  fi
  command bun "$@"
}
${command}`);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("file is not a database");
        expect(result.stdout).toBe("");
        expect(existsSync(called)).toBe(false);
    });

    test.each([
        ["imagegen", "--brief", "<complete confirmed brief>"],
        ["taste rejected", "--reason", "<confirmed reason>"],
        ["taste approved", "--reason", "<confirmed reason>"],
        ["taste show", "--reason", "<confirmed reason>"],
    ])("%s passes confirmed copy as one literal argument", (command, option, placeholder) => {
        const shotgun = {...ctx, skillName: "design-shotgun"};
        const text = command === "imagegen" ? genDesignSetup(shotgun) : genDesignShotgunLoop(shotgun);
        const copy = `Keep this month's "$20" price`;
        const script = block(text, `parax-design.ts" ${command} `).replace(placeholder, () => copy.replaceAll("'", "'\\''"));
        const args = ok(fixture(), `bun() {\n  printf '%s\\n' "$@"\n}\n${script}`);
        expect(args).toContain(`${option}\n${copy}\n`);
    });

    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s Board, feedback, reload, approval and Taste commands run as generated", async (skillName) => {
        const fx = fixture();
        const loop = genDesignShotgunLoop({...ctx, skillName});
        const shotgun = skillName === "design-shotgun";
        const systemOpener = process.platform === "darwin" ? "open" : "xdg-open";
        const opener = join(fx.bin, process.platform === "win32" ? "opened.ts" : systemOpener);
        writeFileSync(opener, `#!/usr/bin/env bun
/**
 * @fileoverview 记录地址而不打开操作者的浏览器
 */
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(fx.opened)}, process.argv.at(-1) + "\\n");
`, {mode: 0o755});
        if (process.platform === "win32") {
            const result = spawnSync(process.execPath, ["build", "--compile", opener, "--outfile", join(fx.bin, "cmd.exe")], {encoding: "utf8"});
            expect(result.status, result.stderr).toBe(0);
        }
        const images = ["A", "B", "C"].map((label) => join(fx.design, `variant-${label}.png`));
        const env: Record<string, string> = {_DESIGN_IMAGES: images.join(",")};
        const published = ok(fx, block(loop, "--serve"), env).trim().split("\n").map((line) => JSON.parse(line));
        expect(published).toHaveLength(2);
        expect(published[0]).toEqual({outputPath: join(fx.design, "design-board.html"), variants: 3});
        const board = published[1];
        expect(board.sourceDir).toBe(fx.design);
        env.BOARD_ID = board.id;
        const read = block(loop, 'parax-design.ts" feedback read');
        expect(JSON.parse(ok(fx, read, env))).toBeNull();
        const ratings = {A: 0, B: 0, C: 0};
        const pending = {preferred: null, ratings, comments: {}, overall: "Keep compact rows", regenerated: true, regenerateAction: "more_like_C"};
        expect((await post(board.url, pending)).status).toBe(200);
        expect(JSON.parse(ok(fx, read, env))).toMatchObject({...pending, boardId: board.id});
        if (shotgun) {
            const rejected = last(ok(fx, block(loop, 'parax-design.ts" taste rejected')
                .replace("<exact rejected image path>", images[0]!).replace("<confirmed reason>", "Needs clearer recovery")));
            expect(rejected.profile.sessions.at(-1)).toMatchObject({action: "rejected", variant: images[0], reason: "Needs clearer recovery"});
        }
        expect(JSON.parse(ok(fx, block(loop, 'feedback clear-pending "$_DESIGN_DIR" "$BOARD_ID"'), env))).toEqual({cleared: true});
        expect(JSON.parse(ok(fx, block(loop, 'feedback read "$_DESIGN_DIR"'), env))).toBeNull();
        const regenerated = Buffer.concat([PNG, Buffer.from("round 2 A")]);
        writeFileSync(images[0]!, regenerated);
        expect(last(ok(fx, block(loop, 'parax-design.ts" board reload'), env))).toEqual({reloaded: true});
        expect(readFileSync(fx.opened, "utf8").trim().split("\n")).toEqual([board.url]);
        expect(await (await fetch(board.url)).text()).toContain(regenerated.toString("base64"));
        const final = {preferred: "C", ratings: {...ratings, C: 5}, comments: {C: "Keep recovery"}, overall: null, regenerated: false};
        expect((await post(board.url, final)).status).toBe(200);
        expect(JSON.parse(ok(fx, read, env))).toMatchObject({...final, boardId: board.id});
        const input = marker(ok(fx, block(loop, "DESIGN_APPROVAL_INPUT=$(")), "DESIGN_APPROVAL_INPUT");
        const confirmed = {approved_variant: "C", feedback: "Keep recovery", screen: "Sample queue"};
        writeFileSync(input, JSON.stringify(confirmed));
        const approval = last(ok(fx, block(loop, 'parax-design.ts" approval write'), {DESIGN_APPROVAL_INPUT: input}));
        expect(approval).toMatchObject({...confirmed, branch: "main"});
        expect(Object.keys(approval).sort()).toEqual(["approved_variant", "branch", "date", "feedback", "screen"]);
        expect(readDesignApproval(fx.design)).toEqual(approval);
        if (shotgun) {
            const approved = last(ok(fx, block(loop, 'parax-design.ts" taste approved')
                .replace("<exact approved image path>", images[2]!).replace("<confirmed reason>", "fonts: IBM Plex Sans")));
            expect(approved.profile.sessions.at(-1)).toMatchObject({action: "approved", variant: images[2], reason: "fonts: IBM Plex Sans"});
            expect(approved.profile.dimensions.fonts.approved[0]).toMatchObject({value: "IBM Plex Sans", approved_count: 1});
        } else {
            expect(projectRows(fx.project, "SELECT id FROM parax_designs WHERE kind = 'taste'")).toEqual([]);
        }
    });

    test("approval input reservation creates distinct managed JSON files without BSD mktemp suffixes", () => {
        const fx = fixture();
        const loop = genDesignShotgunLoop({...ctx, skillName: "design-shotgun"});
        const reserve = block(loop, "DESIGN_APPROVAL_INPUT=$(");
        const first = marker(ok(fx, reserve), "DESIGN_APPROVAL_INPUT");
        writeFileSync(first, "saved");
        const second = marker(ok(fx, reserve), "DESIGN_APPROVAL_INPUT");
        expect(dirname(second)).toBe(join(fx.env.PARAX_STATE_ROOT!, "tmp"));
        expect(second).toEndWith(".json");
        expect(readFileSync(second, "utf8")).toBe("");
        expect(readFileSync(first, "utf8")).toBe("saved");
        expect(reserve).not.toContain("mktemp");
        expect(loop).toContain("Use the host's file editor at that exact path");
    });

    test("approval input reservation returns the failing command status without a path", () => {
        const fx = fixture();
        const reserve = block(genDesignShotgunLoop({...ctx, skillName: "design-shotgun"}), "DESIGN_APPROVAL_INPUT=$(");
        const failedFile = run(fx, `bun() { return 9; }\n${reserve}`);
        expect(failedFile.status).toBe(9);
        expect(failedFile.stdout).toBe("");
        const occupied = join(fx.root, "occupied");
        writeFileSync(occupied, "not a directory");
        const failedDirectory = run(fx, reserve, {PARAX_STATE_ROOT: occupied});
        expect(failedDirectory.status).not.toBe(0);
        expect(failedDirectory.stdout).toBe("");
        expect(failedDirectory.stderr).not.toBe("");
    });

    test.each([
        ["design-review", "claude", "agy"], ["plan-design-review", "codex", "claude"], ["design-consultation", "agy", "codex"],
    ] as const)("%s on %s sends the prompt to %s and quotes only successful answers", (skillName, hostName, agent) => {
        const fx = fixture();
        const runtime = join(fx.root, "private runtime");
        mkdirSync(join(runtime, "bin"), {recursive: true});
        const args = join(runtime, "adapter-input.json");
        writeFileSync(join(runtime, "bin/parax-agent.ts"), `/**
 * @fileoverview 记录设计外审输入并返回指定目标的合成回执
 */
const args = process.argv.slice(2);
await Bun.write(${JSON.stringify(args)}, JSON.stringify({args, timeout: process.env.CODEX_TIMEOUT_MS, input: await Bun.stdin.text()}));
const status = process.env.DESIGN_STATUS || "ok";
const text = status === "no_content" ? "" : "Synthetic output\\nSecond line";
console.log(JSON.stringify({agent: args.at(-1), agent_text: text, status, stderr_tail: "Synthetic stderr"}));
process.exit(status === "failed" ? 7 : status === "no_content" ? 1 : 0);
`);
        const command = block(genDesignOutsideVoices({...ctx, skillName, hostName}), "CODEX_TIMEOUT_MS=300000");
        const env = {DESIGN_CHECK_PROMPT: "Synthetic complete input", PARAX_ROOT: runtime, REVIEW_AGENT: agent};
        const missing = run(fx, command, {...env, REVIEW_AGENT: ""});
        expect(missing.status).not.toBe(0);
        expect(missing.stderr).toContain("REVIEW_AGENT: set REVIEW_AGENT from preflight");
        expect(existsSync(args)).toBe(false);
        const result = run(fx, command, env);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(readFileSync(args, "utf8"))).toEqual({input: `${FILESYSTEM_BOUNDARY}\n\n${env.DESIGN_CHECK_PROMPT}`,
            timeout: "300000", args: ["--host", hostName, "run", "review", "--agent", agent]});
        expect(result.stdout).toBe(`${agent.toUpperCase()} SAYS:\n> Synthetic output\n> Second line\n`);
        expect(result.stderr).toBe("Synthetic stderr\n");
        for (const [status, code] of [["no_content", 1], ["failed", 7]] as const) {
            const failed = run(fx, command, {...env, DESIGN_STATUS: status});
            expect(failed.status).toBe(code);
            expect(failed.stdout).toBe("");
            expect(failed.stderr).toContain("Synthetic stderr");
        }
    });

    test("Autoplan PDR approval saves its actual automatic rationale using the existing five fields", () => {
        const fx = fixture();
        const loop = genDesignShotgunLoop({...ctx, skillName: "plan-design-review"});
        const input = marker(ok(fx, block(loop, "DESIGN_APPROVAL_INPUT=$(")), "DESIGN_APPROVAL_INPUT");
        const choice = {approved_variant: "C", feedback: "Automatic Taste choice: C keeps recovery visible.", screen: "Sample queue"};
        writeFileSync(input, JSON.stringify(choice));
        const approval = JSON.parse(ok(fx, block(loop, 'parax-design.ts" approval write'), {DESIGN_APPROVAL_INPUT: input}));
        expect(approval).toMatchObject({...choice, branch: "main"});
        expect(Object.keys(approval).sort()).toEqual(["approved_variant", "branch", "date", "feedback", "screen"]);
        expect(readDesignApproval(fx.design)).toEqual(approval);
        expect(projectRows(fx.project, "SELECT id FROM parax_designs WHERE kind = 'taste'")).toEqual([]);
    });
    test("Autoplan PDR adapter command sends contextual stdin with a ten-minute limit", () => {
        const fx = fixture();
        const recorded = join(fx.root, "adapter-input.json");
        writeFileSync(join(fx.bin, "bun"), `#!${process.execPath}
/**
 * @fileoverview 记录适配器输入并返回合成结果，不调用模型
 */
import {writeFileSync} from "node:fs";
writeFileSync(${JSON.stringify(recorded)}, JSON.stringify({args: process.argv.slice(2), timeout: process.env.CODEX_TIMEOUT_MS, input: await Bun.stdin.text()}));
console.log(JSON.stringify({status: "ok", agent_text: "Synthetic design result"}));
`, {mode: 0o755});
        const command = block(genDesignOutsideVoices({...ctx, skillName: "plan-design-review"}), "CODEX_TIMEOUT_MS=600000");
        const prompt = "Complete current Plan\nRequirement finding: keep recovery visible.\nLiteral $value and 'quotes'.";
        expect(JSON.parse(ok(fx, command, {DESIGN_CHECK_PROMPT: prompt, REVIEW_AGENT: "agy"}))).toEqual({status: "ok", agent_text: "Synthetic design result"});
        expect(JSON.parse(readFileSync(recorded, "utf8"))).toEqual({
            args: [join(fx.env.PARAX_ROOT!, "bin/parax-agent.ts"), "--host", "claude", "run", "review", "--agent", "agy"], timeout: "600000", input: `${FILESYSTEM_BOUNDARY}\n\n${prompt}`,
        });
    });

    test.each([
        ["plan-design-review", "write-design-outside-voices", true, "claude", "codex-only"],
        ["plan-design-review", "write-design-outside-voices", true, "codex", "claude+subagent"],
        ["design-consultation", "write-design-outside-voices || exit $?", false, "agy", "codex-only"],
        ["design-consultation", 'write-design-outside-voices "$PLAN_FILE"', true, "claude", "codex-only"],
        ["design-review", 'write-design-outside-voices "$PLAN_FILE"', true, "claude", "codex-only"],
    ] as const)("%s outside-voice record command %s writes the actual status and source", (skillName, command, bound, hostName, voice) => {
        const fx = fixture();
        const plan = publishCasePlan(ROOT, fx.repo, fx.env, "Improve the sample queue.", "Keep keyboard navigation.");
        const source = block(genDesignOutsideVoices({...ctx, skillName, hostName}), command)
            .replace('<clean|issues_found>', "issues_found").replace("<source>", voice);
        const receipt = JSON.parse(ok(fx, source, {PLAN_FILE: plan}));
        expect(receipt.ledgerPath).toBe(join(fx.env.PARAX_STATE_ROOT!, "parax.db"));
        const records = JSON.parse(ok(fx, 'bun "$PARAX_ROOT/bin/parax-review-log.ts" read').split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        expect(receipt.records).toEqual(records);
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({type: "design-outside-voices", status: "issues_found", source: voice});
        expect(records[0]!.plan).toBe(bound ? basename(plan) : undefined);
    });
});
