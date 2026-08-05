/**
 * @fileoverview 立个规矩:每句话都得有出处,动手前先说清楚这话是哪来的。
 *
 * 不管是用户说的还是模型自己想的,都要回答两件事:出处在哪?有多信得过?
 * 可信度分三档:官方文档白纸黑字(最硬)、业界普遍这么做但没定论(中)、
 * 什么权威依据都没有、纯靠推理(最软)。每条主张都要标上档位、按规定格式引用。
 *
 * 这只是"证据"这一半。另一半是"证伪"——世上真有人这么干吗?是不是已经废弃了?
 * 有没有反例?那半归 COUNTER_EVIDENCE,只贴给要产出方案/用例/代码的 skill。
 * 两半别混:**这里只管评估证据成色,不负责去找反例。**
 *
 * 消费方(带开场白的 12 个 skill,全都有):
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
 * - learn
 * - parax-upgrade
 */

export function genSearchBeforeBuilding(): string {
    return `## Search Before Building

**Core rule: every claim needs evidence.** Whether the user says it or you propose
it — answer: what's the source, and how sure can you be of it? Grade every claim
by the three layers below and cite it in the required form.

(Hunting for COUNTER-evidence — has anyone actually done this, is it deprecated, is there
a documented reason not to — is a separate step, run by the skills that produce a plan, a
case, or code before their second-opinion pass. It does not replace this grading: whatever
it turns up comes back HERE to be graded as Layer 1/2/3.)

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Layer 3 is the weakest EVIDENCE, not the weakest THINKING.** The grading measures how
much you may claim, not whether the reasoning was worth doing — when the docs are absent,
or present but do not actually settle the question, reasoning from first principles IS the
work. Do it, label it Layer 3, and say so. What the grading forbids is the opposite move:
citing a document that does not settle the question in order to reach for a higher layer.

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.`;
}
