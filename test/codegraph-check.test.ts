// codegraph-check.test.ts — codegraph probe: db existence + freshness + language.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  probeCodegraphDb,
  probeCodegraphStaleness,
  probeCodegraphLanguages,
} from "../skills/codegraph/scripts/check.ts";
import { CHECK_RESULT } from "../lib/external-check.ts";

function tmpRepo(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "sf-cg-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("probeCodegraphDb (DB existence)", () => {
  test(".codegraph/ with db → available", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      mkdirSync(join(dir, ".codegraph"));
      writeFileSync(join(dir, ".codegraph", "codegraph.db"), "fake-db", "utf8");
      const r = probeCodegraphDb(dir);
      expect(r.available).toBe(true);
      expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
    } finally { cleanup(); }
  });

  test("no .codegraph/ dir → not-initialized (exit 1)", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      const r = probeCodegraphDb(dir);
      expect(r.available).toBe(false);
      expect(r.exitCode).toBe(CHECK_RESULT.NOT_INSTALLED);
      expect(r.reason).toContain(".codegraph/");
    } finally { cleanup(); }
  });

  test(".codegraph/ exists but no db inside → not-initialized (exit 1)", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      mkdirSync(join(dir, ".codegraph"));
      const r = probeCodegraphDb(dir);
      expect(r.available).toBe(false);
      expect(r.exitCode).toBe(CHECK_RESULT.NOT_INSTALLED);
    } finally { cleanup(); }
  });
});

describe("probeCodegraphStaleness (freshness via newest source mtime)", () => {
  // 第二参 = newestSrcMtimeFn(工作区最新源文件 mtime), 第三参 = dbMtimeFn(索引 mtime)。

  test("db newer than newest source → not stale", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 1000n,  // newest source mtime
      () => 2000n,  // db mtime
    );
    expect(r.stale).toBe(false);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("a source file newer than db → stale (exit 2)", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 2000n,  // newest source mtime
      () => 1000n,  // db mtime
    );
    expect(r.available).toBe(true);
    expect(r.stale).toBe(true);
    expect(r.exitCode).toBe(2);
  });

  test("db mtime equals newest source → not stale", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 2000n,
      () => 2000n,
    );
    expect(r.stale).toBe(false);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("newestSrcMtimeFn returns null (no git / empty) → skip, exit 0", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => null,
      () => 2000n,
    );
    expect(r.available).toBe(true);
    expect(r.stale).toBeUndefined();
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("newestSrcMtimeFn throws → skip, exit 0, not propagated", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => { throw new Error("git boom"); },
      () => 2000n,
    );
    expect(r.available).toBe(true);
    expect(r.stale).toBeUndefined();
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("dbMtimeFn throws (missing db) → skip, exit 0, not thrown", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 2000n,
      () => { throw new Error("db missing"); },
    );
    expect(r.available).toBe(true);
    expect(r.stale).toBeUndefined();
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });
});

describe("probeCodegraphLanguages (grammar detection)", () => {
  test(".codegraph/ with .wasm files → detected languages", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      const cg = join(dir, ".codegraph");
      mkdirSync(cg);
      writeFileSync(join(cg, "tree-sitter-typescript.wasm"), "", "utf8");
      writeFileSync(join(cg, "tree-sitter-python.wasm"), "", "utf8");
      const r = probeCodegraphLanguages(dir);
      expect(r.available).toBe(true);
      expect(r.languages).toContain("typescript");
      expect(r.languages).toContain("python");
      expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
    } finally { cleanup(); }
  });

  test("no .wasm files → empty language list, still available", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      mkdirSync(join(dir, ".codegraph"));
      const r = probeCodegraphLanguages(dir);
      expect(r.available).toBe(true);
      expect(r.languages).toEqual([]);
    } finally { cleanup(); }
  });

  test("no .codegraph/ → languages undefined, still available", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      const r = probeCodegraphLanguages(dir);
      expect(r.available).toBe(true);
      expect(r.languages).toBeUndefined();
    } finally { cleanup(); }
  });
});
