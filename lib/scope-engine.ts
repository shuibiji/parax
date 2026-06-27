/**
 * @fileoverview diff 分析核心:从文件路径析出技术栈/改动域/测试框架。
 * 被 parax-diff-scope(CLI 入口)和 parax-checklist-select(清单选择)共享。
 * 不含 CLI 入口——CLI 胶水在 bin/parax-diff-scope.ts。
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { isPlanId } from "./project-paths.ts";

/** diff 分析结果:技术栈 + 改动域 + diff行数 + 测试框架。 */
export interface DiffScope {
  /** 项目技术栈(go/node/python/…) */
  stacks: string[];
  /** 改动域(frontend/backend/auth/api/db/tests/docs/config) */
  scopes: string[];
  /** 改动行数(insertions + deletions) */
  diffLines: number;
  /** 检测到的测试框架(jest/vitest/rspec/pytest/go-test/unknown) */
  testFrameworks: string[];
  /** base 是否解析成功;false=git diff 算不出,diffLines/scopes 不可信,消费方须 fail-safe */
  baseResolved: boolean;
}

/** stack 映射:构建文件 → 技术栈名。 */
const BUILD_FILE_TO_STACK: Record<string, string> = {
  "package.json": "node",
  "tsconfig.json": "node",
  "go.mod": "go",
  "cargo.toml": "rust",
  "pyproject.toml": "python",
  "setup.py": "python",
  "requirements.txt": "python",
  gemfile: "ruby",
  "pom.xml": "java",
  "build.gradle": "java",
  "composer.json": "php",
  "pubspec.yaml": "dart",
  "cmakelists.txt": "c",
  makefile: "c",
};

/** 源码后缀 → stack 兜底(无构建文件时从 diff 文件后缀推断)。 */
const SRC_EXT_TO_STACK: Record<string, string> = {
  ".ts": "node",
  ".tsx": "node",
  ".js": "node",
  ".jsx": "node",
  ".mjs": "node",
  ".cjs": "node",
  ".mts": "node",
  ".cts": "node",
  ".go": "go",
  ".py": "python",
  ".rs": "rust",
  ".rb": "ruby",
  ".java": "java",
  ".kt": "java",
  ".scala": "java",
  ".php": "php",
  ".cs": "csharp",
  ".swift": "swift",
  ".dart": "dart",
  ".c": "c",
  ".cc": "c",
  ".cpp": "c",
  ".h": "c",
  ".hpp": "c",
  ".ex": "elixir",
  ".exs": "elixir",
  ".vue": "node",
  ".svelte": "node",
  ".astro": "node",
};

/** 测试框架 → 判定它在场的根目录配置文件。命中任一文件即认为该框架存在。 */
const TEST_FRAMEWORK_CONFIGS: Array<{ fw: string; files: string[] }> = [
  { fw: "jest", files: ["jest.config.ts", "jest.config.js", "jest.config.mjs"] },
  { fw: "vitest", files: ["vitest.config.ts", "vitest.config.js", "vitest.config.mts"] },
  { fw: "rspec", files: [".rspec", "spec/spec_helper.rb"] },
  { fw: "pytest", files: ["pytest.ini", "conftest.py", "pyproject.toml"] },
  { fw: "go-test", files: ["go.mod"] },
];

/** 递归扫描时跳过的目录:依赖/版本库/构建产物,不算源码。 */
const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "vendor",
  "coverage",
  ".next",
  ".turbo",
  "target",
  "__pycache__",
]);

/** 递归扫描最大深度(防超深目录树拖慢)。 */
const MAX_SCAN_DEPTH = 4;

/**
 * 从 diff + 全项目文件清单析出 scope/stack/diffLines/testFrameworks。
 * @param diffPaths  git diff --name-only 产生的文件路径列表
 * @param rootFiles  项目根目录的文件名列表
 * @param projectFiles 全项目文件清单(递归扫,用于 stack 检测的强兜底)
 * @param diffLines  git diff --stat 解析出的改动行数(insertions+deletions,bin 层传入)
 */
export function analyzeDiff(
  diffPaths: string[],
  rootFiles: string[],
  projectFiles: string[],
  diffLines: number,
): DiffScope {
  return {
    stacks: detectStacks(rootFiles, diffPaths, projectFiles),
    scopes: detectScopes(diffPaths),
    diffLines,
    testFrameworks: detectTestFrameworks(rootFiles),
    // 纯函数视角:输入已是解析好的文件清单,无 base 可言 → 视为已解析。
    // 取计划 tag 提交那条路(computePlanScope)0 提交时会把它覆盖成 false。
    baseResolved: true,
  };
}

/**
 * 析出一组显式文件路径相对当前树的 DiffScope(不走 git diff)。
 * 写时(implement)用:计划声明要改的文件此刻还没产生 diff,直接喂文件清单选领域规则;
 * scope/stack 检测逻辑与 git 路径完全一致,只是 diffLines 恒为 0(无 diff 概念)。
 * @param files 计划声明要改的文件路径列表
 * @param root  项目根目录(采集 rootFiles + 全项目文件清单)
 */
