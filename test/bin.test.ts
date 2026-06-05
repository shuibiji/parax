// bin.test.ts — P1 src/bin 命令层测试(SC-1/2/3/4/7/8)。
// 每个命令用 Bun.spawn 真起进程,断退出码 + stdout(对标场景 S2.2/S3.1-3/S4.1-2)。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verdictToExit } from "../src/bin/exit.ts";

/** bin 命令绝对路径(import.meta.dir = test/,上溯到 src/bin/)。 */
const BIN = (f: string): string => join(import.meta.dir, "..", "src", "bin", f);

/** 起一个 bin 子进程,收集 stdout + 退出码。 */
async function run(file: string, args: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(["bun", BIN(file), ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, out: out.trim() };
}

describe("src/bin/exit verdictToExit (S3.3)", () => {
  test("PASS→0, FAIL→1", () => {
    expect(verdictToExit("PASS")).toBe(0);
    expect(verdictToExit("FAIL")).toBe(1);
  });
});

describe("src/bin/sf-slug (S4.1/S4.2)", () => {
  test("git URL → owner-repo", async () => {
    const { code, out } = await run("sf-slug.ts", ["git@github.com:owner/repo.git"]);
    expect(code).toBe(0);
    expect(out).toBe("owner-repo");
  });
  test("empty → unknown", async () => {
    const { out } = await run("sf-slug.ts", [""]);
    expect(out).toBe("unknown");
  });
});

describe("src/bin/sf-name (S2.2)", () => {
  test("design slots → type-last filename", async () => {
    const { code, out } = await run("sf-name.ts", ["design", "20260605T120000", "289103", "wjq", "feat"]);
    expect(code).toBe(0);
    expect(out).toBe("20260605T120000-289103-wjq-feat-design.md");
  });
  test("illegal type → non-zero exit", async () => {
    const { code } = await run("sf-name.ts", ["report", "20260605T120000", "289103", "wjq", "feat"]);
    expect(code).not.toBe(0);
  });
});

describe("src/bin/sf-gate (S3.1/S3.2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-gate-"));
  const withScen = join(dir, "ok.md");
  const noScen = join(dir, "missing.md");
  writeFileSync(withScen, "## Approach Assessment\nx\n## Scenarios\ny\n");
  writeFileSync(noScen, "## Approach Assessment\nx\n");

  test("implement code=true with scenarios → exit 0", async () => {
    const { code } = await run("sf-gate.ts", ["implement", withScen, "--code"]);
    expect(code).toBe(0);
  });
  test("implement code=true without scenarios → exit 1", async () => {
    const { code } = await run("sf-gate.ts", ["implement", noScen, "--code"]);
    expect(code).toBe(1);
  });
});
