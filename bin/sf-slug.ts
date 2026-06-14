/**
 * @fileoverview 把 remote URL / 目录名规整成项目 slug。
 * 用法:bun sf-slug.ts <input>   消费方契约:stdout = slug 字符串(始终 exit 0)。
 * 逻辑内联:只有本命令用 slugify。纯函数;真实 git remote 读取由调用方传入。
 */

/**
 * 把 remote URL 或目录名规整成 slug:git URL 取 host 后的 owner/repo,否则 sanitize 目录名。
 * @param input remote URL 或目录名
 * @returns 规整后的 slug;空输入或规整后为空 → "unknown"
 */
export function slugify(input: string): string {
  if (!input || input.trim().length === 0) {return "unknown";}
  let s = input.trim().replace(/\.git$/, "");
  // 从 git 远程地址抽 owner/repo 路径(任意 host,不再只认三家公有云):
  const scp = s.match(/^[^/@]+@[^:]+:(.+)$/);                  // SCP 风格 user@host:owner/repo
  const url = s.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i); // URL 风格 scheme://host/owner/repo
  if (scp) {
    s = scp[1]!;
  } else if (url) {
    s = url[1]!;
  }
  s = s
    .toLowerCase()
    .replace(/\//g, "-") // owner/repo → owner-repo
    .replace(/[^a-z0-9._-]+/g, "-") // 其余非法字符 → -
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return s.length > 0 ? s : "unknown";
}

function main(): void {
  process.stdout.write(slugify(process.argv[2] ?? ""));
}

if (import.meta.main) {main();}
