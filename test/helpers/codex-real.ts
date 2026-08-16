import {spawnSync} from "node:child_process";
import {join} from "node:path";

export interface CodexResult {
    status?: string;
    agent_text?: string;
    trace?: string;
    session_id?: string | null;
    tokens?: Record<string, number> | null;
    auth_failed?: boolean;
    reason?: string;
}

export function runCodexAdapter(
    runtimeRoot: string,
    cwd: string,
    env: Record<string, string>,
    args: string[],
    prompt: string,
): CodexResult {
    const result = spawnSync(
        "bun",
        [join(runtimeRoot, "bin", "parax-codex.ts"), ...args],
        {
            cwd,
            input: prompt,
            encoding: "utf8",
            timeout: 300_000,
            env: {
                ...process.env,
                PARAX_CODEX_EXPLICIT: "1",
                REPO_ROOT: cwd,
                ...env,
            },
        },
    );
    if (!result.stdout) {
        throw new Error(
            `Codex adapter produced no JSON; stderr=${(result.stderr ?? "").slice(0, 400)}`,
        );
    }
    return JSON.parse(result.stdout) as CodexResult;
}
