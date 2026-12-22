/**
 * @fileoverview 为命令行工具读取 Git 查询结果
 */

/**
 * 读取去掉首尾空白的 Git 输出，命令失败时返回 null
 * @param args Git 子命令及参数
 * @param cwd Git 工作目录，默认使用当前目录
 */
export function gitOutput(args: readonly string[], cwd?: string): string | null {
    const result = Bun.spawnSync(["git", ...args], {cwd, stdout: "pipe", stderr: "pipe"});
    return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}
