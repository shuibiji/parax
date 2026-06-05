// I1 substrate 测试:store(fs + jsonl 兜底 + ~ 展开 + 段覆写)/ slug / config。
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { expandTilde, readText, writeText, readJsonl, appendJsonl, upsertSection } from "../src/store.ts";
import { slugify } from "../src/slug.ts";
import { configGet, configSet } from "../src/config.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-substrate-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("store.expandTilde", () => {
  test("~/x → $HOME/x", () => expect(expandTilde("~/.strictest-father/x")).toBe(`${homedir()}/.strictest-father/x`));
  test("absolute path unchanged", () => expect(expandTilde("/tmp/x")).toBe("/tmp/x"));
});

describe("store.readJsonl (F1 + 坏行)", () => {
  test("S10.1 missing file → []", () => expect(readJsonl(join(dir, "nope.jsonl"))).toEqual([]));
  test("empty file → []", () => {
    const p = join(dir, "e.jsonl");
    writeFileSync(p, "");
    expect(readJsonl(p)).toEqual([]);
  });
  test("malformed middle line skipped, rest kept", () => {
    const p = join(dir, "m.jsonl");
    writeFileSync(p, '{"a":1}\n{bad\n{"b":2}\n');
    expect(readJsonl(p)).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

describe("store.appendJsonl roundtrip", () => {
  test("append then read returns records in order; mkdir -p nested", () => {
    const p = join(dir, "nested", "deep", "t.jsonl");
    appendJsonl(p, { n: 1 });
    appendJsonl(p, { n: 2 });
    expect(readJsonl(p)).toEqual([{ n: 1 }, { n: 2 }]);
  });
});

describe("store text + upsertSection", () => {
  test("writeText then readText roundtrip", () => {
    const p = join(dir, "d.md");
    writeText(p, "# Doc\n");
    expect(readText(p)).toBe("# Doc\n");
  });
  test("upsertSection appends when header absent", () => {
    const out = upsertSection("# Doc\n\n## A\nbody\n", "## B", "new b");
    expect(out).toContain("## B\nnew b");
    expect(out).toContain("## A\nbody");
  });
  test("upsertSection replaces body when header present (no duplicate header)", () => {
    const out = upsertSection("## A\nold\n\n## C\nc\n", "## A", "fresh");
    expect(out).toContain("## A\nfresh");
    expect(out).not.toContain("old");
    expect((out.match(/^## A$/gm) ?? []).length).toBe(1);
    expect(out).toContain("## C\nc"); // 不动其它段
  });
});

describe("slug.slugify", () => {
  test("github url → owner_repo style slug", () => expect(slugify("git@github.com:acme/My.Repo.git")).toBe("acme-my.repo"));
  test("plain dir name sanitized", () => expect(slugify("My Project!")).toBe("my-project"));
  test("empty → unknown", () => expect(slugify("")).toBe("unknown"));
});

describe("config get/set (global JSON)", () => {
  test("set then get roundtrip", () => {
    const cfg = join(dir, "config.json");
    configSet("explain_level", "terse", cfg);
    expect(configGet("explain_level", cfg)).toBe("terse");
  });
  test("get missing key → undefined", () => {
    expect(configGet("nope", join(dir, "config.json"))).toBeUndefined();
  });
});
