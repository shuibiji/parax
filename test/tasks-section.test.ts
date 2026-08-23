/**
 * @fileoverview 任务发射/聚合两个占位符生成器的契约。
 * 抽取自原手抄段,底线是"逐字不改行为"——构建产物字节等价由 skill:check 新鲜度门 +
 * build 后 hash 对比守;这里锁生成器自身的关键不变量:下游读的字段/标题在、阶段名
 * 白名单挡拼错、${PARAX_ROOT} 吐字面量(不被构建机环境提前插值)。
 */
import { describe, test, expect } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { genTasksSectionEmit, genTasksSectionAggregate } from "../scripts/resolvers/gen-tasks-section.ts";

const FIXTURES = join(import.meta.dir, "fixtures");

describe("TASKS_SECTION_EMIT 生成器", () => {
  const out = genTasksSectionEmit("plan-eng-review");

  test("完整输出逐字等于 ground-truth fixture(原手抄段,守字节等价)", () => {
    const fixture = readFileSync(join(FIXTURES, "tasks-emit-plan-eng-review.txt"), "utf8");
    expect(out).toBe(fixture);
  });

  test("产出 ## Implementation Tasks 标题(implement/plan-case 按名读)", () => {
    expect(out).toContain("## Implementation Tasks");
  });

  test("保留 Files 与 Verify 行(implement 读 Files、plan-case 读 Verify)", () => {
    expect(out).toContain("- Files: <paths to touch>");
    expect(out).toContain("- Verify: <test command or manual check>");
  });

  test("JSONL 含 verify 字段、不含 effort(parax schema,非上游)", () => {
    expect(out).toContain("verify:$verify");
    expect(out).not.toContain("effort");
  });

  test("JSONL binds every record to the exact selected plan basename", () => {
    expect(out).toContain('PLAN_BASE=$(basename -- "$PLAN_FILE")');
    expect(out).toContain('--arg plan "$PLAN_BASE"');
    expect(out).toContain("plan:$plan");
  });

  test("阶段名注入两处:--arg phase 与文件名", () => {
    expect(out).toContain("--arg phase 'plan-eng-review'");
    expect(out).toContain("tasks-plan-eng-review-$(date");
  });

  test("${PARAX_ROOT} 吐字面量(构建机设了该环境变量也不被提前替换)", () => {
    expect(out).toContain("${PARAX_ROOT}/bin/parax-slug.ts");
  });

  test("缺阶段名 → 抛错(不静默产出错文件)", () => {
    expect(() => genTasksSectionEmit()).toThrow();
  });

  test("plan-review uses the same plan-bound task artifact", () => {
    const planReview = genTasksSectionEmit("plan-review");
    expect(planReview).toContain("--arg phase 'plan-review'");
    expect(planReview).toContain("tasks-plan-review-$(date");
    expect(planReview).toContain('--arg plan "$PLAN_BASE"');
  });

  test("阶段名不在白名单 → 抛错", () => {
    expect(() => genTasksSectionEmit("plan-ceo-review")).toThrow();
  });

  test("plan-review wires task emission after accepted body edits and before ledger output", () => {
    const template = readFileSync(
      join(import.meta.dir, "..", "skills", "plan-review", "sections", "review-sections.md.tmpl"),
      "utf8",
    );
    const bodyEdits = template.indexOf("### 4.1 Edit plan body sections directly");
    const emission = template.indexOf("{{TASKS_SECTION_EMIT:plan-review}}");
    const ledger = template.indexOf("{{PARAX_REVIEW_LOG}}");
    expect(bodyEdits).toBeGreaterThanOrEqual(0);
    expect(emission).toBeGreaterThan(bodyEdits);
    expect(ledger).toBeGreaterThan(emission);

    const generated = readFileSync(
      join(import.meta.dir, "..", "skills", "plan-review", "sections", "review-sections.md"),
      "utf8",
    );
    const generatedBodyEdits = generated.indexOf("### 4.1 Edit plan body sections directly");
    const taskFile = generated.indexOf("tasks-plan-review-$(date");
    const ledgerWrite = generated.indexOf("### Ledger write");
    expect(taskFile).toBeGreaterThan(generatedBodyEdits);
    expect(ledgerWrite).toBeGreaterThan(taskFile);
  });
});

