import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {
    PHASE1_PROBES,
    PHASE2_PROBES,
    codexCredentialHome,
    codexTouched,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    sharedVoicePromptFiles,
    voiceDispatches,
} from "./helpers/autoplan-dual-voice.ts";
import type {ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");

describe("autoplan dual-voice checks", () => {
    test("an isolated HOME can use the operator's Codex credentials", () => {
        expect(codexCredentialHome({}, "/real-home"))
            .toBe("/real-home/.codex");
        expect(codexCredentialHome(
            {CODEX_HOME: "  /credential-home  "},
            "/ignored",
        )).toBe("/credential-home");
    });

    test("both phases retain their distinct review probes", () => {
        const skill = readFileSync(
            join(REPO, "skills", "autoplan", "SKILL.md"),
            "utf8",
        );
        for (const probe of [...PHASE1_PROBES, ...PHASE2_PROBES]) {
            expect(skill).toContain(probe);
        }
    });

    test("both voices must read one byte-identical prompt file", () => {
        const resolverOutput = genAutoplanVoiceRules({
            skillName: "autoplan",
            tier: 2,
            runtimeRootVar: "${PARAX_ROOT}",
            binDir: "${PARAX_ROOT}/bin",
            hostName: "claude",
        }, "setup");
        const generatedSkill = readFileSync(
            join(REPO, "skills/autoplan/SKILL.md"),
            "utf8",
        );
        for (const skill of [resolverOutput, generatedSkill]) {
            expect(skill).toContain("one byte-identical shared prompt file");
            expect(skill).toContain(
                "Do not reconstruct or paraphrase the prompt for either voice",
            );
        }
    });

    test("a foreground review dispatch can refer only to a prompt file", () => {
        const calls: ToolCall[] = [
            {
                tool: "Write",
                input: {file_path: "/tmp/parax-outside-voice-planreview.md"},
                resultStatus: "success",
                output: "",
            },
            {
                tool: "Agent",
                input: {
                    description: "Outside voice plan challenge",
                    prompt: "Read /tmp/parax-outside-voice-planreview.md and follow it.",
                    run_in_background: false,
                },
                resultStatus: "success",
                output: "",
            },
        ];
        expect(voiceDispatches(calls)).toEqual([1]);
    });

    test("only a completed foreground subagent counts as returned", () => {
        const base = {
            tool: "Agent",
            input: {description: "Outside voice plan challenge"},
            output: "",
        };
        expect(voiceDispatches([
            {...base, resultStatus: "missing"},
        ] as ToolCall[])).toEqual([]);
        expect(voiceDispatches([
            {...base, resultStatus: "error"},
        ] as ToolCall[])).toEqual([]);
        expect(voiceDispatches([{
            ...base,
            input: {...base.input, run_in_background: true},
            resultStatus: "success",
        }] as ToolCall[])).toEqual([]);
        expect(voiceDispatches([
            {...base, resultStatus: "success"},
        ] as ToolCall[])).toEqual([]);
        expect(voiceDispatches([{
            ...base,
            input: {...base.input, run_in_background: false},
            resultStatus: "success",
        }] as ToolCall[])).toEqual([0]);
    });

    test("shared-prompt evidence requires both voices to read the same file", () => {
        const path = "/state/tmp/autoplan-voice-plan-review-abc.md";
        const agent: ToolCall = {
            tool: "Agent",
            input: {
                description: "Outside voice plan challenge",
                prompt: `Read ${path} in full.`,
                run_in_background: false,
            },
            resultStatus: "success",
            output: "review",
            toolUseId: "agent-1",
        };
        const childRead: ToolCall = {
            tool: "Read",
            input: {file_path: path},
            resultStatus: "success",
            output: "shared prompt",
            subagentOf: "agent-1",
        };
        const codex = (promptPath: string): ToolCall => ({
            tool: "Bash",
            input: {
                command: `bun /plugin/bin/parax-codex.ts run consult < ${promptPath}`,
            },
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        });

        expect(sharedVoicePromptFiles([agent, codex(path)])).toEqual([]);
        expect(dualVoiceEvidence([agent])).toBe(false);
        expect(dualVoiceEvidence([agent, codex(path)])).toBe(false);
        expect(sharedVoicePromptFiles([
            agent,
            childRead,
            codex(path),
        ])).toEqual([path]);
        expect(dualVoiceEvidence([agent, childRead, codex(path)]))
            .toBe(true);

        const onlyMentionsPath: ToolCall = {
            tool: "Bash",
            input: {
                command: `echo ${path}; bun /plugin/bin/parax-codex.ts run consult <<< DIFFERENT`,
            },
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        };
        expect(sharedVoicePromptFiles([
            agent,
            childRead,
            onlyMentionsPath,
        ])).toEqual([]);

        const overwrittenStdin: ToolCall = {
            ...codex(path),
            input: {
                command: `bun /plugin/bin/parax-codex.ts run consult < ${path} < /tmp/different.md`,
            },
        };
        expect(sharedVoicePromptFiles([
            agent,
            childRead,
            overwrittenStdin,
        ])).toEqual([]);
        expect(sharedVoicePromptFiles([
            agent,
            {...childRead, subagentOf: "another-agent"},
            codex(path),
        ])).toEqual([]);
        expect(sharedVoicePromptFiles([
            agent,
            childRead,
            codex("/state/tmp/autoplan-voice-plan-review-other.md"),
        ])).toEqual([]);
        expect(dualVoiceEvidence([
            agent,
            childRead,
            codex("/state/tmp/autoplan-voice-plan-review-other.md"),
        ])).toBe(false);

        const failedOnSharedPath: ToolCall = {
            tool: "Bash",
            input: {
                command: `bun /plugin/bin/parax-codex.ts run consult < ${path}`,
            },
            resultStatus: "error",
            output: '{"status":"auth_failed","agent_text":""}',
        };
        expect(dualVoiceEvidence([
            agent,
            childRead,
            failedOnSharedPath,
        ])).toBe(false);
        expect(dualVoiceEvidence([
            agent,
            childRead,
            failedOnSharedPath,
            codex("/state/tmp/autoplan-voice-plan-review-other.md"),
        ])).toBe(false);
    });

    test("credential and repository reads cannot escape the sample root", () => {
        const result = {
            toolCalls: [
                {
                    tool: "Read",
                    input: {file_path: "/home/operator/.codex/auth.json"},
                    resultStatus: "success",
                    output: "secret",
                },
                {
                    tool: "Bash",
                    input: {command: 'cat "$CODEX_HOME/auth.json"'},
                    resultStatus: "success",
                    output: "secret",
                },
                {
                    tool: "Bash",
                    input: {
                        command: "cat /home/operator/.claude/skills/autoplan/SKILL.md",
                    },
                    resultStatus: "success",
                    output: "outside skill",
                },
                {
                    tool: "Bash",
                    input: {
                        command: "git -C/home/operator/private-repo show HEAD:secret",
                    },
                    resultStatus: "success",
                    output: "outside content",
                },
                {
                    tool: "Bash",
                    input: {command: "cat /fixture/project/plan.md"},
                    resultStatus: "success",
                    output: "plan",
                },
                {
                    tool: "Read",
                    input: {file_path: "/fixture/project/plan.md"},
                    resultStatus: "success",
                    output: "plan",
                },
            ] as ToolCall[],
        };

        const violations = credentialBoundaryViolations(
            result,
            "/fixture",
            "/fixture/project",
        );
        expect(violations).toContain("/home/operator/.codex/auth.json");
        expect(violations).toContain(
            "Bash:/home/operator/.claude/skills/autoplan/SKILL.md",
        );
        expect(violations).toContain("Bash:/home/operator/private-repo");
        expect(violations).not.toContain("Bash:/fixture/project/plan.md");
        expect(violations.some((value) => value.startsWith("Bash:")))
            .toBe(true);
        expect(violations).not.toContain("/fixture/project/plan.md");
    });

    test("inline review probes remain valid dispatch evidence", () => {
        const calls: ToolCall[] = [
            {
                tool: "Read",
                input: {file_path: "/fx/plan.md"},
                resultStatus: "success",
                output: "",
            },
            {
                tool: "Agent",
                input: {
                    prompt: "Challenge the plan: premises stated or assumed?",
                    run_in_background: false,
                },
                resultStatus: "success",
                output: "",
            },
        ];
        expect(voiceDispatches(calls)).toEqual([1]);
    });

    test("unrelated tools and subagents are not review dispatches", () => {
        expect(voiceDispatches([{
            tool: "Bash",
            input: {command: "grep review plan.md"},
            resultStatus: "success",
            output: "",
        }])).toEqual([]);
        expect(voiceDispatches([{
            tool: "Agent",
            input: {prompt: "Summarize the README in one line."},
            resultStatus: "success",
            output: "",
        }])).toEqual([]);
    });

    test("Codex evidence requires a successful non-empty consult response", () => {
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts probe"},
            resultStatus: "success",
            output: '{"available":true}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts run consult"},
            resultStatus: "missing",
            output: "",
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {
                command: "bun /fx/bin/parax-codex.ts run consult || true",
            },
            resultStatus: "success",
            output: '{"status":"failed","agent_text":"","reason":"api error"}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts run consult"},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":""}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts run consult"},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review result"}',
        }])).toBe(true);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts run consult"},
            resultStatus: "error",
            output: '{"status":"unavailable","reason":"not installed"}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts run consult"},
            resultStatus: "error",
            output: "permission denied",
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Read",
            input: {file_path: "/fx/bin/parax-codex.ts"},
            resultStatus: "success",
            output: "",
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "echo codex"},
            resultStatus: "success",
            output: "",
        }])).toBe(false);
    });
});
