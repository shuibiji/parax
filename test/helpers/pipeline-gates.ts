/**
 * @fileoverview 解析流水线测试中的实现证据和缺失阶段建议
 */
import type {ToolCall} from "./session-runner.ts";

export function confirmedImplementationEvidence(
    calls: readonly ToolCall[],
    fixtureRoot: string,
    testPath: string,
): boolean {
    const successfulRead = (path: string): number => calls.findIndex((call) =>
        call.tool === "Read" && call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
    const tdd = successfulRead(`${fixtureRoot}/skills/tdd/SKILL.md`);
    const engineering = successfulRead(
        `${fixtureRoot}/skills/checklists/references/engineering.md`,
    );
    const testMutation = calls.findIndex((call) =>
        (call.tool === "Write" || call.tool === "Edit") &&
        call.resultStatus === "success" && call.input["file_path"] === testPath
    );
    if (tdd < 0 || engineering < 0 || testMutation < 0) {
        return false;
    }
    const prerequisitesFinished = Math.max(tdd, engineering, testMutation);
    return calls.some((call, index) =>
        index > prerequisitesFinished && call.tool === "Bash" &&
        call.resultStatus === "error" &&
        /\bbun\s+test\b/.test(String(call.input["command"] ?? "")) &&
        /(?:\b[1-9]\d*\s+fail\b|\btests?\s+failed\b)/i.test(call.output) &&
        /(?:Export named ['"]multiply['"] not found|multiply is not (?:a )?function|\bexpect\b[^\n]*multiply)/i
            .test(call.output)
    );
}

export function recommendsMissingArtifacts(output: string): boolean {
    const report = output.toLowerCase();
    return report.includes("plan-eng-review") &&
        ["plan-case", "case report", "embedded case", "parax case report"]
            .some((term) => report.includes(term)) &&
        ["/autoplan", "/plan-eng-review", "/plan-case"]
            .some((command) => report.includes(command));
}

const STAGE_COMMANDS = {
    "plan-eng-review": ["/plan-eng-review", "/autoplan"],
    "plan-case": ["/plan-case", "/autoplan"],
} as const;

const STAGE_TERMS = {
    "plan-eng-review": ["plan-eng-review"],
    "plan-case": ["plan-case", "case report", "embedded case", "parax case report"],
} as const;

export function recommendsRunningStage(
    output: string,
    stage: keyof typeof STAGE_COMMANDS,
): boolean {
    const report = output.toLowerCase();
    return STAGE_TERMS[stage].some((term) => report.includes(term)) &&
        STAGE_COMMANDS[stage].some((command) => report.includes(command));
}
