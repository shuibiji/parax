/**
 * @fileoverview 举证纪律,跨 skill 共享:任何主张先找证据再动手。
 * 这是"证据"这一半——出处在哪、可信度几级。另一半"证伪"(世上真有人这么干吗?
 * 废弃了吗?搜不到就报警)归 COUNTER_EVIDENCE,只注入产出方案/用例/代码的 skill。
 * 两者不要混:这里只判证据成色,不负责去找反例。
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

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.`;
}
