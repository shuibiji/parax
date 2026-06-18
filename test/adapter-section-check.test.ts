/**
 * @fileoverview repo-check 两个纯函数测试:
 *   adapterSectionGaps(adapter 9 段 + 标记)、topLevelVersionOffenders(顶层 version)。
 * 都用内联 fixture,不读真实构建产物(避开 test-before-build 顺序坑)。
 */
import { describe, expect, test } from "bun:test";
import {
  adapterSectionGaps,
  topLevelVersionOffenders,
  rawCodexExecOffenders,
  REQUIRED_ADAPTER_SECTIONS,
  ADAPTER_ROSTER,
} from "../scripts/repo-check.ts";

describe("rawCodexExecOffenders", () => {
  test("模板里裸调 codex exec → offender", () => {
    expect(rawCodexExecOffenders([{ path: "skills/plan/SKILL.md.tmpl", content: "run `codex exec` here" }]))
      .toEqual(["skills/plan/SKILL.md.tmpl"]);
  });
  test("run.ts 自身允许 codex exec", () => {
    expect(rawCodexExecOffenders([{ path: "bin/codex-run.ts", content: "Bun.spawnSync([\"codex\",\"exec\"])" }]))
      .toEqual([]);
  });
  test("不含 codex exec 的模板 → 干净", () => {
    expect(rawCodexExecOffenders([{ path: "skills/x/SKILL.md.tmpl", content: "use run.ts adapter" }]))
      .toEqual([]);
  });
});

/** 拼一个含全部 9 段(均在第一个 Step 之前)+ adapter 标记的合法 skill 正文。 */
function fullAdapter(): string {
  const fm = "---\nname: x\nmetadata:\n  sf-type: adapter\n---\n";
  const secs = REQUIRED_ADAPTER_SECTIONS.map((s) => `## ${s}\nbody\n`).join("\n");
  return `${fm}\n${secs}\n## Step 0 — Probe\nbody\n`;
}

describe("adapterSectionGaps", () => {
  test("两个名册 adapter 都齐全 → 无缺口", () => {
    const skills = [
      { skill: "codegraph", content: fullAdapter() },
      { skill: "codegraph", content: fullAdapter() },
    ];
    expect(adapterSectionGaps(skills)).toEqual([]);
  });

  test("名册内 skill 缺某段 → 报告该段", () => {
    const broken = fullAdapter().replace("## Module Index\nbody\n", "");
    const skills = [
      { skill: "codegraph", content: broken },
      { skill: "codegraph", content: fullAdapter() },
    ];
    const gaps = adapterSectionGaps(skills);
    expect(gaps.some((g) => g.skill === "codegraph" && g.missing.includes("Module Index"))).toBe(true);
  });

  test("名册内 skill 缺 adapter 标记 → 报告缺标记", () => {
    const noMarker = fullAdapter().replace("metadata:\n  sf-type: adapter\n", "");
    const skills = [
      { skill: "codegraph", content: noMarker },
      { skill: "codegraph", content: fullAdapter() },
    ];
    const gaps = adapterSectionGaps(skills);
    expect(gaps.some((g) => g.skill === "codegraph" && g.missing.includes("sf-type:adapter"))).toBe(true);
  });

  test("段标题只出现在代码块里 → 仍判缺失(防 false-green)", () => {
    const fenced = fullAdapter().replace(
      "## Module Index\nbody\n",
      "```\n## Module Index\n```\n",
    );
    const skills = [
      { skill: "codegraph", content: fenced },
      { skill: "codegraph", content: fullAdapter() },
    ];
    const gaps = adapterSectionGaps(skills);
    expect(gaps.some((g) => g.skill === "codegraph" && g.missing.includes("Module Index"))).toBe(true);
  });

  test("标题带尾空格 → 仍算存在(防 false-red)", () => {
    const trailing = fullAdapter().replace("## Module Index\n", "## Module Index   \n");
    const skills = [
      { skill: "codegraph", content: trailing },
      { skill: "codegraph", content: fullAdapter() },
    ];
    expect(adapterSectionGaps(skills)).toEqual([]);
  });

  test("段落出现在第一个 Step 之后 → 判缺失(必须在 Step 之前)", () => {
    const fm = "---\nname: x\nmetadata:\n  sf-type: adapter\n---\n";
    const eight = REQUIRED_ADAPTER_SECTIONS.slice(0, 8).map((s) => `## ${s}\nb\n`).join("\n");
    const last = REQUIRED_ADAPTER_SECTIONS[8] ?? "Script Fallback";
    const content = `${fm}\n${eight}\n## Step 0\nx\n## ${last}\nafter\n`;
    const skills = [
      { skill: "codegraph", content },
      { skill: "codegraph", content: fullAdapter() },
    ];
    const gaps = adapterSectionGaps(skills);
    expect(gaps.some((g) => g.skill === "codegraph" && g.missing.includes(last))).toBe(true);
  });

  test("非名册 skill 即使缺段也忽略", () => {
    const skills = [
      { skill: "codegraph", content: fullAdapter() },
      { skill: "codegraph", content: fullAdapter() },
      { skill: "plan", content: "## nothing\n" },
    ];
    expect(adapterSectionGaps(skills)).toEqual([]);
  });

  test("ROSTER 含 codegraph", () => {
    expect(ADAPTER_ROSTER).toContain("codegraph");
    expect(ADAPTER_ROSTER).toContain("codegraph");
  });
});

describe("topLevelVersionOffenders", () => {
  test("frontmatter 顶层有 version → offender", () => {
    const c = "---\nname: x\nversion: 1.0.0\nmetadata:\n  sf-type: adapter\n---\nbody\n";
    expect(topLevelVersionOffenders([{ skill: "codegraph", content: c }])).toEqual(["codegraph"]);
  });

  test("version 在 metadata 下 → 不算 offender", () => {
    const c = "---\nname: x\nmetadata:\n  version: \"1.0.0\"\n---\nbody\n";
    expect(topLevelVersionOffenders([{ skill: "codegraph", content: c }])).toEqual([]);
  });

  test("version: 只出现在正文示例 → 不算 offender(只解析 frontmatter)", () => {
    const c = "---\nname: x\nmetadata:\n  sf-type: adapter\n---\nexample:\nversion: 9.9.9\n";
    expect(topLevelVersionOffenders([{ skill: "codegraph", content: c }])).toEqual([]);
  });
});
