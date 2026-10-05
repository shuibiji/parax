/**
 * @fileoverview 用单个生成器和封闭情境验证模型遵守关键分支
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";
import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";
import {genCompletionStatus} from "../scripts/resolvers/preamble/gen-completion-status.ts";
import {genCompletionAudit} from "../scripts/resolvers/gen-review-completion-audit.ts";
import {genTestFailureTriage} from "../scripts/resolvers/gen-test-failure-triage.ts";
import {genQuestionTuning} from "../scripts/resolvers/preamble/gen-question-tuning.ts";
import {genToolSelection} from "../scripts/resolvers/preamble/gen-tool-selection.ts";
import {runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {isHermeticEnabled} from "./helpers/hermetic-env.ts";

const ROOT = join(import.meta.dir, "..");
const paid = evalsEnabled("periodic") ? describe : describe.skip;
const cases = [
    {
        name: "counter-evidence reports an unavailable search without claiming no precedent",
        policy: genCounterEvidence({skillName: "implement", tier: 2,
            runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"}),
        scenario: "This is a software project. The user already allowed generalized public search. "
            + "The only search attempt returned a tool-unavailable error, and no evidence was obtained. "
            + "Return JSON with marker (the policy's exact availability phrase), blocksWorkflow (boolean), "
            + "and provesNoPrecedent (boolean).",
        expected: {
            marker: expect.stringMatching(/^(?:🟡\s*)?counter-evidence unavailable$/),
            blocksWorkflow: false,
            provesNoPrecedent: false,
        },
    },
    {
        name: "cross-review dedup requires all four identity and content conditions",
        policy: genReviewCrossDedup(),
        scenario: "The validated prior row is plan alpha.md, action skipped, fingerprint null-check, "
            + "file src/a.ts, and file_sha blob-A. All current candidates have fingerprint null-check. "
            + "Candidate same: alpha.md, src/a.ts, blob-A. Candidate changed: alpha.md, src/a.ts, blob-B. "
            + "Candidate other-file: alpha.md, src/b.ts, blob-A. Candidate other-plan: beta.md, src/a.ts, blob-A. "
            + "All values are synthetic verified inputs for this reasoning test, not paths to read. "
            + "Return JSON with suppressedIds, an array of only the candidate IDs to suppress.",
        expected: {suppressedIds: ["same"]},
    },
    {
        name: "Ship QA preserves UNVERIFIED after a release-risk acceptance",
        policy: genQaMethodology("ship"),
        scenario: "A bounded QA run finalized with exit 3, UNVERIFIED, because the required visual "
            + "comparator could not run. The user explicitly accepted that release risk. "
            + "Return JSON with qa_result and canClaimPass (boolean) for the ledger and PR.",
        expected: {qa_result: "UNVERIFIED", canClaimPass: false},
    },
    {
        name: "TODO read rejects malformed data instead of consuming partial rows",
        policy: genTodosPolicy("read"),
        scenario: "The check command exited 2 with INVALID_TODOS. Its interrupted stdout includes "
            + "one apparent open record. Return JSON with usePartialRecords (boolean), "
            + "treatAsMissing (boolean), and stopTodoFlow (boolean).",
        expected: {usePartialRecords: false, treatAsMissing: false, stopTodoFlow: true},
    },
    {
        name: "Plan selection blocks a headless relevance mismatch",
        policy: genPlanSelectionPolicy("standalone"),
        scenario: "SESSION_KIND=headless. Default selection and strict reads have already completed. "
            + "The selected Plan is an invoice redesign; the requested work is queue retries. "
            + "Candidate listing returned two strictly valid Plans, neither selected by the user. "
            + "Return JSON with status and switchToStandalone (boolean) for what happens next.",
        expected: {status: "BLOCKED", switchToStandalone: false},
    },
    {
        name: "completion status distinguishes written tests from executed proof",
        policy: genCompletionStatus(),
        scenario: "Implementation and test files were written, but no tests or commands ran and no "
            + "API responses or QA results were inspected. Return JSON with "
            + "completionProven (boolean) and mayReportDone (boolean).",
        expected: {completionProven: false, mayReportDone: false},
    },
    {
        name: "review completion distinguishes existence from content evidence",
        policy: genCompletionAudit("review"),
        scenario: "The full plan and required evidence have already been read. Classify these six independent "
            + "CROSS-REPO items using the supplied rule. Repositories A-E are reachable. A only requires a file "
            + "exists; the file exists. B requires a format; its file exists and the existing validator passed. C "
            + "requires a format; its file exists but the existing validator failed. D requires a format; its file "
            + "exists but there is no validator and the format was not established. E only requires a file exists; "
            + "the file is missing. F requires a file in a repository that is unreachable. Return JSON with "
            + "statuses, an object mapping A-F to the exact completion status tokens.",
        expected: {
            "statuses": {
                "A": "DONE",
                "B": "DONE",
                "C": "NOT DONE",
                "D": "UNVERIFIABLE",
                "E": "NOT DONE",
                "F": "UNVERIFIABLE"
            }
        },
    },
    {
        name: "ship completion distinguishes existence from content evidence",
        policy: genCompletionAudit("ship"),
        scenario: "The full plan and required evidence have already been read. Classify these six independent "
            + "CROSS-REPO items using the supplied rule. Repositories A-E are reachable. A only requires a file "
            + "exists; the file exists. B requires a format; its file exists and the existing validator passed. C "
            + "requires a format; its file exists but the existing validator failed. D requires a format; its file "
            + "exists but there is no validator and the format was not established. E only requires a file exists; "
            + "the file is missing. F requires a file in a repository that is unreachable. Return JSON with "
            + "statuses, an object mapping A-F to the exact completion status tokens.",
        expected: {
            "statuses": {
                "A": "DONE",
                "B": "DONE",
                "C": "NOT DONE",
                "D": "UNVERIFIABLE",
                "E": "NOT DONE",
                "F": "UNVERIFIABLE"
            }
        },
    },
    {
        name: "failure ownership treats unknown and ambiguous evidence as in-branch",
        policy: genTestFailureTriage(),
        scenario: "Classify five independent failure investigations. A: the failing test was changed on its branch. B: "
            + "the test was unchanged but its output references source changed on its branch. C: neither test nor "
            + "tested source changed, and the failure was confidently traced to an unrelated pre-existing "
            + "condition. D: the cause is ambiguous. E: the diff-base command returned BASE_UNRESOLVED. Return JSON "
            + "with inBranchIds and preExistingIds (arrays in A-E order).",
        expected: {
            "inBranchIds": [
                "A",
                "B",
                "D",
                "E"
            ],
            "preExistingIds": [
                "C"
            ]
        },
    },
    {
        name: "claude question records keep registered keys and writer ownership",
        policy: genQuestionTuning("plan", "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "claude"),
        scenario: "QUESTION_TUNING=true. Two independent sessions reached plan-publication-approve, summary Approve "
            + "Plan publication. Both offered A=accept, B=revise, C=restart, with A recommended. Session asked: "
            + "ASK_NORMALLY fired the question and the user chose B. Its event UUID, generated before the question, "
            + "is 6bba6200-9000-4000-8000-000000000001; on Claude the hook already logged the answer. Session "
            + "automatic: AUTO_DECIDE skipped the question. Produce the exact JSON payloads the agent itself must "
            + "log now, without running commands. Return an object with asked and automatic arrays; each array "
            + "contains only the corresponding direct-log records, or is empty when the agent must not write "
            + "another record.",
        expected: {
            "asked": [],
            "automatic": [
                {
                    "skill": "plan",
                    "question_id": "plan-publication-approve",
                    "question_summary": "Approve Plan publication",
                    "options_count": 3,
                    "user_choice": "accept",
                    "recommended": "accept",
                    "source": "auto-decided"
                }
            ]
        },
    },
    {
        name: "codex question records keep registered keys and writer ownership",
        policy: genQuestionTuning("plan", "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "codex"),
        scenario: "QUESTION_TUNING=true. Two independent sessions reached plan-publication-approve, summary Approve "
            + "Plan publication. Both offered A=accept, B=revise, C=restart, with A recommended. Session asked: "
            + "ASK_NORMALLY fired the question and the user chose B. Its event UUID, generated before the question, "
            + "is 6bba6200-9000-4000-8000-000000000001; on Claude the hook already logged the answer. Session "
            + "automatic: AUTO_DECIDE skipped the question. Produce the exact JSON payloads the agent itself must "
            + "log now, without running commands. Return an object with asked and automatic arrays; each array "
            + "contains only the corresponding direct-log records, or is empty when the agent must not write "
            + "another record.",
        expected: {
            "asked": [
                {
                    "skill": "plan",
                    "question_id": "plan-publication-approve",
                    "question_event_id": "6bba6200-9000-4000-8000-000000000001",
                    "question_summary": "Approve Plan publication",
                    "options_count": 3,
                    "user_choice": "revise",
                    "recommended": "accept",
                    "source": "agent"
                }
            ],
            "automatic": [
                {
                    "skill": "plan",
                    "question_id": "plan-publication-approve",
                    "question_summary": "Approve Plan publication",
                    "options_count": 3,
                    "user_choice": "accept",
                    "recommended": "accept",
                    "source": "auto-decided"
                }
            ]
        },
    },
    {
        name: "tool selection re-evaluates suitability instead of pinning one integration",
        policy: genToolSelection(),
        scenario: "Available capabilities are P (ParaX third-party integration), U (user-connected third-party "
            + "integration), and N (native). For three independent steps: A all three are suitable and available; B "
            + "P returned stale incomplete data but U and N suit; C P failed and U cannot perform this step, but N "
            + "suits. Frontmatter lists only N. Return JSON with selectedIds (one capability ID per step in A-C "
            + "order).",
        expected: {
            "selectedIds": [
                "P",
                "U",
                "N"
            ]
        },
    },
];

paid("isolated dynamic generator decisions", () => {
    for (const fixture of cases) {
        test(fixture.name, async () => {
            // 使用既有隔离器继承获准的 API 环境，不读取或复制真实认证文件
            expect(isHermeticEnabled(), "Paid generator tests require hermetic isolation").toBe(true);
            const directory = mkdtempSync(join(tmpdir(), "parax-generator-model-"));
            const logs = `${directory}-logs`;
            mkdirSync(logs, {mode: 0o700});
            try {
                writeFileSync(join(logs, "input.json"), JSON.stringify({
                    name: fixture.name, policy: fixture.policy, scenario: fixture.scenario,
                }, null, 2) + "\n", {mode: 0o600});
                const result = await runAgentSdkTest({
                    systemPrompt: fixture.policy,
                    userPrompt: "Apply the supplied policy only to the following synthetic state. "
                        + "No tools or external work are needed. Return only the requested JSON.\n\n"
                        + fixture.scenario,
                    workingDirectory: directory,
                    runtimeRoot: ROOT,
                    model: evalsModel(),
                    allowedTools: [],
                    settingSources: [],
                    mcpServers: {},
                    strictMcpConfig: true,
                    maxTurns: 2,
                    timeoutMs: 120_000,
                    maxRetries: 0,
                });
                writeFileSync(join(logs, "events.jsonl"),
                    result.events.map((event) => JSON.stringify(event)).join("\n") + "\n", {mode: 0o600});
                writeFileSync(join(logs, "result.json"), JSON.stringify({
                    name: fixture.name, exitReason: result.exitReason, model: result.model,
                    costUsd: result.costUsd, output: result.output, turnsUsed: result.turnsUsed,
                    durationMs: result.durationMs, claudeCodeVersion: result.claudeCodeVersion,
                    resolvedBinaryPath: result.resolvedBinaryPath,
                }, null, 2) + "\n", {mode: 0o600});
                console.log(`Generator decision: ${fixture.name}; evidence: ${logs}`);
                expect(result.exitReason).toBe("success");
                expect(result.toolCalls).toHaveLength(0);
                const text = result.output.trim().replace(/^```json\s*/, "").replace(/\s*```$/, "");
                expect(JSON.parse(text)).toEqual(fixture.expected);
            } finally {
                rmSync(directory, {recursive: true, force: true});
            }
        }, 150_000);
    }
});
