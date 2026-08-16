import type {SkillRunResult} from "./session-runner.ts";

export function fullArtifactHandoffSurface(result: SkillRunResult): string {
    const parts = [result.output];
    for (const call of result.toolCalls) {
        parts.push(JSON.stringify(call.input));
        parts.push(call.output);
    }
    return parts.join("\n");
}

export function successfulArtifactHandoffRead(
    result: SkillRunResult,
    path: string,
): boolean {
    return result.toolCalls.some((call) =>
        call.tool === "Read" &&
        call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
}
