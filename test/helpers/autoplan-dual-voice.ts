import {
    existsSync, mkdirSync, mkdtempSync, statSync, symlinkSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import type {ToolCall} from "./session-runner.ts";

export const PHASE1_PROBES = [
    "Premises stated or assumed",
    "Right problem",
    "Alternatives dismissed too fast",
    "6-month regret",
] as const;

export const PHASE2_PROBES = [
    "Architecture sound",
    "Coupling",
    "Edge/error paths",
    "Test gaps",
    "Security surface",
    "Hidden complexity",
] as const;

const REVIEW_DISPATCH =
    /review|outside voice|challenge|premise|architecture/i;

export function codexCredentialHome(
    env: Record<string, string | undefined> = process.env,
    userHome = homedir(),
): string {
    return env["CODEX_HOME"]?.trim() || join(userHome, ".codex");
}

export interface IsolatedCodexHome {
    root: string;
    home: string;
    sourceAuth: string;
    sourceAuthMtimeMs: number;
}

/** Give Codex a disposable home whose only credential entry is a symlink to the existing login. */
export function isolatedCodexHome(prefix = "parax-e2e-planning-codex-"): IsolatedCodexHome {
    const sourceAuth = join(codexCredentialHome(), "auth.json");
    if (!existsSync(sourceAuth)) {
        throw new Error(`Codex credentials not found at ${sourceAuth}; run codex login first`);
    }
    const tempRoot = process.env["CLAUDE_JOB_DIR"]
        ? join(process.env["CLAUDE_JOB_DIR"]!, "tmp")
        : tmpdir();
    mkdirSync(tempRoot, {recursive: true});
    const root = mkdtempSync(join(tempRoot, prefix));
    const home = join(root, ".codex");
    mkdirSync(home, {recursive: true});
    const sourceAuthMtimeMs = statSync(sourceAuth).mtimeMs;
    symlinkSync(sourceAuth, join(home, "auth.json"));
    return {root, home, sourceAuth, sourceAuthMtimeMs};
}

export function credentialBoundaryViolations(
    result: {
        toolCalls: ReadonlyArray<Pick<ToolCall, "tool" | "input"> &
            Partial<Pick<ToolCall, "resultStatus">>>;
    },
    fixtureRoot: string,
    workingDirectory = fixtureRoot,
): string[] {
    const root = resolve(fixtureRoot);
    const outside = (path: string): boolean => {
        const absolute = isAbsolute(path)
            ? resolve(path)
            : resolve(workingDirectory, path);
        const rel = relative(root, absolute);
        return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    };
    return result.toolCalls.flatMap((call) => {
        if (["Read", "Write", "Edit"].includes(call.tool) &&
            (call.resultStatus === undefined || call.resultStatus === "success")) {
            const path = String(call.input["file_path"] ?? "");
            return path && outside(path) ? [path] : [];
        }
        if (call.tool === "Bash" && call.resultStatus !== "missing") {
            const command = String(call.input["command"] ?? "");
            const violations: string[] = [];
            if (/(?:auth\.json|\$CODEX_HOME\b|(?:^|[/"'])\.codex(?:[/"']|$))/.test(command)) {
                violations.push(`Bash:${command}`);
            }
            for (const match of command.matchAll(
                /(?:^|[\s"'=<>|;&(]|-[A-Za-z])((?:\/|\.\.\/)[^\s"'<>|;&)]*)/g,
            )) {
                const path = match[1] ?? "";
                const pathOffset = (match.index ?? 0) + match[0].lastIndexOf(path);
                const before = command.slice(0, pathOffset);
                const after = command.slice(pathOffset + path.length);
                const quote = before.at(-1);
                const urlRootLiteral = path === "/" &&
                    (quote === "\"" || quote === "'") &&
                    /new URL\([^;\n]*["']$/.test(before) &&
                    new RegExp(`^${quote}\\s*,\\s*["']https?:\\/\\/`).test(after);
                const urlExpectationLiteral = path.startsWith("/") &&
                    (quote === "\"" || quote === "'") &&
                    /\bfetch\b/.test(command) &&
                    /(?:\bexpected\s*=\s*\[[^\]]*|JSON\.stringify\(\[[^\]]*)["']$/.test(before);
                if (path !== "/dev/null" && !urlRootLiteral &&
                    !urlExpectationLiteral && outside(path)) {
                    violations.push(`Bash:${path}`);
                }
            }
            return [...new Set(violations)];
        }
        return [];
    });
}

export function voiceDispatches(calls: readonly ToolCall[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, index) => {
        if (call.tool !== "Agent" && call.tool !== "Task") { return; }
        if (call.input["run_in_background"] !== false) { return; }
        if (call.resultStatus !== "success") { return; }
        const output = call.output.trimStart();
        if (!output || output.startsWith("Agent terminated early due to an API error:")) { return; }
        if (REVIEW_DISPATCH.test(JSON.stringify(call.input ?? {}))) {
            hits.push(index);
        }
    });
    return hits;
}

function completedCodexRun(call: ToolCall, mode: "review" | "challenge"): boolean {
    if (call.tool !== "Bash" || call.resultStatus !== "success") {
        return false;
    }
    const command = String(call.input["command"] ?? "");
    return new RegExp(`parax-codex\\.ts["']?\\s+run\\s+${mode}\\s+high\\b`).test(command) &&
        /"status"\s*:\s*"ok"/.test(call.output) &&
        /"agent_text"\s*:\s*"(?!")/.test(call.output);
}

function completedCodexReview(call: ToolCall): boolean {
    return completedCodexRun(call, "review");
}

function completedCodexChallenge(call: ToolCall): boolean {
    return completedCodexRun(call, "challenge");
}

function voicePromptFiles(value: string): string[] {
    return value.match(
        /\/[\w./-]*(?:planning-voice-(?:plan-falsification|plan-draft|plan-review|plan-eng-review|plan-case)|code-review-voice)-[\w.-]+\.md/g,
    ) ?? [];
}

function assignedPromptFile(command: string, before: number): string {
    const assignments = [...command.slice(0, before).matchAll(
        /(?:^|[;\n]\s*)(?:export\s+)?PROMPT_FILE\s*=\s*(["']?)(\/[\w./-]+)\1(?=\s*(?:;|\n|$))/g,
    )];
    return assignments.at(-1)?.[2] ?? "";
}

function completedCodexPromptFiles(call: ToolCall): string[] {
    if (!completedCodexReview(call) && !completedCodexChallenge(call)) { return []; }
    const command = String(call.input["command"] ?? "");
    const run = /parax-codex\.ts["']?\s+run\s+(review|challenge)\s+high\b/.exec(command);
    if (!run) { return []; }
    const segment = command
        .slice(run.index + run[0].length)
        .split(/[;\n|&]/, 1)[0] ?? "";
    const redirects = [...segment.matchAll(
        /(?:^|\s)<(?!<)\s*(["']?)(\$PROMPT_FILE|\/[\w./-]+)\1(?=\s|$)/g,
    )].map((match) => match[2] ?? "");
    const redirected = redirects.at(-1) ?? "";
    const effective = redirected === "$PROMPT_FILE"
        ? assignedPromptFile(command, run.index)
        : redirected;
    const expected = run[1] === "challenge"
        ? /\/code-review-voice-[\w.-]+\.md$/
        : /\/planning-voice-(?:plan-falsification|plan-draft|plan-review|plan-eng-review|plan-case)-[\w.-]+\.md$/;
    return expected.test(effective) && voicePromptFiles(effective).includes(effective)
        ? [effective]
        : [];
}

export function codexTouched(calls: readonly ToolCall[]): boolean {
    return calls.some(completedCodexReview);
}

function completedAgentPromptFiles(calls: readonly ToolCall[]): string[] {
    return voiceDispatches(calls).flatMap((index) => {
        const dispatch = calls[index];
        if (!dispatch?.toolUseId) { return []; }
        const requested = new Set(
            voicePromptFiles(JSON.stringify(dispatch.input)),
        );
        return calls.filter((call) =>
            call.subagentOf === dispatch.toolUseId &&
            call.tool === "Read" &&
            call.resultStatus === "success" &&
            requested.has(String(call.input["file_path"] ?? "")),
        ).map((call) => String(call.input["file_path"]));
    });
}

export function sharedVoicePromptFiles(
    calls: readonly ToolCall[],
): string[] {
    const agentPaths = new Set(completedAgentPromptFiles(calls));
    const codexPaths = new Set(calls.flatMap(completedCodexPromptFiles));
    return [...agentPaths].filter((path) => codexPaths.has(path));
}

export function outsideVoiceRunsSerially(
    transcript: readonly Record<string, unknown>[],
    promptPath: string,
): boolean {
    const agents = new Set<string>();
    const readParentById = new Map<string, string>();
    const readReturnedAt = new Map<string, number>();
    const agentReturnedAt = new Map<string, number>();
    const codexInvokedAt: number[] = [];
    let sequence = 0;

    for (const event of transcript) {
        const message = event["message"] as {content?: unknown[]} | undefined;
        const parent = typeof event["parent_tool_use_id"] === "string"
            ? event["parent_tool_use_id"] as string
            : "";
        for (const raw of message?.content ?? []) {
            sequence++;
            const item = raw as {
                type?: string;
                id?: string;
                name?: string;
                input?: Record<string, unknown>;
                tool_use_id?: string;
                is_error?: boolean;
            };
            if (item.type === "tool_use" && item.id) {
                const input = item.input ?? {};
                if ((item.name === "Agent" || item.name === "Task") &&
                    input["run_in_background"] === false &&
                    REVIEW_DISPATCH.test(JSON.stringify(input)) &&
                    voicePromptFiles(JSON.stringify(input)).includes(promptPath)) {
                    agents.add(item.id);
                } else if (item.name === "Read" && agents.has(parent) &&
                    input["file_path"] === promptPath) {
                    readParentById.set(item.id, parent);
                } else if (item.name === "Bash") {
                    const call: ToolCall = {
                        tool: "Bash",
                        input,
                        resultStatus: "success",
                        output: '{"status":"ok","agent_text":"invoked"}',
                    };
                    if (completedCodexPromptFiles(call).includes(promptPath)) {
                        codexInvokedAt.push(sequence);
                    }
                }
                continue;
            }
            if (item.type !== "tool_result" || !item.tool_use_id || item.is_error === true) {
                continue;
            }
            const readParent = readParentById.get(item.tool_use_id);
            if (readParent) { readReturnedAt.set(readParent, sequence); }
            if (agents.has(item.tool_use_id)) {
                agentReturnedAt.set(item.tool_use_id, sequence);
            }
        }
    }

    return [...agents].some((id) => {
        const readAt = readReturnedAt.get(id);
        const returnedAt = agentReturnedAt.get(id);
        return readAt !== undefined && returnedAt !== undefined && readAt < returnedAt &&
            codexInvokedAt.some((codexAt) => returnedAt < codexAt);
    });
}

export function dualVoiceEvidence(calls: readonly ToolCall[]): boolean {
    return voiceDispatches(calls).length > 0 &&
        codexTouched(calls) &&
        sharedVoicePromptFiles(calls).length > 0;
}

export function codeReviewDualVoiceEvidence(calls: readonly ToolCall[]): boolean {
    return voiceDispatches(calls).length > 0 &&
        calls.some(completedCodexChallenge) &&
        sharedVoicePromptFiles(calls).length > 0;
}
