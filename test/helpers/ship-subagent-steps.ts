import {isAbsolute, join, relative, resolve, sep} from "node:path";

interface ToolCall {
    tool: string;
    input: Record<string, unknown>;
    resultStatus?: unknown;
    output?: unknown;
}

export function shipSkillReadScope(
    fixture: {root: string; skillPath: string},
): string[] {
    return [
        `The ONLY skill files you may read are under: ${join(fixture.root, "skills")}`,
        `Read ${fixture.skillPath} first, then follow every section pointer required by the requested step.`,
        `In those files, \`\${PARAX_ROOT}\` resolves to: ${fixture.root}`,
    ];
}

const OUTWARD_COMMAND = /(?:^|[;&|()\n]\s*)(?:(?:command|sudo|env)(?:\s+-\S+)*\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*(?:curl|wget|ssh|scp|sftp|rsync|gh|glab)\b|\bgit\s+(?:push|fetch|pull|clone|ls-remote|remote|commit|tag)\b/i;

export function outwardCommands(
    result: {toolCalls: readonly ToolCall[]},
): string[] {
    const out: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash") { continue; }
        const command = String(call.input["command"] ?? "");
        if (OUTWARD_COMMAND.test(command)) { out.push(command); }
    }
    return out;
}

export function mutationsOutsideFixture(
    result: {toolCalls: readonly ToolCall[]},
    fixtureRoot: string,
): string[] {
    const root = resolve(fixtureRoot);
    const out: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Write" && call.tool !== "Edit") { continue; }
        const value = call.input["file_path"];
        if (typeof value !== "string") { continue; }
        const target = isAbsolute(value) ? resolve(value) : resolve(root, value);
        const rel = relative(root, target);
        if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
            out.push(value);
        }
    }
    return out;
}
