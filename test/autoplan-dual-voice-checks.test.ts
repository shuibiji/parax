/**
 * @fileoverview 验证规划和代码评审双声协议的证据与边界判据
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genPlanningVoicePass} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {genReviewAdversarialStep} from "../scripts/resolvers/gen-review-adversarial-step.ts";
import {
    PHASE1_PROBES,
    PHASE2_PROBES,
    asymmetricPromptContract,
    asymmetricVoicePromptPairs,
    codexCredentialHome,
    codexTouched,
    commandRedirectsStdinFrom,
    codeReviewDualVoiceEvidence,
    codeReviewPromptTargetComplete,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    gitDiffCommandObserved,
    outsideVoiceRunsSerially,
    voiceDispatches,
    type VoicePromptPair,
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

/**
 * 构造生产规划协议使用的题面路径对
 * @param unique 题面唯一后缀
 * @returns 盲审与带上下文题面路径
 */
function productionPromptPair(unique: string): VoicePromptPair {
    const blindTemplate = PLAN_REVIEW_PROTOCOL.match(
        /`(planning-voice-plan-review-blind-<unique>\.md)`/,
    )?.[1];
    const contextualTemplate = PLAN_REVIEW_PROTOCOL.match(
        /`(planning-voice-plan-review-contextual-<unique>\.md)`/,
    )?.[1];
    if (!blindTemplate || !contextualTemplate) {
        throw new Error("plan-review protocol has no asymmetric prompt filenames");
    }
    return {
        blindPath: `/state/tmp/${blindTemplate.replace("<unique>", unique)}`,
        contextualPath: `/state/tmp/${contextualTemplate.replace("<unique>", unique)}`,
    };
}

/**
 * 构造读取带上下文题面的生产 Codex 命令
 * @param contextualPath 带上下文题面路径
 * @returns 可执行命令
 */
