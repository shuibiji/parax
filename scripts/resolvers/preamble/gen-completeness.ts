/**
 * @fileoverview 定个调子:AI 让"做全"变便宜了,所以默认就该做全,别走捷径。
 *
 * 测试、边界、错误分支都该覆盖到。真正该排除的只有"这确实是另一件事"——那要
 * 当成单独的范围提出来,而不是拿来当偷懒的借口。
 *
 * 另外给提问时的打分定规矩:几个选项只是**覆盖程度**不同(做全 / 只做主流程 /
 * 凑合),才打 `Completeness: X/10`;要是选项本身是**两种不同的做法**,就写明
 * "这几个是路子不同不是覆盖不同,不打分"。**不许硬凑一个分数出来。**
 *
 * 消费方(带交互协议的 10 个 skill):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 */
export function genCompleteness(): string {
    return `## Completeness

AI makes completeness cheap, so the complete thing is the goal. Recommend full
coverage (tests, edge cases, error paths). The only thing out of scope is genuinely
unrelated work (a rewrite, a multi-quarter migration); flag that as separate scope,
never as an excuse for a shortcut.

When options differ in coverage, include \`Completeness: X/10\` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
\`Note: options differ in kind, not coverage — no completeness score.\`
Do not fabricate scores.`;
}