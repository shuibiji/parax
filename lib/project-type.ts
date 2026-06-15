/**
 * @fileoverview 判一个项目是软件还是文档(纯逻辑:给文件清单 → 判型)。
 * 靠"构建文件 + 后缀占比",不靠关键词 —— 与语言无关,中文项目也准。
 * 现算用,不落盘:fs 扫目录由调用方做,这里只对清单做判定,便于单测。
 */

/** 判定结果:主型 + 文档细分 + 证据。 */
export interface ProjectType {
  type: "software" | "document" | "mixed";
  subtype: "markdown" | "pdf" | "office" | "text" | null; // document 时的格式族,否则 null
  evidence: {
    buildFiles: string[];                  // 命中的构建/技术栈文件
    byExtension: Record<string, number>;   // 每个后缀的文件数
  };
}

// 构建/技术栈文件:命中任一即强证据为软件项目(与语言无关)。
const BUILD_FILES = new Set([
  "package.json", "tsconfig.json", "go.mod", "pom.xml", "build.gradle",
  "cargo.toml", "pyproject.toml", "setup.py", "requirements.txt",
  "gemfile", "makefile", "cmakelists.txt", "composer.json", "pubspec.yaml",
]);

// 源码后缀(出现即计入"软件"侧)。
const SRC_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".java", ".rs", ".rb", ".php",
  ".c", ".cc", ".cpp", ".h", ".hpp", ".cs", ".swift", ".kt", ".scala",
  ".sh", ".bash", ".vue", ".svelte", ".sql",
]);

// 文档后缀 → 归入哪个 subtype 格式族。
const DOC_EXT: Record<string, ProjectType["subtype"]> = {
  ".md": "markdown", ".markdown": "markdown", ".rst": "markdown",
  ".pdf": "pdf",
  ".doc": "office", ".docx": "office", ".xls": "office", ".xlsx": "office", ".ppt": "office", ".pptx": "office",
  ".txt": "text",
};

/** 取文件名的小写后缀(含点);无后缀 → ""。 */
function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i <= 0 ? "" : name.slice(i).toLowerCase();
}

/**
 * 主型判定:构建文件是强证据(有=软件),否则按源码 vs 文档数比占比。
 * 文档远多于源码(>3 倍)即便有构建文件也判文档/混合 —— 一本书的仓库夹带个配置不算软件项目。
 */
function decideType(buildCount: number, srcCount: number, docCount: number): ProjectType["type"] {
  if (buildCount > 0) {
    // 文档压倒 = 既要倍数(>3x 源码)又要绝对量够大(≥10),否则有构建文件一律软件,
    // 避免"代码项目恰好这次只列了几个 md"被误判成文档。
    const docOverwhelms = docCount >= 10 && docCount > srcCount * 3;
    if (!docOverwhelms) {
      return "software";
    }
    return srcCount === 0 ? "document" : "mixed"; // 文档压倒:无源码=纯文档,有源码=混合
  }
  if (srcCount === 0 && docCount === 0) {
    return "software";          // 空仓边界:默认软件,不打断(调用方可另行问)
  }
  if (srcCount > docCount) {
    return "software";
  }
  if (docCount > srcCount) {
    return "document";
  }
  return "mixed";               // 势均力敌
}

/**
 * 对文件清单判型。占比为主、构建文件为强证据。
 * @param fileNames 项目里(已剔除忽略目录后)的文件名清单
 * @param baseNames 项目根的文件名(用于查构建文件,大小写不敏感)
 */
export function classifyFiles(fileNames: string[], baseNames: string[]): ProjectType {
  const byExtension: Record<string, number> = {};
  let srcCount = 0;
  const docCount: Record<string, number> = {}; // subtype → 数

  for (const name of fileNames) {
    const ext = extOf(name);
    if (!ext) {
      continue;
    }
    byExtension[ext] = (byExtension[ext] ?? 0) + 1;
    if (SRC_EXT.has(ext)) {
      srcCount++;
    } else if (DOC_EXT[ext]) {
      const sub = DOC_EXT[ext]!;
      docCount[sub] = (docCount[sub] ?? 0) + 1;
    }
  }

  const buildFiles = baseNames.filter((n) => BUILD_FILES.has(n.toLowerCase()));
  const totalDoc = Object.values(docCount).reduce((a, b) => a + b, 0);
  const evidence = { buildFiles, byExtension };

  const type = decideType(buildFiles.length, srcCount, totalDoc);

  // subtype 仅在文档型有意义:取占比最大的文档格式族;多种相当 → 也算确定主族。
  let subtype: ProjectType["subtype"] = null;
  if (type === "document" && totalDoc > 0) {
    subtype = Object.entries(docCount).sort((a, b) => b[1] - a[1])[0]![0] as ProjectType["subtype"];
  }

  return { type, subtype, evidence };
}
