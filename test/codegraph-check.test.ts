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

describe("probeCodegraphStaleness (freshness)", () => {
  test("db newer than git HEAD → not stale", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 1000n,
      () => 2000n,
    );
    expect(r.stale).toBe(false);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("db older than git HEAD → stale (exit 2)", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 2000n,
      () => 1000n,
    );
    expect(r.available).toBe(true);
    expect(r.stale).toBe(true);
    expect(r.exitCode).toBe(2);
  });

  test("no git repo → skip staleness, stale=undefined", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => null,
      () => 2000n,
    );
    expect(r.available).toBe(true);
    expect(r.stale).toBeUndefined();
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("db mtime equals HEAD → not stale", () => {
    const r = probeCodegraphStaleness("/tmp",
      () => 2000n,
      () => 2000n,
    );
    expect(r.stale).toBe(false);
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
