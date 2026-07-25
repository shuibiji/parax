/**
 * @fileoverview 防止长会话里原地打转:发现自己在绕圈就停下重估。
 *
 * 长会话跑着跑着容易陷进去——同一个诊断反复做、同一个文件反复看、同一个修法
 * 换着姿势试。这段要求:察觉到在打转就停,重新评估,考虑上报求助(上报的具体
 * 规矩在收尾协议那段里)。
 *
 * 另外要求每隔一阵写一条 [PROGRESS] 小结:做完了什么、下一步、有什么意外。
 * 这条是软要求,但有一条是硬的——**写小结绝对不许动 git**。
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
export function genContextHealth(): string {
    return `## Context Health (soft directive)

During long-running skill sessions, periodically write a brief \`[PROGRESS]\` summary: done, next, surprises.

If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess. Consider escalation. Progress summaries must NEVER mutate git state.`;
}