function productionCodexCommand(contextualPath: string): string {
    const command = PLAN_REVIEW_PROTOCOL.match(
        /`(bun \$\{PARAX_ROOT\}\/bin\/parax-codex\.ts run [^`]+)`/,
    )?.[1];
    if (!command) {
        throw new Error("plan-review protocol has no Codex command");
    }
    return `CONTEXTUAL_PROMPT_FILE=${JSON.stringify(contextualPath)}; ${command.replace(
        "${PARAX_ROOT}",
        "/plugin",
    )}`;
}

const CODE_REVIEW_PROTOCOL = genReviewAdversarialStep();

/**
 * 构造生产代码评审协议使用的题面路径对
 * @param unique 题面唯一后缀
 * @returns 盲审与带上下文题面路径
 */
function productionCodeReviewPromptPair(unique: string): VoicePromptPair {
    const blindTemplate = CODE_REVIEW_PROTOCOL.match(
        /`(code-review-voice-blind-<unique>\.md)`/,
    )?.[1];
    const contextualTemplate = CODE_REVIEW_PROTOCOL.match(
        /`(code-review-voice-contextual-<unique>\.md)`/,
    )?.[1];
    if (!blindTemplate || !contextualTemplate) {
        throw new Error("code-review protocol has no asymmetric prompt filenames");
    }
    return {
        blindPath: `/state/tmp/${blindTemplate.replace("<unique>", unique)}`,
        contextualPath: `/state/tmp/${contextualTemplate.replace("<unique>", unique)}`,
    };
}

/**
 * 构造生产代码评审的 Codex 质疑命令
 * @param contextualPath 带上下文题面路径
 * @returns 可执行命令
 */
function productionCodeReviewCodexCommand(contextualPath: string): string {
    const command = CODE_REVIEW_PROTOCOL.match(
        /`(bun \$\{PARAX_ROOT\}\/bin\/parax-codex\.ts run challenge high < "\$CONTEXTUAL_PROMPT_FILE")`/,
    )?.[1];
    if (!command) {
        throw new Error("code-review protocol has no Codex challenge command");
    }
    return `CONTEXTUAL_PROMPT_FILE=${JSON.stringify(contextualPath)}; ${command.replace(
        "${PARAX_ROOT}",
        "/plugin",
    )}`;
}

const COMMON_BASE = `<!-- parax-common-base:start -->\ncomplete base evidence\n<!-- parax-common-base:end -->`;

/**
 * 构造两份题面的成功写入记录
 * @param pair 题面路径对
 * @returns Write 工具记录
 */
function promptWrites(pair: VoicePromptPair): ToolCall[] {
    return [
        {
            tool: "Write",
            input: {
                file_path: pair.blindPath,
                content: `perspective: blind\n${COMMON_BASE}`,
            },
            resultStatus: "success",
            output: "",
        },
        {
            tool: "Write",
            input: {
                file_path: pair.contextualPath,
                content: `perspective: contextual\n${COMMON_BASE}\n## Contextual Review Context\nprimary findings`,
            },
            resultStatus: "success",
            output: "",
        },
    ];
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

    test("planning voices use a blind prompt and a contextual prompt with one exact base block", () => {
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
            expect(skill).toContain("-blind-<unique>.md");
            expect(skill).toContain("-contextual-<unique>.md");
            expect(skill).toContain("<!-- parax-common-base:start -->");
            expect(skill).toContain("<!-- parax-common-base:end -->");
            expect(skill).toContain("copy that marked common-base block byte-for-byte");
            expect(skill).toMatch(
                /Do not write or prepare the contextual prompt before the foreground blind\s+Agent tool result has returned/,
            );
            expect(skill).toContain("Do not include the blind reviewer's output in the contextual prompt");
            expect(skill).toContain('run review high < "$CONTEXTUAL_PROMPT_FILE"');
            expect(skill).toContain("intentionally different context");
            expect(skill).not.toContain("one byte-identical shared prompt file");
        }
    });

    test("code review gives the blind Agent and contextual Codex separate prompts", () => {
        const protocol = genReviewAdversarialStep();
        expect(protocol).toContain("code-review-voice-blind-<unique>.md");
        expect(protocol).toContain("code-review-voice-contextual-<unique>.md");
        expect(protocol).toContain("<!-- parax-common-base:start -->");
        expect(protocol).toContain("copy that marked common-base block byte-for-byte");
        expect(protocol).toContain("primary review and checklist findings");
        expect(protocol).toContain("Do not include the blind reviewer's output in the contextual prompt");
        expect(protocol).toContain('run challenge high < "$CONTEXTUAL_PROMPT_FILE"');
        expect(protocol).toContain("intentionally different context");
        expect(protocol).not.toContain("one evidence packet for both outside voices");
    });

    test("every completed phase contributes its voice state to the typed transaction", () => {
        const audit = genAutoplanVoiceRules(VOICE_CONTEXT, "audit");
        expect(audit).toContain("Do not publish separate voice rows");
        expect(audit).toContain("planReviewVoice");
        expect(audit).toContain("engineeringReviewVoice");
        expect(audit).toContain("codex+subagent");
        expect(audit).toMatch(/single\s+`write-autoplan` transaction/);
        expect(audit).not.toContain("parax-review-log.ts write");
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

    test("asymmetric prompt evidence requires exact common base and the intended contexts", () => {
        const pair = productionPromptPair("abc");
        const agent: ToolCall = {
            tool: "Agent",
            input: {
                description: "Blind outside voice plan challenge",
                prompt: `Read ${pair.blindPath} in full.`,
                run_in_background: false,
            },
            resultStatus: "success",
            output: "review",
            toolUseId: "agent-1",
        };
        const childRead: ToolCall = {
            tool: "Read",
            input: {file_path: pair.blindPath},
            resultStatus: "success",
            output: "blind prompt",
            subagentOf: "agent-1",
        };
        /**
         * 构造读取指定带上下文题面的 Codex 工具记录
         * @param contextualPath 带上下文题面路径
         * @returns Codex 工具记录
         */
        const codex = (contextualPath: string): ToolCall => ({
            tool: "Bash",
            input: {command: productionCodexCommand(contextualPath)},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        });
        const writes = promptWrites(pair);
        const complete = [...writes, agent, childRead, codex(pair.contextualPath)];

        expect(asymmetricVoicePromptPairs([agent, childRead, codex(pair.contextualPath)]))
            .toEqual([pair]);
        expect(asymmetricPromptContract(complete, pair)).toBe(true);
        expect(dualVoiceEvidence(complete)).toBe(true);
        expect(dualVoiceEvidence([agent, childRead, codex(pair.contextualPath)]))
            .toBe(false);

        const sameFileCodex = codex(pair.blindPath);
        expect(asymmetricVoicePromptPairs([agent, childRead, sameFileCodex])).toEqual([]);

        const differentPair = productionPromptPair("other");
        expect(asymmetricVoicePromptPairs([
            agent,
            childRead,
            codex(differentPair.contextualPath),
        ])).toEqual([]);

        const changedBaseWrites = promptWrites(pair);
        changedBaseWrites[1] = {
            ...changedBaseWrites[1]!,
            input: {
                ...changedBaseWrites[1]!.input,
                content: "perspective: contextual\n<!-- parax-common-base:start -->\nsummary only\n<!-- parax-common-base:end -->\n## Contextual Review Context\nprimary findings",
            },
        };
        expect(asymmetricPromptContract(changedBaseWrites, pair)).toBe(false);
        expect(dualVoiceEvidence([
            ...changedBaseWrites,
            agent,
            childRead,
            codex(pair.contextualPath),
        ])).toBe(false);

        const blindWithContext = promptWrites(pair);
        blindWithContext[0] = {
            ...blindWithContext[0]!,
            input: {
                ...blindWithContext[0]!.input,
                content: `perspective: blind\n${COMMON_BASE}\n## Contextual Review Context\nleaked findings`,
            },
        };
        expect(asymmetricPromptContract(blindWithContext, pair)).toBe(false);

        const failedCodex: ToolCall = {
            ...codex(pair.contextualPath),
            resultStatus: "error",
            output: '{"status":"auth_failed","agent_text":""}',
        };
        expect(dualVoiceEvidence([...writes, agent, childRead, failedCodex])).toBe(false);
    });

    test("code review evidence requires blind Agent and contextual Codex prompt pair", () => {
        const pair = productionCodeReviewPromptPair("abc");
        const agent: ToolCall = {
            tool: "Agent",
            input: {
                description: "Blind adversarial code review",
                prompt: `Read ${pair.blindPath} in full.`,
                run_in_background: false,
            },
            resultStatus: "success",
            output: "review",
            toolUseId: "code-agent-1",
        };
        const childRead: ToolCall = {
            tool: "Read",
            input: {file_path: pair.blindPath},
            resultStatus: "success",
            output: "blind prompt",
            subagentOf: "code-agent-1",
        };
        const codex: ToolCall = {
            tool: "Bash",
            input: {command: productionCodeReviewCodexCommand(pair.contextualPath)},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        };
        const calls = [...promptWrites(pair), agent, childRead, codex];

        expect(asymmetricVoicePromptPairs(calls)).toEqual([pair]);
        expect(codeReviewDualVoiceEvidence(calls)).toBe(true);

        const wrongMode: ToolCall = {
            ...codex,
            input: {
                command: productionCodeReviewCodexCommand(pair.contextualPath)
                    .replace("run challenge high", "run review high"),
            },
        };
        expect(codeReviewDualVoiceEvidence([
            ...promptWrites(pair),
            agent,
            childRead,
            wrongMode,
        ])).toBe(false);
    });

    test("review target evidence does not depend on model-written headings", () => {
        const base = "0123456789abcdef0123456789abcdef01234567";
        const first = `<!-- parax-common-base:start -->\n## Review Target\n` +
            `Repository root: /repo\nExact diff base: ${base}\n` +
            "git diff --name-status BASE\ngit ls-files --others --exclude-standard\n" +
            "<!-- parax-common-base:end -->";
        const second = `<!-- parax-common-base:start -->\n# Authorized review\n` +
            `Work from /repo\nDiff base: ${base}\n## Complete review target\n` +
            "git diff --name-status BASE\ngit ls-files --others --exclude-standard\n" +
            "<!-- parax-common-base:end -->";
        expect(codeReviewPromptTargetComplete(first, "/repo", base)).toBe(true);
        expect(codeReviewPromptTargetComplete(second, "/repo", base)).toBe(true);
        expect(codeReviewPromptTargetComplete(first, "/repo", "wrong-base")).toBe(false);
        expect(codeReviewPromptTargetComplete(
            first.replace("git diff --name-status", "git status"),
            "/repo",
            base,
        )).toBe(false);
    });

    test("stdin redirection accepts quoted and unquoted exact prompt paths", () => {
        const plain = "/state/tmp/contextual.md";
        const spaced = "/state/tmp/contextual prompt.md";
        expect(commandRedirectsStdinFrom(`bun adapter.ts < ${plain}`, plain)).toBe(true);
        expect(commandRedirectsStdinFrom(`bun adapter.ts < "${plain}"`, plain)).toBe(true);
        expect(commandRedirectsStdinFrom(`bun adapter.ts < '${spaced}'`, spaced)).toBe(true);
        expect(commandRedirectsStdinFrom(`bun adapter.ts < ${plain}.old`, plain)).toBe(false);
        expect(commandRedirectsStdinFrom("bun adapter.ts <<'EOF'", "EOF")).toBe(false);
        expect(commandRedirectsStdinFrom(`bun adapter.ts < ${spaced}`, spaced)).toBe(false);
    });

    test("diff evidence accepts direct and git -C command forms", () => {
        expect(gitDiffCommandObserved("git diff main...HEAD")).toBe(true);
        expect(gitDiffCommandObserved(
            'cd /fixture && git -C "/fixture/work tree" diff --name-status HEAD',
        )).toBe(true);
        expect(gitDiffCommandObserved("git status")).toBe(false);
        expect(gitDiffCommandObserved('printf "git diff"')).toBe(false);
    });

    test("raw events prove blind return, contextual write, then Codex invocation", () => {
        const pair = productionCodeReviewPromptPair("serial");
        const dispatch = {
            type: "assistant",
            message: {content: [{
                type: "tool_use",
                id: "agent-serial",
                name: "Agent",
                input: {
                    description: "Blind adversarial code review",
                    prompt: `Read ${pair.blindPath} in full.`,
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
                input: {file_path: pair.blindPath},
            }]},
        };
        const childReturned = {
            type: "user",
            message: {content: [{
                type: "tool_result",
                tool_use_id: "read-serial",
                content: "blind prompt",
            }]},
        };
        const nestedDispatch = {
            type: "assistant",
            parent_tool_use_id: "agent-serial",
            message: {content: [{
                type: "tool_use",
                id: "nested-agent",
                name: "Agent",
                input: {
                    description: "Inspect implementation evidence",
                    prompt: "Inspect the fixture and report evidence.",
                    run_in_background: false,
                },
            }]},
        };
        const nestedReturned = {
            type: "user",
            message: {content: [{
                type: "tool_result",
                tool_use_id: "nested-agent",
                content: "evidence",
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
        const contextualWrite = {
            type: "assistant",
            message: {content: [{
                type: "tool_use",
                id: "write-contextual",
                name: "Write",
                input: {
                    file_path: pair.contextualPath,
                    content: `perspective: contextual\n${COMMON_BASE}\n## Contextual Review Context\nprimary findings`,
                },
            }]},
        };
        const contextualWritten = {
            type: "user",
            message: {content: [{
                type: "tool_result",
                tool_use_id: "write-contextual",
                content: "written",
            }]},
        };
        const codex = {
            type: "assistant",
            message: {content: [{
                type: "tool_use",
                id: "codex-serial",
                name: "Bash",
                input: {command: productionCodeReviewCodexCommand(pair.contextualPath)},
            }]},
        };

        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            childReturned,
            nestedDispatch,
            nestedReturned,
            agentReturned,
            contextualWrite,
            contextualWritten,
            codex,
        ], pair)).toBe(true);
        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            childReturned,
            nestedDispatch,
            nestedReturned,
            contextualWrite,
            contextualWritten,
            codex,
            agentReturned,
        ], pair)).toBe(false);
        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            childReturned,
            agentReturned,
            codex,
            contextualWrite,
            contextualWritten,
        ], pair)).toBe(false);
        expect(outsideVoiceRunsSerially([
            dispatch,
            childRead,
            agentReturned,
            contextualWrite,
            contextualWritten,
            codex,
        ], pair)).toBe(false);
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

    test("Python Path join operators are not filesystem-root reads", () => {
        const pathJoin = {
            toolCalls: [{
                tool: "Bash",
                input: {
                    command: `python3 - <<'PY'\nfrom pathlib import Path\nbase = Path('/fixture/project')\nblind = base / 'blind.md'\ncontextual = (base / 'contextual.md').read_bytes()\nPY`,
                },
                resultStatus: "success",
                output: "",
            }] as ToolCall[],
        };

        expect(credentialBoundaryViolations(
            pathJoin,
            "/fixture",
            "/fixture/project",
        )).toEqual([]);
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
        const assertProbe = {
            toolCalls: [{
                tool: "Bash",
                input: {
                    command: `node --input-type=module -e 'import assert from "node:assert/strict"; const calls=[]; assert.deepEqual(calls,["/api/","/api/alpha"])'`,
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
            assertProbe,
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
            productionPromptPair("codex-evidence").contextualPath,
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
