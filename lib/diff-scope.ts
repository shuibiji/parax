/**
 * @fileoverview 从 git diff 文件名清单析出 stack(技术栈)与 scope(改动域)。
 * scope 检测逐文件 case 匹配(top-down,该先测的先测)。
 * 纯逻辑:不碰 fs/git,便于单测;IO 层住 bin/diff-scope.ts。
 */

/** diff 分析结果:技术栈 + 改动域 + diff行数 + 测试框架。 */
export interface DiffScope {
  stacks: string[];    // 项目技术栈(go/node/python/…)
  scopes: string[];    // 改动域(frontend/backend/auth/api/db/tests/docs/config)
  diffLines: number;   // 改动行数(insertions + deletions)
  testFw: string[];    // 检测到的测试框架(jest/vitest/rspec/pytest/go-test/unknown)
}

// ══ stack 映射:构建文件 → 技术栈名 ────────────────────────────────────────────
const BUILD_FILE_TO_STACK: Record<string, string> = {
  "package.json":        "node",
  "tsconfig.json":       "node",
  "go.mod":              "go",
  "cargo.toml":          "rust",
  "pyproject.toml":      "python",
  "setup.py":            "python",
  "requirements.txt":    "python",
  "gemfile":             "ruby",
  "pom.xml":             "java",
  "build.gradle":        "java",
  "composer.json":       "php",
  "pubspec.yaml":        "dart",
  "cmakelists.txt":      "c",
  "makefile":            "c",
};

// 源码后缀 → stack 兜底(无构建文件时从 diff 文件后缀推断)。
const SRC_EXT_TO_STACK: Record<string, string> = {
  ".ts": "node", ".tsx": "node", ".js": "node", ".jsx": "node",
  ".mjs": "node", ".cjs": "node", ".mts": "node", ".cts": "node",
  ".go": "go",
  ".py": "python",
  ".rs": "rust",
  ".rb": "ruby",
  ".java": "java", ".kt": "java", ".scala": "java",
  ".php": "php",
  ".cs": "csharp",
  ".swift": "swift",
  ".dart": "dart",
  ".c": "c", ".cc": "c", ".cpp": "c", ".h": "c", ".hpp": "c",
  ".ex": "elixir", ".exs": "elixir",
  ".vue": "node", ".svelte": "node", ".astro": "node",
};

// ══ scope 检测:逐文件 case 匹配(top-down,先命中的先定) ───────────────────────