export function computeFileScope(files: string[], root: string): DiffScope {
  return analyzeDiff(files, rootFileNames(root), scanFiles(root), 0);
}

/** 某 plan-id 的 DiffScope:用 git log --grep 取本计划的 tag 提交,不靠整分支 base...HEAD。
 *  多计划同分支时只算本计划改动,不把别的计划 diff 算进来;提交离散也行,无需连续。
 *  baseResolved:git grep 不依赖 base 解析,但 0 提交 → diff 数据不可用 → 标 false,
 *  让下游 fail-safe(全 LOAD)而非把空 scope 当真。 */
export function computePlanScope(planId: string, root: string): DiffScope {
  if (!isPlanId(planId)) {
    throw new Error(
      `diff-scope: --plan requires a valid plan-id (USER-BRANCH-YYYYMMDD-HHMMSS), got "${planId}"`,
    );
  }
  // isPlanId 保证只含 [a-z0-9_-] 与数字,无 shell 元字符,可直接进 git log --grep。
  let files: string[], lines: number;
  try {
    files = planDiffFiles(planId, root);
    lines = planDiffLines(planId, root);
  } catch {
    // git 不可用(未安装/不在 PATH)→ 无法取 diff → baseResolved=false,让下游全 LOAD 兜底
    return {
      stacks: [],
      scopes: [],
      diffLines: 0,
      testFrameworks: [],
      baseResolved: false,
    };
  }
  return {
    ...analyzeDiff(files, rootFileNames(root), scanFiles(root), lines),
    // 0 提交→diff 算不出→不可信;有提交→数据可用
    baseResolved: files.length > 0,
  };
}

/** 取文件名的小写后缀(含点);无后缀 → "". */
function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i <= 0 ? "" : name.slice(i).toLowerCase();
}

/** 路径匹配:含任一子串(haystack 小写化后 includes)。 */
function matchesAny(path: string, needles: string[]): boolean {
  const lower = path.toLowerCase();
  return needles.some((n) => lower.includes(n.toLowerCase()));
}

/** 路径匹配通配:含任一 glob-like 子串(lowercase)。 */
function globAny(path: string, patterns: string[]): boolean {
  const lower = path.toLowerCase();
  return patterns.some((p) => {
    const l = p.toLowerCase();
    if (l.startsWith("*/")) {
      return lower.includes(l.slice(2));
    }
    if (l.endsWith("/*")) {
      return lower.includes(l.slice(0, -2));
    }
    return lower.includes(l);
  });
}

/**
 * 逐文件判 scope(top-down,先命中的先定,同一文件可命中多 scope)。
 * 返回去重排序的 scope 列表。
 */
