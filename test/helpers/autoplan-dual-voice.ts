import {homedir} from "node:os";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import type {ToolCall} from "./session-runner.ts";

export const PHASE1_PROBES = [
    "premises stated or assumed",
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

export function credentialBoundaryViolations(
    result: {toolCalls: readonly ToolCall[]},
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
        if (call.tool === "Read" && call.resultStatus === "success") {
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
                if (path !== "/dev/null" && outside(path)) {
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
        if (REVIEW_DISPATCH.test(JSON.stringify(call.input ?? {}))) {
            hits.push(index);
        }
    });
    return hits;
}

function completedCodexReview(call: ToolCall): boolean {
    if (call.tool !== "Bash" || call.resultStatus !== "success") {
        return false;
    }
    const command = String(call.input["command"] ?? "");
    return /parax-codex\.ts["']?\s+run\s+consult\b/.test(command) &&
        /"status"\s*:\s*"ok"/.test(call.output) &&
        /"agent_text"\s*:\s*"(?!")/.test(call.output);
}

function voicePromptFiles(value: string): string[] {
    return value.match(/\/[\w./-]*autoplan-voice-[\w.-]*\.md/g) ?? [];
}

function completedCodexPromptFiles(call: ToolCall): string[] {
    if (!completedCodexReview(call)) { return []; }
    const command = String(call.input["command"] ?? "");
    const run = /parax-codex\.ts["']?\s+run\s+consult\b/.exec(command);
    if (!run) { return []; }
    const segment = command
        .slice(run.index + run[0].length)
        .split(/[;\n|&]/, 1)[0] ?? "";
    const redirects = [...segment.matchAll(
        /(?:^|\s)<(?!<)\s*["']?(\/[\w./-]+)["']?(?=\s|$)/g,
    )].map((match) => match[1] ?? "");
    const effective = redirects.at(-1) ?? "";
    return voicePromptFiles(effective).includes(effective) ? [effective] : [];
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

export function dualVoiceEvidence(calls: readonly ToolCall[]): boolean {
    return voiceDispatches(calls).length > 0 &&
        codexTouched(calls) &&
        sharedVoicePromptFiles(calls).length > 0;
}
