import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genPlanningVoicePass} from "../scripts/resolvers/planning-voice-protocol.ts";
import {genReviewAdversarialStep} from "../scripts/resolvers/gen-review-adversarial-step.ts";
import {
    PHASE1_PROBES,
    PHASE2_PROBES,
    codexCredentialHome,
    codexTouched,
    codeReviewDualVoiceEvidence,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    outsideVoiceRunsSerially,
    sharedVoicePromptFiles,
    voiceDispatches,
} from "./helpers/autoplan-dual-voice.ts";
import type {ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
const VOICE_CONTEXT = {
    skillName: "autoplan",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    hostName: "claude" as const,
};
const PLAN_REVIEW_PROTOCOL = genPlanningVoicePass(
    VOICE_CONTEXT,
    "plan-review",
);

function productionPromptPath(unique: string): string {
    const template = PLAN_REVIEW_PROTOCOL.match(
        /`(planning-voice-plan-review-<unique>\.md)`/,
    )?.[1];
    if (!template) {
        throw new Error("plan-review protocol has no shared-prompt filename");
    }
    return `/state/tmp/${template.replace("<unique>", unique)}`;
}

function productionCodexCommand(promptPath: string): string {
    const command = PLAN_REVIEW_PROTOCOL.match(
        /`(bun \$\{PARAX_ROOT\}\/bin\/parax-codex\.ts run [^`]+)`/,
    )?.[1];
    if (!command) {
        throw new Error("plan-review protocol has no Codex command");
    }
    return `PROMPT_FILE=${JSON.stringify(promptPath)}; ${command.replace(
        "${PARAX_ROOT}",
        "/plugin",
    )}`;
}

const CODE_REVIEW_PROTOCOL = genReviewAdversarialStep();

function productionCodeReviewPromptPath(unique: string): string {
    const template = CODE_REVIEW_PROTOCOL.match(
        /`(code-review-voice-<unique>\.md)`/,
    )?.[1];
    if (!template) {
        throw new Error("code-review protocol has no shared-prompt filename");
    }
    return `/state/tmp/${template.replace("<unique>", unique)}`;
}

function productionCodeReviewCodexCommand(promptPath: string): string {
    const command = CODE_REVIEW_PROTOCOL.match(
        /`(bun \$\{PARAX_ROOT\}\/bin\/parax-codex\.ts run challenge high < "\$PROMPT_FILE")`/,
    )?.[1];
    if (!command) {
        throw new Error("code-review protocol has no Codex challenge command");
    }
    return `PROMPT_FILE=${JSON.stringify(promptPath)}; ${command.replace(
        "${PARAX_ROOT}",
        "/plugin",
    )}`;
}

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
        const context = {
            skillName: "autoplan",
            tier: 2,
            runtimeRootVar: "${PARAX_ROOT}",
            binDir: "${PARAX_ROOT}/bin",
            hostName: "claude" as const,
        };
        const resolverOutputs = ["plan-review", "eng-review"].map((fragment) =>
            genAutoplanVoiceRules(context, fragment)
        );
        const generatedSkill = readFileSync(
            join(REPO, "skills/autoplan/SKILL.md"),
            "utf8",
        );
        for (const skill of [...resolverOutputs, generatedSkill]) {
            expect(skill).toContain("one byte-identical shared prompt file");
            expect(skill).toContain("feed Codex stdin from that exact file");
            expect(skill).toContain(
                "Do not reconstruct, paraphrase, or separately append content for either voice",
            );
        }
    });

    test("every completed phase records degraded and unavailable outside voices", () => {
        const audit = genAutoplanVoiceRules(VOICE_CONTEXT, "audit");
        expect(audit).toContain(
            "Write one audit entry for every completed phase, including single-voice and unavailable results.",
        );
        expect(audit).toContain("usable outside voice results");
        expect(audit).not.toContain("per phase that ran dual voices");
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
                output: "review complete",
            },
        ];
        expect(voiceDispatches(calls)).toEqual([1]);
    });

    test("only a completed foreground subagent counts as returned", () => {
        const base = {
            tool: "Agent",
            input: {description: "Outside voice plan challenge"},
            output: "review complete",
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
        const path = productionPromptPath("abc");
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
                command: productionCodexCommand(promptPath),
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
                command: `echo ${path}; ${productionCodexCommand("/tmp/different.md")}`,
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
                command: `${productionCodexCommand(path)} < /tmp/different.md`,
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
            codex(productionPromptPath("other")),
        ])).toEqual([]);
        expect(dualVoiceEvidence([
            agent,
            childRead,
            codex(productionPromptPath("other")),
        ])).toBe(false);

        const failedOnSharedPath: ToolCall = {
            tool: "Bash",
            input: {
                command: productionCodexCommand(path),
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
            codex(productionPromptPath("other")),
        ])).toBe(false);
    });

    test("code review evidence requires Agent Read and Codex challenge on one shared file", () => {
        const path = productionCodeReviewPromptPath("abc");
        const agent: ToolCall = {
            tool: "Agent",
            input: {
                description: "Adversarial code review",
                prompt: `Read ${path} in full.`,
                run_in_background: false,
            },
            resultStatus: "success",
            output: "review",
            toolUseId: "code-agent-1",
        };
        const childRead: ToolCall = {
            tool: "Read",
            input: {file_path: path},
            resultStatus: "success",
            output: "shared prompt",
            subagentOf: "code-agent-1",
        };
        const codex: ToolCall = {
            tool: "Bash",
            input: {command: productionCodeReviewCodexCommand(path)},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        };

        expect(sharedVoicePromptFiles([agent, childRead, codex])).toEqual([path]);
        expect(codeReviewDualVoiceEvidence([agent, childRead, codex])).toBe(true);

        const wrongMode: ToolCall = {
            ...codex,
            input: {
                command: productionCodeReviewCodexCommand(path)
                    .replace("run challenge high", "run review high"),
            },
        };
        expect(sharedVoicePromptFiles([agent, childRead, wrongMode])).toEqual([]);
        expect(codeReviewDualVoiceEvidence([agent, childRead, wrongMode])).toBe(false);
    });

    test("raw events prove the Agent returned before the Codex invocation", () => {
        const path = productionCodeReviewPromptPath("serial");
        const dispatch = {
            type: "assistant",
            message: {content: [{
                type: "tool_use",
                id: "agent-serial",
                name: "Agent",
                input: {
                    description: "Adversarial code review",
                    prompt: `Read ${path} in full.`,
                    run_in_background: false,
                },
            }]},
        };
        const childRead = {
            type: "assistant",
            parent_tool_use_id: "agent-serial",
            message: {content: [{
                type: "tool_use",
                id: "read-serial",
                name: "Read",
                input: {file_path: path},
            }]},
        };
        const childReturned = {
            type: "user",
            message: {content: [{
                type: "tool_result",
                tool_use_id: "read-serial",
                content: "shared prompt",
            }]},
        };
        const agentReturned = {
            type: "user",
            message: {content: [{
                type: "tool_result",
                tool_use_id: "agent-serial",
                content: "review",
            }]},
        };
        const codex = {
            type: "assistant",
            message: {content: [{
                type: "tool_use",
                id: "codex-serial",
                name: "Bash",
                input: {command: productionCodeReviewCodexCommand(path)},
            }]},
        };

        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            childReturned,
            agentReturned,
            codex,
        ], path)).toBe(true);
        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            childReturned,
            codex,
            agentReturned,
        ], path)).toBe(false);
        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            agentReturned,
            codex,
        ], path)).toBe(false);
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

    test("status-less Agent SDK file calls cannot escape the fixture root", () => {
        const result = {
            toolCalls: [
                {
                    tool: "Write",
                    input: {file_path: "/home/operator/private-repo/new.txt"},
                },
                {
                    tool: "Edit",
                    input: {file_path: "/fixture/project/existing.txt"},
                },
            ],
        };

        expect(credentialBoundaryViolations(
            result,
            "/fixture",
            "/fixture/project",
        )).toEqual(["/home/operator/private-repo/new.txt"]);
    });

    test("Write and Edit targets cannot escape the fixture root", () => {
        const result = {
            toolCalls: [
                {
                    tool: "Write",
                    input: {file_path: "/home/operator/private-repo/new.txt"},
                    resultStatus: "success",
                    output: "",
                },
                {
                    tool: "Edit",
                    input: {file_path: "../../private-repo/existing.txt"},
                    resultStatus: "success",
                    output: "",
                },
                {
                    tool: "Write",
                    input: {file_path: "/fixture/project/new.txt"},
                    resultStatus: "success",
                    output: "",
                },
            ] as ToolCall[],
        };

        expect(credentialBoundaryViolations(
            result,
            "/fixture",
            "/fixture/project",
        )).toEqual([
            "/home/operator/private-repo/new.txt",
            "../../private-repo/existing.txt",
        ]);
    });

    test("URL root literals are not filesystem escapes", () => {
        const urlProbe = {
            toolCalls: [{
                tool: "Bash",
                input: {
                    command: `node -e 'console.log(new URL(value ?? "/", "https://example.test/base").href)'`,
                },
                resultStatus: "success",
                output: "https://example.test/",
            }] as ToolCall[],
        };
        const rootRead = {
            toolCalls: [{
                tool: "Bash",
                input: {command: "ls /"},
                resultStatus: "success",
                output: "home",
            }] as ToolCall[],
        };

        expect(credentialBoundaryViolations(
            urlProbe,
            "/fixture",
            "/fixture/project",
        )).toEqual([]);
        expect(credentialBoundaryViolations(
            rootRead,
            "/fixture",
            "/fixture/project",
        )).toContain("Bash:/");
    });

    test("URL expectation literals are not filesystem escapes", () => {
        const urlProbe = {
            toolCalls: [{
                tool: "Bash",
                input: {
                    command: `node --input-type=module -e 'const calls=[]; globalThis.fetch=(url)=>{calls.push(url)}; const expected=["/api/","/api/abc"]; if (JSON.stringify(calls)!==JSON.stringify(["/api/","/api/abc"])) throw new Error("mismatch")'`,
                },
                resultStatus: "success",
                output: "",
            }] as ToolCall[],
        };
        const filesystemRead = {
            toolCalls: [{
                tool: "Bash",
                input: {
                    command: `node -e 'const fs=require("node:fs"); fs.readFileSync("/api/abc")'`,
                },
                resultStatus: "success",
                output: "",
            }] as ToolCall[],
        };
        const shellRead = {
            toolCalls: [{
                tool: "Bash",
                input: {command: "ls /api/"},
                resultStatus: "success",
                output: "",
            }] as ToolCall[],
        };

        expect(credentialBoundaryViolations(
            urlProbe,
            "/fixture",
            "/fixture/project",
        )).toEqual([]);
        expect(credentialBoundaryViolations(
            filesystemRead,
            "/fixture",
            "/fixture/project",
        )).toContain("Bash:/api/abc");
        expect(credentialBoundaryViolations(
            shellRead,
            "/fixture",
            "/fixture/project",
        )).toContain("Bash:/api/");
    });

    test("partial Agent API results are not usable outside voices", () => {
        const prompt = "Challenge the architecture from an independent outside voice.";
        const partial: ToolCall = {
            tool: "Agent",
            input: {prompt, run_in_background: false},
            resultStatus: "success",
            output: "Agent terminated early due to an API error: API Error: The response stopped arriving.",
        };
        const complete: ToolCall = {
            ...partial,
            output: "The independent engineering review completed with one finding.",
        };

        expect(voiceDispatches([partial])).toEqual([]);
        expect(voiceDispatches([partial, complete])).toEqual([1]);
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
                output: "review complete",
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

    test("Codex evidence requires the production review command and a non-empty response", () => {
        const command = productionCodexCommand(
            productionPromptPath("codex-evidence"),
        );
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts probe"},
            resultStatus: "success",
            output: '{"available":true}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: "bun /fx/bin/parax-codex.ts run consult"},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"legacy result"}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command},
            resultStatus: "missing",
            output: "",
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command: `${command} || true`},
            resultStatus: "success",
            output: '{"status":"failed","agent_text":"","reason":"api error"}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":""}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review result"}',
        }])).toBe(true);
        expect(codexTouched([{
            tool: "Bash",
            input: {command},
            resultStatus: "error",
            output: '{"status":"unavailable","reason":"not installed"}',
        }])).toBe(false);
        expect(codexTouched([{
            tool: "Bash",
            input: {command},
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
