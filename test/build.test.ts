/**
 * @fileoverview build 注入引擎(自发现/抑制/具名报错/多趟/tier 验证) + 全部 tmpl 渲染无残留 + 名册对账。
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderTemplate } from "../scripts/build-skills.ts";
import { RESOLVERS } from "../scripts/generators/index.ts";
import { reconcileSkillRoster } from "../lib/skill-routing.ts";

const SKILLS = join(import.meta.dir, "..", "skills");

describe("build", () => {
  test("renderTemplate resolves all placeholders (no {{ left), injects PREAMBLE", () => {
    const tmpl = "---\npreamble-tier: 2\n---\n{{PREAMBLE}}\n{{PRIOR_LEARNINGS}}\n{{OUTSIDE_VOICE}}\n{{CAPTURE_LEARNINGS}}\n";
    const out = renderTemplate(tmpl, "t");
    expect(out).not.toContain("{{");
    expect(out).toContain("<!-- PREAMBLE (tier 2) -->");
  });

  test("every on-disk SKILL.md.tmpl renders with no leftover placeholder", () => {
    const dirs = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const d of dirs) {
      const out = renderTemplate(readFileSync(join(SKILLS, d.name, "SKILL.md.tmpl"), "utf8"), d.name);
      expect(out.includes("{{")).toBe(false);
    }
  });

  test("on-disk skills reconcile with routing roster", () => {
    const disk = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(reconcileSkillRoster(disk).ok).toBe(true);
  });
});

describe("注入引擎契约", () => {
  test("注册表没有的占位符 → 抛错带名字 + skill 定位", () => {
    expect(() => renderTemplate("{{NO_SUCH_TOKEN}}", "plan")).toThrow(/NO_SUCH_TOKEN.*plan/);
  });

  test("{{PREAMBLE}} 在场但未声明 tier → 抛错(不静默走默认档)", () => {
    expect(() => renderTemplate("---\nname: x\n---\n{{PREAMBLE}}", "x")).toThrow(/preamble-tier/);
  });

  test("tier 越界(4)→ 抛错(不静默取整)", () => {
    expect(() => renderTemplate("---\npreamble-tier: 4\n---\n{{PREAMBLE}}", "x")).toThrow(/must be 1-3/);
  });

  test("host 抑制按裸名命中 → 替换为空串", () => {
    const host = { name: "t", suppressedMacros: ["OUTSIDE_VOICE"], toolRewrites: {} };
    const out = renderTemplate("a{{OUTSIDE_VOICE}}b", "x", host);
    expect(out).toBe("ab");
  });

  test("多趟解析:resolver 产出再含占位符也被解析(有界循环)", () => {
    RESOLVERS["TEST_OUTER"] = () => "[{{TEST_INNER}}]";
    RESOLVERS["TEST_INNER"] = () => "leaf";
    try {
      expect(renderTemplate("{{TEST_OUTER}}", "x")).toBe("[leaf]");
    } finally {
      delete RESOLVERS["TEST_OUTER"];
      delete RESOLVERS["TEST_INNER"];
    }
  });

  test("replacer 函数注入:替换文本里的 $ 序列按字面落盘", () => {
    RESOLVERS["TEST_DOLLAR"] = () => "x$&y$'z";
    try {
      expect(renderTemplate("{{TEST_DOLLAR}}", "x")).toBe("x$&y$'z");
    } finally {
      delete RESOLVERS["TEST_DOLLAR"];
    }
  });
});

describe("畸形花括号残留", () => {
  test("正则不认的 {{...}} 形态(如带横线)→ 抛错而不是带进产物", () => {
    expect(() => renderTemplate("{{foo-bar}}", "x")).toThrow(/malformed|unresolved/);
  });
});