function detectScopes(diffPaths: string[]): string[] {
  const s = new Set<string>();

  for (const path of diffPaths) {
    const ext = extensionOf(path);
    const base = path.split("/").pop() ?? path;
    let fileIsFrontend = false;

    // extensionOf 只返回末段后缀(".css"),故 ".module.css" 永不匹配,不入此表
    if ([".css", ".scss", ".less", ".sass", ".pcss"].includes(ext)) {
      s.add("frontend");
      fileIsFrontend = true;
    }
    if ([".tsx", ".jsx", ".vue", ".svelte", ".astro"].includes(ext)) {
      s.add("frontend");
      fileIsFrontend = true;
    }
    if ([".erb", ".haml", ".slim", ".hbs", ".ejs"].includes(ext)) {
      s.add("frontend");
      fileIsFrontend = true;
    }
    if (ext === ".html") {
      s.add("frontend");
      fileIsFrontend = true;
    }
    if (base.startsWith("tailwind.config.") || base.startsWith("postcss.config.")) {
      s.add("frontend");
      fileIsFrontend = true;
    }
    if (
      globAny(path, [
        "app/views/*",
        "*/components/*",
        "styles/*",
        "css/*",
        "app/assets/stylesheets/*",
      ])
    ) {
      s.add("frontend");
      fileIsFrontend = true;
    }

    if (
      matchesAny(base, [
        "prompt_builder",
        "generation_service",
        "writer_service",
        "designer_service",
      ])
    ) {
      s.add("prompts");
    }
    if (matchesAny(base, ["evaluator", "scorer", "classifier_service", "analyzer"])) {
      s.add("prompts");
    }
    if (
      matchesAny(base, ["voice", "writing", "prompt", "token"]) &&
      [".rb", ".py", ".ts"].includes(ext)
    ) {
      s.add("prompts");
    }
    if (globAny(path, ["app/services/chat_tools/*", "app/services/x_thread_tools/*"])) {
      s.add("prompts");
    }
    if (path.includes("config/system_prompts/")) {
      s.add("prompts");
    }

    if (matchesAny(base, [".test.", ".spec.", "_test.", "_spec."])) {
      s.add("tests");
    }
    if (globAny(path, ["test/*", "tests/*", "spec/*", "__tests__/*", "cypress/*", "e2e/*"])) {
      s.add("tests");
    }

    if (ext === ".md") {
      s.add("docs");
    }

    if (
      ["package.json", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb"].includes(base)
    ) {
      s.add("config");
    }
    if (["gemfile", "gemfile.lock"].includes(base.toLowerCase())) {
      s.add("config");
    }
    if ([".yml", ".yaml"].includes(ext)) {
      s.add("config");
    }
    if (path.startsWith(".github/")) {
      s.add("config");
    }
    if (
      ["requirements.txt", "pyproject.toml", "go.mod", "cargo.toml", "composer.json"].includes(base)
    ) {
      s.add("config");
    }

    if (
      globAny(path, [
        "migrations/*",
        "db/migrate/*",
        "*/migrations/*",
        "alembic/*",
        "prisma/migrations/*",
      ])
    ) {
      s.add("db");
    }
    if ([".sql", ".prisma"].includes(ext)) {
      s.add("db");
    }

    if (matchesAny(path, ["controller", "route", "endpoint", "/api/"]) || path.startsWith("api/")) {
      s.add("api");
    }
    if ([".graphql", ".gql"].includes(ext)) {
      s.add("api");
    }
    if (matchesAny(base, ["openapi.", "swagger."]) && [".yml", ".yaml", ".json"].includes(ext)) {
      s.add("api");
    }

    if (matchesAny(base, ["auth", "session", "jwt", "oauth", "permission", "role"])) {
      s.add("auth");
    }

    if (!fileIsFrontend) {
      const backendExts = [
        ".rb",
        ".py",
        ".go",
        ".rs",
        ".java",
        ".php",
        ".ex",
        ".exs",
        ".ts",
        ".js",
        ".mjs",
        ".cjs",
        ".mts",
        ".cts",
      ];
      if (backendExts.includes(ext)) {
        s.add("backend");
      }
    }
  }

  return [...s].sort();
}

/** 项目技术栈:先看根目录构建文件,空了用全项目文件后缀兜底,再空了用 diff 文件后缀兜底。 */
function detectStacks(rootFiles: string[], diffPaths: string[], projectFiles: string[]): string[] {
  const stacks = new Set<string>();
  for (const name of rootFiles) {
    const s = BUILD_FILE_TO_STACK[name.toLowerCase()];
    if (s) {
      stacks.add(s);
    }
  }
  if (stacks.size === 0) {
    for (const name of projectFiles) {
      const s = SRC_EXT_TO_STACK[extensionOf(name)];
      if (s) {
        stacks.add(s);
      }
    }
  }
  if (stacks.size === 0) {
    for (const p of diffPaths) {
      const s = SRC_EXT_TO_STACK[extensionOf(p)];
      if (s) {
        stacks.add(s);
      }
    }
  }
  return [...stacks].sort();
}

/** 检测根目录在场的测试框架(命中配置文件即算)。 */
function detectTestFrameworks(rootFiles: string[]): string[] {
  const fws = new Set<string>();
  for (const { fw, files } of TEST_FRAMEWORK_CONFIGS) {
    if (files.some((f) => rootFiles.includes(f))) {
      fws.add(fw);
    }
  }
  return fws.size ? [...fws].sort() : [];
}

/** 递归扫项目目录:最多 MAX_SCAN_DEPTH 层深,剔除忽略目录与隐藏目录。 */
function scanFiles(root: string, depth = 0): string[] {
  if (depth > MAX_SCAN_DEPTH) {
    return [];
  }
  let out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORE_DIRS.has(e.name) && !e.name.startsWith(".")) {
        out = out.concat(scanFiles(`${root}/${e.name}`, depth + 1));
      }
    } else {
      out.push(e.name);
    }
  }
  return out;
}

/** 项目根目录的文件名列表(只取文件,不含子目录)。 */
function rootFileNames(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/** 某 plan-id 的所有 tag 提交触及的文件(去重)。--fixed-strings 让 [plan-id] 字面匹配。 */
function planDiffFiles(planId: string, root: string): string[] {
  try {
    const out = execFileSync("git", ["-C", root, "log", "--grep", `[${planId}]`, "--fixed-strings", "--name-only", "--format="], { encoding: "utf8" });
    return [...new Set(out.trim().split("\n").filter(Boolean))];
  } catch {
    return [];
  }
}

/** 某 plan-id 的所有 tag 提交的累计改动行数(各提交 numstat 的 added+deleted 之和)。 */
function planDiffLines(planId: string, root: string): number {
  try {
    const out = execFileSync("git", ["-C", root, "log", "--grep", `[${planId}]`, "--fixed-strings", "--numstat", "--format="], { encoding: "utf8" });
    let total = 0;
    for (const line of out.trim().split("\n")) {
      // 二进制文件是 -\t-\t,不匹配 → 不计行
      const m = line.match(/^(\d+)\t(\d+)\t/);
      if (m) {
        total += parseInt(m[1]!, 10) + parseInt(m[2]!, 10);
      }
    }
    return total;
  } catch {
    return 0;
  }
}