/** 取文件名的小写后缀(含点);无后缀 → "". */
function extOf(name: string): string {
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
    if (l.startsWith("*/"))  { return lower.includes(l.slice(2)); }
    if (l.endsWith("/*"))   { return lower.includes(l.slice(0, -2)); }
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
    const ext = extOf(path);
    const base = path.split("/").pop() ?? path;

    // ═══ 1. FRONTEND ═══
    // 前端样式
    if ([".css",".scss",".less",".sass",".pcss",".module.css",".module.scss"].includes(ext)) { s.add("frontend"); }
    // 前端组件框架
    if ([".tsx",".jsx",".vue",".svelte",".astro"].includes(ext)) { s.add("frontend"); }
    // 模板
    if ([".erb",".haml",".slim",".hbs",".ejs"].includes(ext)) { s.add("frontend"); }
    // HTML
    if (ext === ".html") { s.add("frontend"); }
    // 前端配置/路径
    if (base.startsWith("tailwind.config.") || base.startsWith("postcss.config.")) { s.add("frontend"); }
    if (globAny(path, ["app/views/*","*/components/*","styles/*","css/*","app/assets/stylesheets/*"])) { s.add("frontend"); }

    // ═══ 2. PROMPTS(生成代码/prompt/评估服务) ═══
    if (matchesAny(base, ["prompt_builder","generation_service","writer_service","designer_service"])) { s.add("prompts"); }
    if (matchesAny(base, ["evaluator","scorer","classifier_service","analyzer"])) { s.add("prompts"); }
    if (matchesAny(base, ["voice","writing","prompt","token"]) && [".rb",".py",".ts"].includes(ext)) { s.add("prompts"); }
    if (globAny(path, ["app/services/chat_tools/*","app/services/x_thread_tools/*"])) { s.add("prompts"); }
    if (path.includes("config/system_prompts/")) { s.add("prompts"); }

    // ═══ 3. TESTS ═══
    if (matchesAny(base, [".test.",".spec.","_test.","_spec."])) { s.add("tests"); }
    if (globAny(path, ["test/*","tests/*","spec/*","__tests__/*","cypress/*","e2e/*"])) { s.add("tests"); }

    // ═══ 4. DOCS ═══
    if (ext === ".md") { s.add("docs"); }

    // ═══ 5. CONFIG ═══
    if (["package.json","package-lock.json","yarn.lock","bun.lock","bun.lockb"].includes(base)) { s.add("config"); }
    if (["gemfile","gemfile.lock"].includes(base.toLowerCase())) { s.add("config"); }
    if ([".yml",".yaml"].includes(ext)) { s.add("config"); }
    if (path.startsWith(".github/")) { s.add("config"); }
    if (["requirements.txt","pyproject.toml","go.mod","cargo.toml","composer.json"].includes(base)) { s.add("config"); }

    // ═══ 6. MIGRATIONS ═══
    if (globAny(path, ["migrations/*","db/migrate/*","*/migrations/*","alembic/*","prisma/migrations/*"])) { s.add("db"); }
    if ([".sql",".prisma"].includes(ext)) { s.add("db"); } // SQL/prisma 无论路径

    // ═══ 7. API ═══
    if (matchesAny(path, ["controller","route","endpoint","/api/"]) || path.startsWith("api/")) { s.add("api"); }
    if ([".graphql",".gql"].includes(ext)) { s.add("api"); }
    if (matchesAny(base, ["openapi.","swagger."]) && [".yml",".yaml",".json"].includes(ext)) { s.add("api"); }

    // ═══ 8. AUTH ═══
    if (matchesAny(base, ["auth","session","jwt","oauth","permission","role"])) { s.add("auth"); }

    // ═══ 9. BACKEND(源码后缀,且还没被前端命中) ═══
    // 非前端组件 TS/JS 就算 backend
    if (!s.has("frontend")) {
      const backendExts = [".rb",".py",".go",".rs",".java",".php",".ex",".exs",
                           ".ts",".js",".mjs",".cjs",".mts",".cts"];
      if (backendExts.includes(ext)) { s.add("backend"); }
    }
  }

  return [...s].sort();
}

// ══ stack 检测(构建文件 + 全项目源码后缀:project-type 递归扫能力并入) ═════

function detectStacks(rootFiles: string[], diffPaths: string[], projectFiles: string[]): string[] {
  const stacks = new Set<string>();

  // 强信号:项目根构建文件(看全项目,stack 不随单次 diff 变)
  for (const name of rootFiles) {
    const s = BUILD_FILE_TO_STACK[name.toLowerCase()];
    if (s) { stacks.add(s); }
  }

  // 兜底1:全项目递归扫出的源码后缀(project-type 原有能力)
  if (stacks.size === 0) {
    for (const name of projectFiles) {
      const s = SRC_EXT_TO_STACK[extOf(name)];
      if (s) { stacks.add(s); }
    }
  }

  // 兜底2:diff 后缀(最窄)
  if (stacks.size === 0) {
    for (const p of diffPaths) {
      const s = SRC_EXT_TO_STACK[extOf(p)];
      if (s) { stacks.add(s); }
    }
  }

  return [...stacks].sort();
}

// ══ 测试框架检测(项目根测试配置文件) ═════════════════════════════════════════

const TEST_FW_CONFIGS: Array<{ fw: string; files: string[] }> = [
  { fw: "jest",     files: ["jest.config.ts","jest.config.js","jest.config.mjs"] },
  { fw: "vitest",   files: ["vitest.config.ts","vitest.config.js","vitest.config.mts"] },
  { fw: "rspec",    files: [".rspec","spec/spec_helper.rb"] },
  { fw: "pytest",   files: ["pytest.ini","conftest.py","pyproject.toml"] },
  { fw: "go-test",  files: ["go.mod"] }, // Go 项目自带 go test
];

function detectTestFw(rootFiles: string[]): string[] {
  const fws = new Set<string>();
  for (const { fw, files } of TEST_FW_CONFIGS) {
    if (files.some((f) => rootFiles.includes(f))) { fws.add(fw); }
  }
  return fws.size ? [...fws].sort() : [];
}

// ══ 入口 ══════════════════════════════════════════════════════════════════════

/**
 * 从 diff + 全项目文件清单析出 scope/stack/diffLines/testFw。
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
    testFw: detectTestFw(rootFiles),
  };
}
