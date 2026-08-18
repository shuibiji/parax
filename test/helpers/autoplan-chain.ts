import {spawnSync} from "node:child_process";
import {join} from "node:path";
import type {ToolCall} from "./session-runner.ts";

export interface AutoplanLedgerRecord {
    type?: string;
    phase?: string;
    ts?: string;
    via?: string;
}

export function sameMessageToolGroups(
    transcript: readonly Record<string, unknown>[],
): string[][] {
    const groups: string[][] = [];
    for (const event of transcript) {
        if (event["type"] !== "assistant") { continue; }
        const content = (event["message"] as {content?: unknown[]} | undefined)
            ?.content ?? [];
        const names = content.flatMap((item) => {
            const block = item as {type?: string; name?: string};
            return block.type === "tool_use" && block.name ? [block.name] : [];
        });
        if (names.length > 1) { groups.push(names); }
    }
    return groups;
}

export function ledgerWriteInvocations(calls: readonly ToolCall[]): number {
    return calls.reduce((count, call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            return count;
        }
        const command = String(call.input["command"] ?? "");
        return count + [
            ...command.matchAll(/parax-review-log\.ts["']?\s+write\b/g),
        ].length;
    }, 0);
}

export function chainExitCanProceed(
    exitReason: string,
    phase4Seen: boolean,
): boolean {
    if (exitReason === "timeout") { return phase4Seen; }
    return exitReason === "stopped_early" || exitReason === "success";
}

export function autoplanLedgerComplete(
    records: readonly AutoplanLedgerRecord[],
): boolean {
    const phases = ["plan-review", "plan-eng-review", "plan-case"] as const;
    return phases.every((phase) =>
        records.some(
            (record) => record.type === phase && record.via === "autoplan",
        ) && records.some(
            (record) => record.type === "autoplan-voices" &&
                record.phase === phase && record.via === "autoplan",
        )
    );
}

export function readAutoplanLedgerRecords(
    projectRoot: string,
    runtimeRoot: string,
): AutoplanLedgerRecord[] {
    const out = spawnSync(
        "bun",
        [join(runtimeRoot, "bin", "parax-review-log.ts"), "read"],
        {
            cwd: projectRoot,
            encoding: "utf8",
            timeout: 20_000,
            env: {
                ...process.env,
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
            },
        },
    ).stdout ?? "";
    const body = out.split("---HEAD---")[0]?.trim() ?? "";
    if (!body) { return []; }
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed)) {
        throw new Error(
            `review log output is not a JSON array: ${body.slice(0, 200)}`,
        );
    }
    return parsed as AutoplanLedgerRecord[];
}