describe("TASKS_SECTION_AGGREGATE 生成器", () => {
  const out = genTasksSectionAggregate();

  /*
   * fixture 于 2026-08-06 重新捕获。原来那份守的是"从手抄段抽取时没改行为";
   * 这次是**有意改了行为** —— 渲染结果前面加了一行规模汇总
   * (`**Scope:** N tasks · X P1 / … · W files touched`)。
   *
   * 为什么加:任务清单此前给不出规模感,一份 12 条 P2 的单子看不出这堆活多大。
   * 参照实现是给时间估计(~2h / ~15min),但那些数字是**它对自己工作流的实测**,
   * 本仓没测过 —— 抄过来产出的是"自信但错"的估计,比没有更糟。
   * 所以改成从**已有字段**算:条数、各优先级条数、去重后的文件数,一个数都不编。
   *
   * 同时改了下游的 OVERWRITE 闸 —— 它原本判首行是不是 `- [ ]`,
   * 加了汇总行之后真列表会被判成降级提示,整个覆盖动作停掉。见下面同名断言。
   */
  test("完整输出逐字等于 ground-truth fixture(原手抄段,守字节等价)", () => {
    const fixture = readFileSync(join(FIXTURES, "tasks-aggregate.txt"), "utf8");
    expect(out).toBe(fixture);
  });

  test("聚合结果写回 plan.md 的 ## Implementation Tasks(不是当面念)", () => {
    expect(out).toContain("## Implementation Tasks");
    expect(out).toContain("before the first existing of `## Decision Audit Trail`");
    expect(out).toContain("`## PARAX REVIEW REPORT`, or `## PARAX CASE REPORT`");
    expect(out).toContain("Never delete or move the audit trail, review report, or CASE headings");
  });

  test("保留坏行容错、按 phase metadata 选最新 run，并精确去重", () => {
    expect(out).toContain("jq -Rc 'fromjson? // empty'");
    expect(out).toContain('select(.kind == "phase-complete")');
    expect(out).toContain("max_by(.run_id)");
    expect(out).toContain("group_by([.component, .files_normalized, .title])");
    expect(out).toContain("source_id");
  });

  test("aggregation consumes only records for the exact selected plan", () => {
    expect(out).toContain('PLAN_BASE=$(basename -- "$PLAN_FILE")');
    expect(out).toContain('--arg plan "$PLAN_BASE"');
    expect(out).toContain(".plan == $plan");
  });

  test("渲染行含 Files 与 Verify(下游 implement/plan-case 按名读)", () => {
    expect(out).toContain("- Files:");
    expect(out).toContain("- Verify:");
  });

  test("${PARAX_ROOT} 吐字面量", () => {
    expect(out).toContain("${PARAX_ROOT}/bin/parax-slug.ts");
  });
});

/*
 * 与上游 gstack 比对（2026-08-05）查出：parax 的聚合比 gstack `tasks-section.ts`
 * 多四条防守机制。上面那条整段字节等价的 fixture 判据守的是「没变过」，
 * **不是「这几条必须在」** —— 把 OVERWRITE 删掉再更新一次 fixture，它照样绿。
 *
 * 所以这几条单独钉。它们最容易在下一次「向上游看齐」时被当成多余删掉：
 * gstack 那边一条都没有。
 */
describe("★ 比 gstack 多出来的四条防守，不许被「对齐上游」删掉", () => {
  const agg = genTasksSectionAggregate();
  const emit = genTasksSectionEmit("plan-eng-review");
  const flatAgg = agg.replace(/\s+/g, " ");

  test("★ 「没有任务」与「任务读不出来」要分开报", () => {
    // 两者的下一步完全相反：前者去跑评审，后者去查文件。
    // 混作一谈的话，用户会去跑评审，而真列表正躺在盘上读不出来。
    expect(flatAgg, "没有 CORRUPT 那条分支").toContain("CORRUPT task list");
    expect(flatAgg, "没说清它不是「没有任务」")
      .toContain("This is NOT 'no tasks emitted'");
  });

  test("★ MALFORMED 记录拒绝覆盖已有小节", () => {
    // 缺 id/component/title/priority 的记录渲染出来是残行。
    // 拿残行覆盖 plan-eng-review 写好的小节，是拿坏数据换好数据。
    expect(flatAgg, "没有 MALFORMED 分支").toContain("MALFORMED task record");
    expect(flatAgg, "没写明拒绝覆盖")
      .toContain("refusing to overwrite ## Implementation Tasks");
  });

  test("★ OVERWRITE 闸：只有真任务列表才覆盖", () => {
    // 少了这道闸，任何降级提示（jq 没装、没找到文件、记录损坏）都会把
    // plan-eng-review 写好的任务清单冲掉 —— 朝「静默丢数据」失败。
    expect(agg, "没有 OVERWRITE 判定").toMatch(/OVERWRITE=1/);
    expect(agg, "没有不覆盖那一支").toMatch(/OVERWRITE=0/);
    expect(flatAgg, "没写明降级时保留原内容")
      .toContain("leave any existing `## Implementation Tasks` section exactly as-is");
  });

  test("★ 意外/空的 AGG 落到不覆盖，不是落到覆盖", () => {
    // case 语句的 fallback 决定失败朝哪边倒。朝覆盖倒的话，
    // 一个没预料到的 AGG 取值就会清空任务清单。
    expect(agg.replace(/\s+/g, " "), "case 的兜底分支不是 OVERWRITE=0")
      .toMatch(/\*\)\s*OVERWRITE=0/);
  });

  test("★ JSONL 带 verify 字段 —— gstack 的没有，聚合后 Verify 就丢了", () => {
    // implement 读 Files、plan-case 读 Verify，是下游契约。
    // 发射端不写这个字段，聚合端再怎么渲染也渲染不出来。
    expect(emit, "发射端的 JSONL 没有 verify 字段").toContain("verify:$verify");
    expect(flatAgg, "聚合端没有渲染 Verify").toContain("Verify: ");
  });
});
