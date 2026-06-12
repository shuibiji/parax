// gen-preamble-project-env.ts — preamble 段:目标项目环境发现(TIER3 重型工序+)。
// 构建期静态文本不可能预知目标项目的技术栈,所以这里只放发现规则:
// 验证命令一律从目标项目自己的构建配置里读出来,绝不凭习惯假设。
export function genPreambleProjectEnv(_tier: number): string {
  return `## Project Environment Discovery

Skills run inside the USER'S project — its stack is unknown at build time.
Discover, never assume:

- Read the project's build config (package.json / pyproject.toml / pom.xml /
  build.gradle / Cargo.toml / go.mod / Gemfile / Makefile ...) to find the real
  test / lint / typecheck commands.
- Never guess a runner from habit. Still uncertain after reading → ask the user.
- Prefer what the project already defines (script entries, CI config, Makefile
  targets) over inventing a new command line.`;
}
