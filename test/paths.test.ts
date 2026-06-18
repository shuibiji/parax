/**
 * @fileoverview 项目级路径:slug 消毒(防目录逃逸)+ 散文件路径。
 */
import { describe, expect, test } from "bun:test";
import { projectDir, DATA_ROOT } from "../lib/paths.ts";
import { learningsPath } from "../bin/learnings.ts";

describe("projectDir(slug 消毒)", () => {
  test("正常 slug 原样落位", () => {
    expect(projectDir("owner-repo")).toBe(`${DATA_ROOT}/projects/owner-repo`);
  });
  test("../ 逃逸被消毒,出不了 projects 根", () => {
    expect(projectDir("../../etc")).not.toContain("..");
  });
  test("纯点号 → unknown(不落到 projects 自身)", () => {
    expect(projectDir("...")).toBe(`${DATA_ROOT}/projects/unknown`);
  });
  test("非法字符 → 横线", () => {
    expect(projectDir("a b/c")).toBe(`${DATA_ROOT}/projects/a-b-c`);
  });
});

describe("learningsPath", () => {
  test("项目级唯一散文件挂在项目目录下", () => {
    expect(learningsPath("p")).toBe(`${DATA_ROOT}/projects/p/learnings.jsonl`);
  });
});
