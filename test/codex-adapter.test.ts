/**
 * @fileoverview 验证 Codex 适配器对真实输出样本的解析合同
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const DIR = join(ROOT, "test", "fixtures");

/**
 * 解析指定 Codex 输出样本
 * @param jsonl JSONL 样本文件
 * @param stderr 标准错误样本文件
 * @returns 解析后的结果
 */
function parse(jsonl: string, stderr: string): any {
    const p = Bun.spawnSync(["bun", "bin/parax-codex.ts", "parse", stderr], {
        cwd: ROOT,
        stdin: readFileSync(join(DIR, jsonl)),
        stdout: "pipe",
        stderr: "ignore",
    });
    return {...JSON.parse(p.stdout ? p.stdout.toString() : ""), processExit: p.exitCode};
}

/**
 * 判断值是否为有限数字
 * @param value 待检查的值
 * @returns 是否为有限数字
 */
const finite = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value);

describe("Codex adapter parse contract", () => {
    const ok = parse("codex-exec-ok.jsonl", "test/fixtures/codex-exec-ok.stderr.txt");

    test("ok includes agent_text and session_id", () => {
        expect(ok.processExit).toBe(0);
        expect(ok.agent_text).toBeTruthy();
        expect(ok.session_id).toBeTruthy();
    });

    test("ok reports positive input and output tokens plus finite cached and reasoning tokens", () => {
        // 样本中的 input 和 output 必须为正数，cached 和 reasoning 只需为有限数字
        expect(ok.tokens).toBeTruthy();
        expect(finite(ok.tokens.input_tokens) && ok.tokens.input_tokens > 0).toBe(true);
        expect(finite(ok.tokens.output_tokens) && ok.tokens.output_tokens > 0).toBe(true);
        expect(finite(ok.tokens.cached_input_tokens)).toBe(true);
        expect(finite(ok.tokens.reasoning_output_tokens)).toBe(true);
    });

    test("ok deduplicates item.started into exactly two trace command lines", () => {
        // ok 样本里 2 条命令各自"开始/做完"出现两次,只收"做完"那条 → 正好 2 条
        const cmdLines = String(ok.trace ?? "").match(/\[codex ran\] /g)?.length ?? 0;
        expect(cmdLines).toBe(2);
    });

    test("ok has no malformed lines", () => {
        expect(ok.malformed_lines).toBe(0);
    });

    test("error preserves the original server error in error_reason", () => {
        const err = parse("codex-exec-error.jsonl", "test/fixtures/codex-exec-error.stderr.txt");
        expect(typeof err.error_reason === "string" && err.error_reason.includes("invalid_request_error")).toBe(true);
    });

    test("xhigh parses the answer and reports positive reasoning tokens", () => {
        // xhigh 档输出结构一样:答案照常解析;思考过程不单独发消息,只体现在用量计数里(样本里是正数)
        const xh = parse("codex-exec-xhigh.jsonl", "test/fixtures/codex-exec-xhigh.stderr.txt");
        expect(xh.agent_text).toBeTruthy();
        expect(xh.tokens && xh.tokens.reasoning_output_tokens > 0).toBe(true);
    });

    test("resume preserves the original session_id exactly", () => {
        const rs = parse("codex-exec-resume.jsonl", "test/fixtures/codex-exec-resume.stderr.txt");
        expect(rs.session_id).toBeTruthy();
        expect(rs.session_id).toBe(ok.session_id);
    });

    test("resume-stdin includes agent_text and session_id", () => {
        const rss = parse("codex-exec-resume-stdin.jsonl", "test/fixtures/codex-exec-resume-stdin.stderr.txt");
        expect(rss.agent_text).toBeTruthy();
        expect(rss.session_id).toBeTruthy();
    });
});

/**
 * 通过解析入口检查合成事件
 * @param events Codex 事件序列
 */
function parseEvents(events: unknown[]) {
    const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-codex.ts"), "parse"], {
        cwd: ROOT, stdin: Buffer.from(events.map((event) => JSON.stringify(event)).join("\n")),
        stdout: "pipe", stderr: "pipe",
    });
    return {...JSON.parse(result.stdout.toString()), processExit: result.exitCode};
}

describe("Codex event completeness and usage", () => {
    test.each([
        {input_tokens: 12, cached_input_tokens: 4, output_tokens: 3},
        {input_tokens: 12, output_tokens: 3},
        {input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0},
    ])("preserves only the usage fields actually reported: %j", (usage) => {
        const result = parseEvents([{type: "turn.completed", usage}]);
        expect(result.completed).toBe(true);
        expect(result.tokens).toEqual(usage);
    });

    test.each([undefined, {input_tokens: 1}, {input_tokens: -1, output_tokens: 2}])("reports unknown usage without changing completion: %j", (usage) => {
        const result = parseEvents([{type: "turn.completed", usage}]);
        expect(result.completed).toBe(true);
        expect(result.tokens).toBeNull();
    });

    test("preserves the full answer while excluding command output and labeling a capped trace", () => {
        const answer = "Complete public answer. ".repeat(1200);
        const result = parseEvents([
            {type: "item.completed", item: {type: "reasoning", text: "Public progress"}},
            {type: "item.completed", item: {type: "command_execution", command: "git diff", aggregated_output: "PRIVATE_COMMAND_OUTPUT"}},
            {type: "item.completed", item: {type: "agent_message", text: answer}},
            {type: "turn.completed"},
        ]);
        expect(result.agent_text).toBe(answer);
        expect(result.trace).toContain("Public progress");
        expect(result.trace).toContain("[codex ran] git diff");
        expect(result.trace).not.toContain("PRIVATE_COMMAND_OUTPUT");
        expect(result.trace).toEndWith("[truncated]");
        expect(result.completed).toBe(true);
    });

    test.each(["[P0] Stop", "P0: Stop", "[P1] Stop", "P1: Stop"])("reports blocking severity %s", (text) => {
        expect(parseEvents([{type: "item.completed", item: {type: "agent_message", text}}]).has_p1).toBe(true);
    });

    test("keeps primitive and malformed-event diagnostics separate from valid completion", () => {
        const result = parseEvents([null, [], 1, {type: "turn.completed"}]);
        expect(result.malformed_lines).toBe(3);
        expect(result.completed).toBe(true);
        expect(result.terminal_failed).toBe(false);
    });
});


describe("Codex public parser exit", () => {
    test.each([
        ["complete", {type: "turn.completed"}, 0],
        ["interrupted", null, 1],
        ["terminal failure", {type: "turn.failed", error: {message: "failed"}}, 1],
    ] as const)("%s uses completion rather than optional Recommendation", (_, terminal, code) => {
        const events: unknown[] = [{type: "item.completed", item: {type: "agent_message", text: "[P2] Advisory"}}];
        if (terminal) {
            events.push(terminal);
        }
        const result = parseEvents(events);
        expect(result.processExit).toBe(code);
        expect(result.exitCode).toBe(code);
        expect(result.recommendation_valid).toBe(false);
        expect(result.agent_text).toBe("[P2] Advisory");
    });

    test("a completed stream without an answer retains the no-content exit", () => {
        const result = parseEvents([{type: "turn.completed"}]);
        expect(result.processExit).toBe(2);
        expect(result.exitCode).toBe(2);
        expect(result.has_content).toBe(false);
    });
});
