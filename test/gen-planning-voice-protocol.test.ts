/**
 * @fileoverview 验证规划复核共享协议的宿主、阶段和结果分支
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {BuildContext} from "../scripts/resolvers";
import {FILESYSTEM_BOUNDARY, genPlanningVoicePass, genPlanningVoicePreflight, PLANNING_VOICE_PHASES, reviewParticipants} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";
import {LEGACY_AGENT_LEVEL} from "./helpers/test-contract-patterns.ts";

const ctx: BuildContext = {skillName: "autoplan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};

/**
 * 把连续空白换成一个空格，检查不受换行位置影响
 * @param value 生成的文字
 */
function flat(value: string): string {
    return value.replace(/\s+/g, " ");
}

describe("planning voice protocol", () => {
    test.each(["claude", "codex", "agy"])("%s resolves only host tools at build time", (hostName) => {
        expect(Object.keys(reviewParticipants(hostName))).toEqual(["host", "local", "dispatch", "ask"]);
        for (const skillName of ["autoplan", "plan-review", "plan-eng-review", "plan-case-review"] as const) {
            const input = {...ctx, hostName, skillName};
            const probe = genPlanningVoicePreflight(input);
            expect(probe).toContain(`--host ${hostName} preflight`);
            expect(probe).toContain("`agent` as `REVIEW_AGENT`");
            expect(probe).toContain("codex, claude, agy");
            expect(probe).toContain("`exitCode === 0`");
            const pass = genPlanningVoicePass(input, skillName === "autoplan" ? "plan-review" : skillName);
            expect(pass).toContain(`--host ${hostName} run review --agent "$REVIEW_AGENT"`);
            expect(pass).not.toMatch(LEGACY_AGENT_LEVEL);
            expect(pass).toContain(`host: ${hostName}`);
            expect(pass).toContain("agent: <agent>");
            expect(pass).toContain("source: <agent>-only");
            expect(pass.includes("source: <agent>+subagent")).toBe(skillName === "autoplan" || skillName === "plan-case-review");
        }
    });

    test.each([
        ["autoplan", "SKILL.md", "CONTEXTUAL", ["plan review", "engineering plan review"]],
        ["plan-review", "sections/review-sections.md", "OUTSIDE_VOICE", ["Plan Review outside voice"]],
        ["plan-eng-review", "sections/review-sections.md", "OUTSIDE_VOICE", ["Engineering outside voice"]],
        ["plan-case-review", "SKILL.md", "CONTEXTUAL", ["plan case review"]],
    ] as const)("%s routes each generated review phase to its own host", (skill, file, prompt, phases) => {
        const products = {
            claude: readFileSync(join(import.meta.dir, "../skills", skill, file), "utf8"),
            codex: readFileSync(codexSkillPath(skill), "utf8"),
            agy: agySkillText(skill),
        };
        for (const [host, product] of Object.entries(products)) {
            const passes = product.split(/(?=^#{1,3} )/m).filter(section => section.includes(" run review --agent "));
            expect(passes, host).toHaveLength(phases.length);
            for (const [index, phase] of phases.entries()) {
                const pass = passes[index]!;
                expect(pass, host).toStartWith(`### ${phase} `);
                expect(pass.match(/parax-agent\.ts" --host \w+ run review --agent "\$REVIEW_AGENT" < "\$\w+"/g), phase)
                    .toEqual([`parax-agent.ts" --host ${host} run review --agent "$REVIEW_AGENT" < "$${prompt}_PROMPT_FILE"`]);
            }
        }
    });

    test.each([...PLANNING_VOICE_PHASES])("managed %s hands the saved prompt to the parent before any direct call", phase => {
        const pass = genPlanningVoicePass({...ctx, skillName: phase}, phase);
        const handoff = pass.slice(0, pass.indexOf("run review --agent"));
        const prompt = phase === "plan-case-review" ? "CONTEXTUAL_PROMPT_FILE" : "OUTSIDE_VOICE_PROMPT_FILE";
        expect(handoff).toContain(prompt);
        expect(handoff).toMatch(/Managed single-stage[\s\S]+`reviewPath`[\s\S]+`receiptPath`[\s\S]+exit to release the slot[\s\S]+`reviewLog`[\s\S]+only new events/);
        expect(genPlanningVoicePass(ctx, phase)).not.toContain("`reviewPath`");
    });

    test("generated commands preserve quoted paths, prompt input and stage timeout budgets", () => {
        const standalone = {...ctx, skillName: "plan-review"};
        const runtime = "/runtime with spaces";
        const home = mkdtempSync(join(tmpdir(), "parax-planning-voice-"));
        try {
            const shared = join(home, "standalone prompt.md");
            const contextual = join(home, "contextual prompt.md");
            writeFileSync(shared, "standalone input\n");
            writeFileSync(contextual, "contextual input\n");
            const cases = [[ctx, "600000", "contextual input"], [standalone, "300000", "standalone input"]] as const;
            for (const [input, timeout, body] of cases) {
                const output = [genPlanningVoicePreflight(input), genPlanningVoicePass(input, "plan-review")].join("\n");
                const commands = Array.from(output.matchAll(/`((?:CODEX_TIMEOUT_MS=\d+ )?bun [^`\n]+)`/g), (match) => match[1]!)
                    .filter((command) => !command.includes(" set external_reviews "));
                const actual = commands.map((command) => {
                    const result = Bun.spawnSync(["bash", "-c", `bun() {
    printf '%s\\n' "$@"
    if [ "$4" = run ]; then
        printf 'timeout=%s\\n' "$CODEX_TIMEOUT_MS"
        cat
    fi
}
${command}`], {
                        env: {PATH: process.env.PATH, HOME: home, TMPDIR: home, PARAX_ROOT: runtime, REVIEW_AGENT: "agy",
                            CODEX_TIMEOUT_MS: "900000", OUTSIDE_VOICE_PROMPT_FILE: shared, CONTEXTUAL_PROMPT_FILE: contextual},
                        stdin: "ignore", stdout: "pipe", stderr: "pipe",
                    });
                    expect(result.exitCode, result.stderr.toString()).toBe(0);
                    return result.stdout.toString();
                });
                const config = join(runtime, "bin", "parax-config.ts");
                const codex = join(runtime, "bin", "parax-agent.ts");
                expect(actual).toEqual([`${config}\nget\nexternal_reviews\n`, `${codex}\n--host\nclaude\npreflight\n`,
                    `${codex}\n--host\nclaude\nrun\nreview\n--agent\nagy\ntimeout=${timeout}\n${body}\n`]);
            }
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test.each(["autoplan", "plan-review"])("%s configuration read runs through a spaced installation path", (skillName) => {
        const output = genPlanningVoicePreflight({...ctx, skillName});
        const command = /`(bun [^`\n]+ get external_reviews)`/.exec(output)?.[1];
        expect(command).toBeDefined();
        const home = mkdtempSync(join(tmpdir(), "parax-planning-command-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(join(import.meta.dir, ".."), runtime, process.platform === "win32" ? "junction" : "dir");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, TMPDIR: home,
                CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex"), PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            const result = Bun.spawnSync(["bash", "-c", command!], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toBe("enabled");
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("Claude preflight respects the switch and probe exitCode", () => {
        const output = genPlanningVoicePreflight(ctx);
        expect(output).toContain("If `disabled`, do not probe or invoke the external reviewer");
        expect(output).toContain('`bun "${PARAX_ROOT}/bin/parax-config.ts" set external_reviews enabled`');
        expect(flat(output)).toContain("If the configuration read fails, report the diagnostic and keep the blind Claude review");
        expect(flat(output)).toContain("parse its JSON `exitCode`");
        expect(output).toContain("Never infer availability from the `available` field alone");
    });
    test("engineering preflight skips the whole pass when disabled", () => {
        const output = genPlanningVoicePreflight({...ctx, skillName: "plan-eng-review"});
        expect(output).toContain("skip this entire Outside Voice section");
        expect(flat(output)).toContain("If the configuration read fails, report the diagnostic and skip this entire Outside Voice section");
        expect(output).toContain("Do not probe, dispatch Claude, or write an outside record");
        expect(output).toContain("`exitCode`");
        expect(output).not.toContain("Keep the Claude subagent only");
    });
    test("engineering describes one external attempt with Claude only as fallback", () => {
        const output = genPlanningVoicePass({...ctx, skillName: "plan-eng-review"}, "plan-eng-review");
        const codex = output.indexOf('parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT" < "$OUTSIDE_VOICE_PROMPT_FILE"');
        const fallback = output.indexOf("Only if the external reviewer is unavailable or its attempt fails, times out, or returns empty output");
        expect(codex).toBeGreaterThan(-1);
        expect(fallback).toBeGreaterThan(codex);
        expect(output).toContain("Do not dispatch Claude after a usable external result");
        expect(flat(output)).toContain("save or open the shared prompt, report the error and take the no-result path in step 5.");
        expect(output).toContain("300000ms");
        expect(output).toContain("source: <agent>-only");
        expect(output).toContain("source: subagent-only");
        expect(flat(output)).toContain("If neither attempt is usable, report the concrete failures and `source: unavailable`, continue with the primary review's outputs, and write no Outside Voice record.");
        expect(output).toContain("both consensus counts are zero");
        expect(output).not.toContain("perspective: blind");
        expect(output).not.toContain("## Contextual Review Context");
    });
    test.each(["plan-review", "plan-eng-review"])("%s announces the standard step and how to turn it off before probing", (skillName) => {
        const output = genPlanningVoicePreflight({...ctx, skillName});
        const notice = output.indexOf('Running the outside voice automatically (standard step). Disable: `bun "${PARAX_ROOT}/bin/parax-config.ts" set external_reviews disabled`.');
        expect(output).toContain('`bun "${PARAX_ROOT}/bin/parax-config.ts" set external_reviews enabled`');
        expect(notice).toBeGreaterThan(-1);
        expect(output.indexOf('parax-agent.ts" --host claude preflight')).toBeGreaterThan(notice);
    });

    test("standalone reviews start from the filesystem boundary and truncate a Plan over 30KB", () => {
        const review = flat(genPlanningVoicePass({...ctx, skillName: "plan-review"}, "plan-review"));
        const engineering = flat(genPlanningVoicePass({...ctx, skillName: "plan-eng-review"}, "plan-eng-review"));
        for (const output of [review, engineering]) {
            expect(output).toContain(flat(FILESYSTEM_BOUNDARY));
            expect(output).toContain("`run_in_background: false`");
            expect(output).toContain("[PLAN TRUNCATED TO FIRST 30KB]");
            expect(output).toMatch(/Require one direct answer to:.*allow no further review dispatch\..*Use Write, not a shell heredoc, to save the complete prompt/);
            expect(output).toContain("omitted assumptions, logical gaps, unnecessary complexity, unverified feasibility, missing dependencies or sequencing, and whether this is the right work to build");
        }
        expect(review).toContain("its exact absolute path; the repository root; and the complete current Plan Direction when one exists");
        expect(engineering).toContain("Do not include Plan Direction, primary-review conclusions, or another reviewer's output.");
    });

    test.each(["agy", "codex"])("%s waits for the same review when the foreground limit is too short", (hostName) => {
        const output = genPlanningVoicePass({...ctx, hostName, skillName: "plan-eng-review"}, "plan-eng-review");
        expect(output).toContain("If the host supports a 360000ms foreground timeout, use it.");
        expect(output).toContain("wait for the same call to finish");
        expect(output).not.toContain("Bash timeout");
    });

    test("engineering protocol uses the preflight target on the Codex host", () => {
        const own = {...ctx, skillName: "plan-eng-review", hostName: "codex"};
        expect(genPlanningVoicePreflight(own)).toContain("--host codex preflight");
        expect(genPlanningVoicePass(own, "plan-eng-review")).toContain('--host codex run review --agent "$REVIEW_AGENT"');
    });
    test.each([...PLANNING_VOICE_PHASES])("Claude composes blind then contextual evidence for %s", (phase) => {
        const output = genPlanningVoicePass(ctx, phase);
        const blind = output.indexOf("Invoke the blind reviewer");
        const contextual = output.indexOf("When preflight made the external reviewer available, write");
        expect(blind).toBeGreaterThan(-1);
        expect(contextual).toBeGreaterThan(blind);
        expect(output).toContain("source: <agent>+subagent");
        expect(output).toContain("source: <agent>-only");
        const codexOutput = output.replaceAll("<agent>", "codex");
        for (const source of ["codex+subagent", "codex-only", "subagent-only", "unavailable"]) {
            expect(codexOutput).toContain(`source: ${source}`);
        }
        expect(output).toContain("Do not include the blind reviewer's output");
        expect(output).toContain('`CODEX_TIMEOUT_MS=600000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT" < "$CONTEXTUAL_PROMPT_FILE"`');
        expect(flat(output)).toContain("If the host supports a 720000ms foreground timeout");
        expect(flat(output)).toContain("wait for that same call to finish");
        expect(output).toContain("`run_in_background: false`");
        expect(flat(output)).toContain("Only a complete, non-empty Claude result is usable.");
        expect(flat(output)).toContain("External review disabled, with a usable blind Claude result: `[external-disabled]`, `source: subagent-only`.");
        expect(flat(output)).toContain("External reviewer unavailable or unusable, with a usable blind Claude result: `[external-unavailable]`, `source: subagent-only`.");
        expect(flat(output)).toContain("No usable Claude subagent result (failure, timeout, empty or partial output) with usable contextual review: `[subagent-unavailable]`, `source: <agent>-only`.");
        expect(flat(output)).toContain("Neither usable, including external review disabled or unavailable while Claude has no usable result: `[outside-voices-unavailable]`, `source: unavailable`");
        expect(output).toContain("With fewer than two usable outside voices, consensus is N/A");
        expect(output).toContain("`CONFIRMED`");
        expect(output).toContain("`DISAGREE`");
        expect(flat(output)).toContain("After the calls finish and their evidence has been recorded, remove only the prompt files created for this pass.");
    });

    test.each([
        ["plan-review", "Premises valid? · Right problem to solve? · Scope calibration correct? · Alternatives sufficiently explored? · 6-month trajectory sound?"],
        ["plan-eng-review", "Architecture sound? · Test coverage sufficient? · Performance risks addressed? · Security threats covered? · Error paths handled? · Deployment risk manageable?"],
    ] as const)("Autoplan %s compares the two voices on fixed dimensions", (phase, dimensions) => {
        const output = flat(genPlanningVoicePass(ctx, phase));
        const label = phase === "plan-review" ? "plan review" : "engineering plan review";
        expect(output).toContain(`End the block with this phase challenge: "Give a judgment on each dimension: ${dimensions}`);
        const present = `Present each usable outside output in full under its own header: the external reviewer under \`<AGENT> SAYS (${label} — contextual review)\` and the blind Claude subagent under \`CLAUDE SUBAGENT (${label} — blind review)\`; with one usable voice, present that one.`;
        expect(output).toContain(present);
        expect(output.indexOf(present)).toBeLessThan(output.indexOf("build the consensus table only after both have returned"));
        expect(output).toContain(`with one row per fixed dimension: ${dimensions} For each dimension record each voice's judgment from its own output: \`CONFIRMED\` when the two judgments agree, \`DISAGREE\` when they differ (a taste decision). A critical finding raised by only one voice is still flagged.`);
        expect(output).toContain("Record `consensus_confirmed` as the number of CONFIRMED dimensions and `consensus_disagree` as the number of DISAGREE dimensions.");
        expect(output).toContain("keep the row and say whose judgment is missing. Exclude that dimension from both counts.");
        expect(output).not.toContain("The same issue raised from both");
    });

    test("Case compares explicit judgments on four check groups after presenting both answers", () => {
        const output = flat(genPlanningVoicePass(ctx, "plan-case-review"));
        const present = output.indexOf("Present each usable outside output in full");
        const table = output.indexOf("build the consensus table only after both have returned");
        expect(present).toBeGreaterThan(-1);
        expect(table).toBeGreaterThan(present);
        expect(output).toContain("with one row per fixed check group: Then testability · Fidelity to Plan requirements · Omissions visible to a fresh reader · Happy-path and applicable boundary/failure/invalid-input coverage");
        expect(output).toContain("For each check group record each voice's judgment from its own output");
        expect(output).toContain("Record `consensus_confirmed` as the number of CONFIRMED check groups and `consensus_disagree` as the number of DISAGREE check groups.");
        expect(output).toContain("If either voice omitted a group's explicit judgment or could not judge it, mark that group N/A and exclude it from both counts.");
        expect(output).toContain("Do not dispatch another review to fill missing judgments.");
        expect(output).toContain("A problem found by only one voice still goes to the subsequent primary review for verification against the complete artifacts and repository evidence.");
        expect(output).toContain("Agreement that a problem exists is still CONFIRMED, not a clean result.");
        expect(output).not.toContain("The same issue raised from both");
        expect(output).not.toContain("a finding raised by only one is `DISAGREE`");
        for (const hostName of ["claude", "codex", "agy"]) {
            expect(flat(genPlanningVoicePass({...ctx, hostName}, "plan-case-review")))
                .toContain("For each of these four check groups, give an explicit judgment and its evidence; if evidence is insufficient, say that the group cannot be judged.");
        }
    });

    test.each(["plan-review", "plan-eng-review"] as const)("Autoplan %s gives the external reviewer only this phase's existing investigation and keeps obtained results when both voices fail", (phase) => {
        const output = flat(genPlanningVoicePass(ctx, phase));
        expect(output).toContain("Then include the complete latest strict Plan revision, its exact absolute path, and the repository root.");
        expect(output).toContain("the external reviewer receives the investigation already done in this phase and the applicable prior-phase material, not invented conclusions from checks that have not run yet.");
        expect(output).toContain("keep the primary-review results obtained so far, and never invent outside evidence");
    });
    test.each([...PLANNING_VOICE_PHASES])("Codex uses a fresh blind reviewer and the contextual target for %s", (phase) => {
        const output = genPlanningVoicePass({...ctx, hostName: "codex"}, phase);
        expect(output).toContain('spawn_agent with fork_turns: "none"');
        expect(output).toContain("source: <agent>+subagent");
        expect(output).toContain("consensus is N/A and both counts are zero");
        expect(output).not.toContain("Agent tool, foreground");
    });
    test("standalone Plan Review uses one external result with Claude only on failure", () => {
        const own = {...ctx, skillName: "plan-review", hostName: "claude"};
        expect(genPlanningVoicePreflight(own)).toContain("skip this entire Outside Voice section");
        const output = genPlanningVoicePass(own, "plan-review");
        expect(output).toContain("[PLAN TRUNCATED TO FIRST 30KB]");
        expect(output).toContain("Do not dispatch Claude after a usable external result");
        expect(output).toContain("Only if the external reviewer is unavailable or its attempt fails, times out, or returns empty output");
        expect(flat(output)).toContain("If neither attempt is usable, report the concrete failures and `source: unavailable`, continue with the primary review's outputs, and write no Outside Voice record.");
        expect(flat(output)).toContain("Give Claude the absolute path of the same prompt file (`OUTSIDE_VOICE_PROMPT_FILE`) and instruct it to read the file in full");
        expect(output).toContain("both consensus counts are zero");
        expect(output).toContain("300000ms");
        expect(output).not.toContain("parax-plan-review-voices.ts");
        expect(output).not.toContain("TaskOutput");
    });
    test("standalone Plan Review uses the preflight target on the Codex host", () => {
        const own = {...ctx, skillName: "plan-review", hostName: "codex"};
        expect(genPlanningVoicePreflight(own)).toContain("--host codex preflight");
        expect(genPlanningVoicePass(own, "plan-review")).toContain('--host codex run review --agent "$REVIEW_AGENT"');
    });
    test("Case preserves the later full primary review after dual review on Codex", () => {
        const own = {...ctx, skillName: "plan-case-review", hostName: "codex"};
        expect(genPlanningVoicePreflight(own)).toContain("--host codex preflight");
        const output = genPlanningVoicePass(own, "plan-case-review");
        expect(output).toContain("subsequent complete behavioral primary review");
        expect(output).toContain("do not claim that the primary review is already complete");
        expect(output).toContain("source: unavailable");
    });
    test("Case keeps complete current independent inputs and its existing dual review", () => {
        const own = {...ctx, skillName: "plan-case-review", hostName: "claude"};
        expect(flat(genPlanningVoicePreflight(own))).toContain("If `disabled`, do not probe or invoke the external reviewer. Keep the Claude subagent only");
        const output = genPlanningVoicePass(own, "plan-case-review");
        expect(flat(output)).toContain("If the blind prompt cannot be saved, report the error and go straight to step 5 with the common block.");
        expect(flat(output)).toContain("If the blind reviewer reports a prompt read error, report that error and continue to step 5.");
        expect(flat(output)).toContain("If saving or opening this prompt for input fails, report the error and keep any usable blind result.");
        expect(output).toContain("latest strict Plan revision");
        expect(output).toContain("the same saved independent CASE body in full");
        expect(output).toContain("Only if a CASE file is needed, include the same absolute path to one temporary copy in both prompts");
        expect(output).toContain("never obtain CASE from an embedded Plan node");
        expect(flat(output)).toContain("Check the happy path and any applicable boundary, failure, or invalid-input cases. Cite the plan evidence for every finding. For each finding, state what is wrong, its severity, and a concrete fix.");
        expect(output).toContain("blind and contextual outside voices");
        expect(output).toContain("complete behavioral primary review follows it");
        expect(flat(output)).toContain("only preparation observations, actual decisions, and open questions");
        expect(output).toContain("state that no outside opinion was obtained");
        expect(output).toContain("do not claim that the primary review is already complete");
        expect(output).not.toContain("The inline work is the primary review");
        expect(output).not.toContain("the primary structure, coverage");
    });
});
