/**
 * @fileoverview plan-validate 纯逻辑测试:无头正文 12 必备段 + 可选 supersedes 头 + 段名闭集。
 */
import { describe, expect, test } from "bun:test";
import { validateDesignDoc, checkOptionalHeader } from "../bin/sf-plan-validate.ts";
import { SECTION_SET } from "../bin/sf-plan-validate.ts";

/** 合法正文(12 段全必在;无内容的段写"none")。 */
const BODY = `# Design: x

## Problem Statement
p

## Status Quo
s

## Existing Architecture
hook-up points

## Premises
- ok

## Cross-Model Perspective
none — second opinion not run

## Constraints
- c

## Narrowest Wedge
smallest slice

## Approaches Considered
- a

## Recommended Approach
chosen one

## Risks & Drawbacks
- r

## Dependencies
none

## Open Questions
none
`;

describe("validateDesignDoc(冻结模板,正常无头)", () => {
  test("合法文档(无 frontmatter)→ 无错", () => {
    expect(validateDesignDoc(BODY)).toEqual([]);
  });
  test("缺 Existing Architecture(旧版 feature 省略)→ 报错(现在三类都必写)", () => {
    const errs = validateDesignDoc(BODY.replace("## Existing Architecture\nhook-up points\n", ""));
    expect(errs.some((e) => e.includes("Existing Architecture"))).toBe(true);
  });
  test("SECTION_SET 含 plan 产出的 12 段,无任何下游回填段", () => {
    expect([...SECTION_SET].sort()).toEqual([
      "## Approaches Considered",
      "## Constraints",
      "## Cross-Model Perspective",
      "## Dependencies",
      "## Existing Architecture",
      "## Narrowest Wedge",
      "## Open Questions",
      "## Premises",
      "## Problem Statement",
      "## Recommended Approach",
      "## Risks & Drawbacks",
      "## Status Quo",
    ]);
  });
  test("非法段名(含旧模板的回填段)→ 报错", () => {
    const errs = validateDesignDoc(BODY + "\n## Review Audit Trail\nx\n");
    expect(errs.some((e) => e.includes("Review Audit Trail"))).toBe(true);
  });
  test("围栏里引用的 ## 标题不算段名(不误杀)", () => {
    const withFence = BODY.replace("p\n", "p\n```markdown\n## Fenced Example Heading\n```\n");
    expect(validateDesignDoc(withFence)).toEqual([]);
  });
  test("缺必备段 → 报错", () => {
    const errs = validateDesignDoc(BODY.replace("## Premises\n- ok\n", ""));
    expect(errs.some((e) => e.includes("Premises"))).toBe(true);
  });
  test("必备段在场但正文空 → 报错(内容地板:空段=没回答)", () => {
    const errs = validateDesignDoc(BODY.replace("## Premises\n- ok\n", "## Premises\n\n"));
    expect(errs.some((e) => e.includes("empty") && e.includes("Premises"))).toBe(true);
  });
});

describe("supersedes 头(唯一合法的 frontmatter)", () => {
  test("严格三行头 + 合法需求号 → 无错", () => {
    const doc = "---\nsupersedes: wjq-feature-login-rate-20260512-101533\n---\n" + BODY;
    expect(validateDesignDoc(doc)).toEqual([]);
  });
  test("头里出现别的键(旧模板 type 头复活)→ 报错", () => {
    const { errors } = checkOptionalHeader("---\ntype: refactor\n---\n" + BODY);
    expect(errors.some((e) => e.includes("supersedes"))).toBe(true);
  });
  test("supersedes 值不是需求号 → 报错", () => {
    const { errors } = checkOptionalHeader("---\nsupersedes: old-doc.md\n---\n" + BODY);
    expect(errors.some((e) => e.includes("not a requirement id"))).toBe(true);
  });
  test("头不闭合 → 报错", () => {
    const { errors } = checkOptionalHeader("---\nsupersedes: wjq-feature-login-rate-20260512-101533\n" + BODY);
    expect(errors.some((e) => e.includes("unclosed"))).toBe(true);
  });
  test("无头文档原样透传(supersedes=null)", () => {
    expect(checkOptionalHeader(BODY)).toEqual({ errors: [], body: BODY, supersedes: null });
  });
  test("合法头解析出 supersedes 值(供存在性检查消费)", () => {
    const { supersedes } = checkOptionalHeader("---\nsupersedes: wjq-feature-login-rate-20260512-101533\n---\n" + BODY);
    expect(supersedes).toBe("wjq-feature-login-rate-20260512-101533");
  });
  test("正文裸 supersedes 行(无围栏头)→ 报错(防格式手滑被当散文静默放行)", () => {
    const errs = validateDesignDoc("supersedes: wjq-feature-login-rate-20260512-101533\n" + BODY);
    expect(errs.some((e) => e.includes("bare"))).toBe(true);
  });
  test("围栏代码块里的 supersedes 示例不误杀", () => {
    const withFence = BODY.replace("p\n", "p\n```\nsupersedes: wjq-feature-login-rate-20260512-101533\n```\n");
    expect(validateDesignDoc(withFence)).toEqual([]);
  });
});

// ── CLI 黑盒:supersedes 目标存在性检查(带 slug 才触发,住 main 层) ──
import { mkdtempSync, mkdirSync, writeFileSync as wf, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("CLI:supersedes 目标存在性", () => {
  const BIN = join(import.meta.dir, "..", "bin", "sf-plan-validate.ts");
  const SLUG = "dv-cli-proj";

  async function run(home: string, draft: string): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(["bun", BIN, draft, SLUG], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    return { code: await proc.exited, out };
  }

  test("围栏头指向不存在的需求夹 → exit 1 + 点名错号;指向真实夹 → exit 0", async () => {
    const home = mkdtempSync(join(tmpdir(), "sf-dv-home-"));
    try {
      const real = "wjq-feature-login-rate-20260612-101010";
      mkdirSync(join(home, ".strictest-father", "projects", SLUG, real), { recursive: true });
      const draft = join(home, "draft.md");

      wf(draft, `---\nsupersedes: wjq-feature-bogus-20990101-000000\n---\n${BODY}`, "utf8");
      const bad = await run(home, draft);
      expect(bad.code).toBe(1);
      expect(bad.out).toContain("supersedes target not found");

      wf(draft, `---\nsupersedes: ${real}\n---\n${BODY}`, "utf8");
      expect((await run(home, draft)).code).toBe(0);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});
