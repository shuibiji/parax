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
    return JSON.parse(p.stdout ? p.stdout.toString() : "");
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
        expect(ok.agent_text).toBeTruthy();
        expect(ok.session_id).toBeTruthy();
    });

    test("ok reports positive input and output tokens plus finite cached and reasoning tokens", () => {
        // 样本里 input/output 是真实非零数:要求 > 0(不只是"是个数字"),字段被改名兜出 0 也网得住;
        // cached/reasoning 只要求是数字(它们可能本来就是 0)。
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
