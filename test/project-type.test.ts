/**
 * @fileoverview 项目类型判定纯逻辑测试:构建文件强证据 + 源码/文档占比 + subtype。
 */
import { describe, expect, test } from "bun:test";
import { classifyFiles } from "../lib/project-type.ts";

describe("classifyFiles", () => {
  test("有构建文件 → software", () => {
    const r = classifyFiles(["a.md", "b.md"], ["package.json"]);
    expect(r.type).toBe("software");
    expect(r.evidence.buildFiles).toEqual(["package.json"]);
  });
  test("无构建文件但源码占多 → software", () => {
    const r = classifyFiles(["a.ts", "b.ts", "c.ts", "readme.md"], []);
    expect(r.type).toBe("software");
    expect(r.evidence.byExtension[".ts"]).toBe(3);
  });
  test("纯文档(.md)→ document + subtype markdown", () => {
    const r = classifyFiles(["intro.md", "guide.md", "spec.md"], []);
    expect(r.type).toBe("document");
    expect(r.subtype).toBe("markdown");
  });
  test("纯 PDF → document + subtype pdf", () => {
    const r = classifyFiles(["paper.pdf", "ref.pdf"], []);
    expect(r.type).toBe("document");
    expect(r.subtype).toBe("pdf");
  });
  test("源码=文档 → mixed", () => {
    const r = classifyFiles(["a.ts", "b.md"], []);
    expect(r.type).toBe("mixed");
  });
  test("文档远多于源码 + 有构建文件 → mixed(夹带脚本的书仓)", () => {
    const docs = Array.from({ length: 20 }, (_, i) => `ch${i}.md`);
    const r = classifyFiles([...docs, "example.py"], ["pyproject.toml"]);
    expect(r.type).toBe("mixed");
  });
  test("文档远多于源码 + 有构建文件 + 零源码 → document", () => {
    const docs = Array.from({ length: 20 }, (_, i) => `ch${i}.md`);
    const r = classifyFiles(docs, ["package.json"]);
    expect(r.type).toBe("document");
  });
  test("空仓边界 → software(默认,不打断)", () => {
    expect(classifyFiles([], []).type).toBe("software");
  });
  test("software 时 subtype 为 null", () => {
    expect(classifyFiles(["a.ts"], ["package.json"]).subtype).toBeNull();
  });
  test("后缀大小写不敏感", () => {
    expect(classifyFiles(["A.TS", "B.Ts"], []).type).toBe("software");
  });
});
