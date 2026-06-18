/**
 * @fileoverview 生产引用可达性扫描:导出符号 / 生产引用 / 测试引用。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export type ReachabilityKind = "prod-used" | "test-only" | "orphan" | "unknown";

export interface ExportSymbol {
  name: string;
  file: string;
}

export interface SymbolReachability extends ExportSymbol {
  prodRefs: number;
  testRefs: number;
  dynamicRefs: number;
  kind: ReachabilityKind;
}

/** 递归列出源码文件。忽略依赖、构建产物和隐藏 VCS 目录,避免把缓存当成真实引用。 */
export function listSourceFiles(root: string): string[] {
  const out: string[] = [];
  const ignored = new Set([".git", "node_modules", "dist", "build", "target", "coverage", ".next", ".turbo"]);
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      if (ignored.has(entry)) {
    continue;
  }
      const path = join(dir, entry);
      const st = statSync(path);
      if (st.isDirectory()) {
        walk(path);
        continue;
      }
      if (/\.(ts|tsx|js|jsx)$/.test(entry)) {out.push(path);}
    }
  };
  walk(root);
  return out;
}

/** 抽取文件里的具名导出。默认导出和复杂 re-export 第一版不硬判,避免误报。 */
export function extractExports(file: string, root: string): ExportSymbol[] {
  const text = readFileSync(file, "utf8");
  const rel = relative(root, file);
  const out: ExportSymbol[] = [];
  const re = /export (?:async\s+)?(?:function|const|interface|type|class) ([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {out.push({ name: m[1]!, file: rel });}
  return out;
}

/** 测试文件判定。目录和文件名都算,覆盖 test/foo.ts 与 foo.test.ts 两种常见布局。 */
export function isTestFile(path: string): boolean {
  return /(^|\/)(test|tests|__tests__)(\/|$)|\.(test|spec)\.[tj]sx?$/.test(path);
}

/** 不确定动态引用判定。命中时不把符号归为 orphan,防止字符串/索引访问误杀。 */
function dynamicReferenceCount(text: string, name: string): number {
  const q = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (text.match(new RegExp(`["']${q}["']`, "g")) ?? []).length;
}

/** 数引用前剥掉注释:注释里提到符号名不等于有人在用它,算进引用会把孤儿养成假活跃。
 *  块注释整段剥;行注释仅当 `//` 前是行首或空白才剥(字符串里的 URL 是 `://`,不命中)。 */
export function stripComments(text: string): string {
  const noBlocks = text.replace(/\/\*[\s\S]*?\*\//g, "");
  return noBlocks
    .split("\n")
    .map((line) => {
      const m = line.match(/(^|\s)\/\//);
      return m && m.index !== undefined ? line.slice(0, m.index) : line;
    })
    .join("\n");
}

/** 统计一个符号在生产/测试/动态引用里的出现次数。声明行本身不算使用,注释里的提及不算引用。 */
export function classifySymbolReachability(root: string, symbol: ExportSymbol, files = listSourceFiles(root)): SymbolReachability {
  const wb = new RegExp(`\\b${symbol.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
  let prodRefs = 0;
  let testRefs = 0;
  let dynamicRefs = 0;
  for (const file of files) {
    const rel = relative(root, file);
    const text = stripComments(readFileSync(file, "utf8"));
    let refs = (text.match(wb) ?? []).length;
    if (rel === symbol.file) {refs = Math.max(0, refs - 1);}
    if (isTestFile(rel)) {
      testRefs += refs;
    } else {
      prodRefs += refs;
      // 动态(字符串)引用只在生产域计:它只用来抵消 prodRefs,跨域统计会把测试里的字符串提及误扣到生产上。
      dynamicRefs += dynamicReferenceCount(text, symbol.name);
    }
  }
  const concreteProdRefs = Math.max(0, prodRefs - dynamicRefs);
  const kind: ReachabilityKind = concreteProdRefs > 0 ? "prod-used" : dynamicRefs > 0 ? "unknown" : testRefs > 0 ? "test-only" : "orphan";
  return { ...symbol, prodRefs, testRefs, dynamicRefs, kind };
}

/** 扫描 lib/ 下导出符号的生产可达性。 */
export function scanOrphanExports(root: string, libDir = "lib"): SymbolReachability[] {
  const files = listSourceFiles(root);
  const exports: ExportSymbol[] = [];
  for (const file of files) {
    const rel = relative(root, file);
    if (!rel.startsWith(`${libDir}/`)) {continue;}
    exports.push(...extractExports(file, root));
  }
  return exports.map((s) => classifySymbolReachability(root, s, files));
}
