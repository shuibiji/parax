// hook-shells.test.ts — 两个 PreToolUse hook 外壳的黑盒契约(stdin JSON → stdout JSON)。
// 判定内核在 lib/hooks.ts 已单测;这里锁的是线缆格式 + 外壳自有的 I/O 损坏分支。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CAREFUL = join(import.meta.dir, "..", "bin", "sf-careful-check.ts");
const FREEZE = join(import.meta.dir, "..", "bin", "sf-freeze-check.ts");

/** 喂 stdin 跑 hook 外壳,返回 stdout 解析后的 decision 对象。 */
async function runHook(bin: string, stdin: string, home?: string): Promise<Record<string, unknown>> {
  const proc = Bun.spawn(["bun", bin], {
    stdin: "pipe", stdout: "pipe", stderr: "pipe",
    env: home ? { ...process.env, HOME: home } : process.env,
  });
  proc.stdin.write(stdin);
  await proc.stdin.end();
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  return JSON.parse(out);
}

describe("sf-careful-check 外壳契约", () => {
  test("无害命令 → 空对象放行", async () => {
    const d = await runHook(CAREFUL, JSON.stringify({ tool_input: { command: "ls -la" } }));
    expect(d).toEqual({});
  });
  test("破坏性命令 → ask + 文案含命令(文案出处 = lib carefulDecision)", async () => {
    const d = await runHook(CAREFUL, JSON.stringify({ tool_input: { command: "rm -rf /data" } }));
    expect(d["permissionDecision"]).toBe("ask");
    expect(String(d["message"])).toContain("rm -rf /data");
  });
  test("payload 损坏 → 放行(careful 是软闸,拦错正常命令代价更高)", async () => {
    const d = await runHook(CAREFUL, "not json at all");
    expect(d).toEqual({});
  });
});

describe("sf-freeze-check 外壳契约", () => {
  /** 建临时 HOME;state = undefined 不建状态文件,"" 建空文件,其余写为边界。 */
  function homeWith(state?: string): string {
    const home = mkdtempSync(join(tmpdir(), "sf-freeze-home-"));
    if (state !== undefined) {
      mkdirSync(join(home, ".strictest-father"), { recursive: true });
      writeFileSync(join(home, ".strictest-father", "freeze-dir.txt"), state, "utf8");
    }
    return home;
  }
  const payload = (p: string): string => JSON.stringify({ tool_input: { file_path: p } });

  test("未冻结(无状态文件)→ 放行", async () => {
    const home = homeWith();
    try {
      expect(await runHook(FREEZE, payload("/anywhere/x.ts"), home)).toEqual({});
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("冻结中 + 写边界内 → 放行", async () => {
    const home = homeWith("/p/src");
    try {
      expect(await runHook(FREEZE, payload("/p/src/a.ts"), home)).toEqual({});
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("冻结中 + 写边界外 → deny + 文案含边界(文案出处 = lib freezeDecision)", async () => {
    const home = homeWith("/p/src");
    try {
      const d = await runHook(FREEZE, payload("/p/other.ts"), home);
      expect(d["permissionDecision"]).toBe("deny");
      expect(String(d["message"])).toContain("/p/src");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("状态文件存在但为空(损坏)→ deny,不当未冻结放行", async () => {
    const home = homeWith("");
    try {
      const d = await runHook(FREEZE, payload("/anywhere/x.ts"), home);
      expect(d["permissionDecision"]).toBe("deny");
      expect(String(d["message"])).toContain("corrupted");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("payload 损坏 → deny(freeze 是硬闸,fail-closed)", async () => {
    const home = homeWith("/p/src");
    try {
      const d = await runHook(FREEZE, "garbage", home);
      expect(d["permissionDecision"]).toBe("deny");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("写状态文件自身 → 放行(否则没法解冻)", async () => {
    const home = homeWith("/p/src");
    try {
      const state = join(home, ".strictest-father", "freeze-dir.txt");
      expect(await runHook(FREEZE, payload(state), home)).toEqual({});
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});
