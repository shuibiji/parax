// I13/I14:build 占位符解析 + 全部 tmpl 渲染无残留 + SC-6 对账。
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderTemplate } from "../scripts/build-skills.ts";
import { reconcileRouting } from "../lib/skill-routing.ts";

const SKILLS = join(import.meta.dir, "..", "skills");

describe("I13 build", () => {
  test("renderTemplate resolves all placeholders (no {{ left), injects PREAMBLE", () => {
    const tmpl = "---\npreamble-tier: 2\n---\n{{PREAMBLE}}\n{{PRIOR_LEARNINGS}}\n{{OUTSIDE_VOICE}}\n{{CAPTURE_LEARNINGS}}\n";
    const out = renderTemplate(tmpl);
    expect(out).not.toContain("{{");
    expect(out).toContain("<!-- PREAMBLE (tier 2) -->");
  });

  test("every on-disk SKILL.md.tmpl renders with no leftover placeholder", () => {
    const dirs = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const d of dirs) {
      const out = renderTemplate(readFileSync(join(SKILLS, d.name, "SKILL.md.tmpl"), "utf8"));
      expect(out.includes("{{")).toBe(false);
    }
  });

  test("SC-6: on-disk skills reconcile with routing roster", () => {
    const disk = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(reconcileRouting(disk).ok).toBe(true);
  });
});
