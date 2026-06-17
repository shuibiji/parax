/**
 * @fileoverview 从 git diff 文件名清单析出 stack(用何技术栈)与 scope(改了哪类域)。
 * 纯逻辑:不碰 fs/git,便于单测;IO 层住 bin/diff-scope.ts。
 * 宁可过报 scope(多派一个 specialist),不可漏报(漏一个真 bug)。
 */

/** diff 分析结果:技术栈 + 改动域。 */
export interface DiffScope {
  stacks: string[];  // 命中的技术栈(go/node/python/rust/…),空=未检测到
  scopes: string[];  // 命中的改动域(auth/backend/frontend/db/api),空=未检测到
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

// 源码后缀(带点,小写):用于从 diff 文件后缀反推语言(无构建文件时兜底)。
const SRC_EXT_TO_STACK: Record<string, string> = {
  ".ts": "node", ".tsx": "node", ".js": "node", ".jsx": "node",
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
  ".vue": "node", ".svelte": "node",
};

// ══ scope 路径模式:按 diff 文件路径判改动域 ──────────────────────────────────
// 每组是若干 glob-like 子串(路径含任一即命中),宁可过报。
const SCOPE_PATTERNS: Record<string, string[]> = {
  auth: [
    "/auth/", "/auth.", "/login", "/signup", "/register", "/session",
    "/token/", "/oauth", "/permission", "/guard",
    "middleware/", "authenticate", "authorize", "rbac",
  ],
  backend: [
    "/handler/", "/controller/", "/service/", "/repository/",
    "/dao/", "/entity/", "/model/", "/server/", "/backend/",
    "/worker/", "/cron/", "/queue/",
  ],
  frontend: [
    "/component/", "/page/", "/view/", "/layout/", "/hook/",
    "/store/", "/router/", "/style/", "/css/", "/public/",
    "/frontend/",
  ],
  db: [
    "/migration/", "/migrate/", "/schema/", "/seed/",
    "/fixture/",
  ],
  api: [
    "/route/", "/endpoint/", "/api/", "/openapi/",
    "/swagger/", "/graphql/",
  ],
};

// 前端源码后缀:命中即属 frontend scope(不管路径)。
const FRONTEND_EXT = new Set([".tsx", ".jsx", ".vue", ".svelte"]);

// 数据库文件后缀:命中即属 db scope。
const DB_EXT = new Set([".sql", ".prisma"]);

// proto 文件后缀:命中即属 api scope。
const API_EXT = new Set([".proto", ".graphql"]);

/** 取文件名的小写后缀(含点);无后缀 → ""。 */
function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i <= 0 ? "" : name.slice(i).toLowerCase();
}

/** 从 diff 文件路径 + 项目根文件判 stack。 */
function detectStacks(diffPaths: string[], rootFiles: string[]): string[] {
  const stacks = new Set<string>();

  // 强信号:项目根的构建文件(看全项目,非只看 diff,因为 stack 不会每次 diff 都变)
  for (const name of rootFiles) {
    const s = BUILD_FILE_TO_STACK[name.toLowerCase()];
    if (s) { stacks.add(s); }
  }

  // 兜底:从 diff 源码后缀反推(只有当构建文件没检测到时)
  if (stacks.size === 0) {
    for (const p of diffPaths) {
      const s = SRC_EXT_TO_STACK[extOf(p)];
      if (s) { stacks.add(s); }
    }
  }

  return [...stacks].sort();
}

/** 检查路径是否命中某组 scope 模式(任一子串)。 */
function pathMatchesAny(path: string, patterns: string[]): boolean {
  const lower = path.toLowerCase();
  return patterns.some((p) => lower.includes(p));
}

/** 从 diff 文件路径判 scope。 */
function detectScopes(diffPaths: string[]): string[] {
  const scopes = new Set<string>();

  for (const path of diffPaths) {
    const ext = extOf(path);

    // 扩展名直接判
    if (FRONTEND_EXT.has(ext)) { scopes.add("frontend"); }
    if (DB_EXT.has(ext))       { scopes.add("db"); }
    if (API_EXT.has(ext))      { scopes.add("api"); }

    // 路径模式判
    for (const [scope, patterns] of Object.entries(SCOPE_PATTERNS)) {
      if (pathMatchesAny(path, patterns)) {
        scopes.add(scope);
      }
    }
  }

  // backend:有后端路径且不全是前端文件
  const hasFrontend = scopes.has("frontend");
  const hasBackendPath = scopes.has("backend");
  if (hasBackendPath && !hasFrontend) {
    // 保持 backend
  } else if (!hasBackendPath && !hasFrontend && diffPaths.some((p) => {
    const e = extOf(p);
    return SRC_EXT_TO_STACK[e] && !FRONTEND_EXT.has(e);
  })) {
    // 有源码文件但没有明确前端/后端路径 → 默认 backend(宁可审,不可漏)
    scopes.add("backend");
  }

  return [...scopes].sort();
}

/**
 * 从 diff 文件清单 + 项目根文件清单析出 scope。
 * @param diffPaths git diff --name-only 产生的文件路径列表
 * @param rootFiles 项目根目录的文件名列表(用于判构建文件/stack)
 */
export function analyzeDiff(diffPaths: string[], rootFiles: string[]): DiffScope {
  return {
    stacks: detectStacks(diffPaths, rootFiles),
    scopes: detectScopes(diffPaths),
  };
}
