// orphan-scan.test.ts — 孤儿导出扫描的纯逻辑:注释不算引用(假活跃的根源)+ URL 不误剥。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripComments, classifySymbolReachability, scanOrphanExports } from "../scripts/orphan-scan.ts";

describe("stripComments", () => {
  test("行注释剥到行尾(连同 // 前那个空白),代码保留", () => {
    expect(stripComments("const a = 1; // uses fooBar")).toBe("const a = 1;");
  });
  test("块注释(含 TSDoc)整段剥除", () => {
    expect(stripComments("/** fooBar 是入口 */\nconst a = 1;")).toBe("\nconst a = 1;");
  });
  test("字符串里的 URL(://)不被当行注释误剥", () => {
    const line = 'const u = "https://example.com/fooBar";';
    expect(stripComments(line)).toBe(line);
  });
});

describe("classifySymbolReachability(注释盲区回归)", () => {
  /** 建临时仓:lib/ 一个导出 + 指定的引用方文件。 */
  function tmpRepo(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "sf-orphan-"));
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(join(root, rel, ".."), { recursive: true });
      writeFileSync(join(root, rel), content, "utf8");
    }
    return root;
  }

  test("只有本文件注释提到的导出 → test-only/orphan,不算 prod-used", () => {
    const root = tmpRepo({
      // 注释里点名 fooBar(当年让 freezeDecision 漏网的形态),生产代码零调用
      "lib/x.ts": "// fooBar 是消费方的一站式入口\nexport function fooBar(): number { return 1; }\n",
      "test/x.test.ts": "import { fooBar } from '../lib/x.ts';\nfooBar();\n",
    });
    try {
      const r = scanOrphanExports(root).find((s) => s.name === "fooBar");
      expect(r?.kind).toBe("test-only");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("生产代码真实调用 → prod-used", () => {
    const root = tmpRepo({
      "lib/x.ts": "export function fooBar(): number { return 1; }\n",
      "bin/y.ts": "import { fooBar } from '../lib/x.ts';\nfooBar();\n",
    });
    try {
      const r = scanOrphanExports(root).find((s) => s.name === "fooBar");
      expect(r?.kind).toBe("prod-used");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("无任何引用 → orphan", () => {
    const root = tmpRepo({ "lib/x.ts": "export function fooBar(): number { return 1; }\n" });
    try {
      const r = classifySymbolReachability(root, { name: "fooBar", file: "lib/x.ts" });
      expect(r.kind).toBe("orphan");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
