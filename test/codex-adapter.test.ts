/**
 * @fileoverview codex 适配器契约:拿真实的 codex 输出样本喂给 parse,核对解析出来的
 * 关键字段。两个作用:防解析逻辑被改坏;codex 输出格式一变就当场报警(照 test/fixtures/
 * README.md 重抓样本、定点修)。样本出错时本以非零码退出,故不看退出码、只解析它打印的内容。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const DIR = join(ROOT, "test", "fixtures");

function parse(jsonl: string, stderr: string): any {
    const p = Bun.spawnSync(["bun", "bin/parax-codex.ts", "parse", stderr], {
        cwd: ROOT,
        stdin: readFileSync(join(DIR, jsonl)),
        stdout: "pipe",
        stderr: "ignore",
    });
    return JSON.parse(p.stdout ? p.stdout.toString() : "");
}

const finite = (n: unknown): boolean => typeof n === "number" && Number.isFinite(n);

describe("codex 适配器 parse 契约", () => {
    const ok = parse("codex-exec-ok.jsonl", "test/fixtures/codex-exec-ok.stderr.txt");

    test("ok:有 agent_text 与 session_id", () => {
        expect(ok.agent_text).toBeTruthy();
        expect(ok.session_id).toBeTruthy();
    });

    test("ok:input/output token 为正数,cached/reasoning 为正常数字", () => {
        // 样本里 input/output 是真实非零数:要求 > 0(不只是"是个数字"),字段被改名兜出 0 也网得住;
        // cached/reasoning 只要求是数字(它们可能本来就是 0)。
        expect(ok.tokens).toBeTruthy();
        expect(finite(ok.tokens.input_tokens) && ok.tokens.input_tokens > 0).toBe(true);
        expect(finite(ok.tokens.output_tokens) && ok.tokens.output_tokens > 0).toBe(true);
        expect(finite(ok.tokens.cached_input_tokens)).toBe(true);
        expect(finite(ok.tokens.reasoning_output_tokens)).toBe(true);
    });

    test("ok:trace 恰 2 条命令行(item.started 去重生效)", () => {
        // ok 样本里 2 条命令各自"开始/做完"出现两次,只收"做完"那条 → 正好 2 条
        const cmdLines = String(ok.trace ?? "").match(/\[codex ran\] /g)?.length ?? 0;
        expect(cmdLines).toBe(2);
    });

    test("ok:无 malformed 行", () => {
        expect(ok.malformed_lines).toBe(0);
    });

    test("error:error_reason 含服务端原始报错", () => {
        const err = parse("codex-exec-error.jsonl", "test/fixtures/codex-exec-error.stderr.txt");
        expect(typeof err.error_reason === "string" && err.error_reason.includes("invalid_request_error")).toBe(true);
    });

    test("xhigh:答案照常解析,reasoning token 计数为正", () => {
        // xhigh 档输出结构一样:答案照常解析;思考过程不单独发消息,只体现在用量计数里(样本里是正数)
        const xh = parse("codex-exec-xhigh.jsonl", "test/fixtures/codex-exec-xhigh.stderr.txt");
        expect(xh.agent_text).toBeTruthy();
        expect(xh.tokens && xh.tokens.reasoning_output_tokens > 0).toBe(true);
    });

    test("resume:恢复回原来那次对话(session_id 逐字相同)", () => {
        const rs = parse("codex-exec-resume.jsonl", "test/fixtures/codex-exec-resume.stderr.txt");
        expect(rs.session_id).toBeTruthy();
        expect(rs.session_id).toBe(ok.session_id);
    });

    test("resume-stdin:有 agent_text 与 session_id", () => {
        const rss = parse("codex-exec-resume-stdin.jsonl", "test/fixtures/codex-exec-resume-stdin.stderr.txt");
        expect(rss.agent_text).toBeTruthy();
        expect(rss.session_id).toBeTruthy();
    });
});
