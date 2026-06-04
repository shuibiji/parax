// slug.ts — 项目标识(I1)。git remote URL 或目录名 → 稳定 slug,用于 paths 的 projects/{slug}/。
// 纯函数;真实 git remote 读取由调用方传入。

/** 把 remote URL 或目录名规整成 slug。git URL 取 host 后的 owner/repo;否则 sanitize 目录名。空→unknown。 */
export function slugify(input: string): string {
  if (!input || input.trim().length === 0) return "unknown";
  let s = input.trim();
  const gitMatch = s.match(/(?:github\.com|gitlab\.com|bitbucket\.org)[:/](.+?)(?:\.git)?$/i);
  s = gitMatch ? gitMatch[1]! : s.replace(/\.git$/, "");
  s = s
    .toLowerCase()
    .replace(/\//g, "-") // owner/repo → owner-repo
    .replace(/[^a-z0-9._-]+/g, "-") // 其余非法字符 → -
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return s.length > 0 ? s : "unknown";
}
