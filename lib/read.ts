// read.ts — bin 层共用的文件读取助手。
// 把 readFileSync 的 ENOENT 等错误从「未捕获栈 + exit 1」收敛为「stderr 清晰报错 + exit 2」,
// 与门禁 FAIL(exit 1)区分开——消费方就能分辨「路径/IO 错(2)」与「门禁未过(1)」。
import { readFileSync } from "node:fs";

/**
 * 读文件;失败时报错并退出(不返回)。
 * @param path 文件路径
 * @param cmd 调用方命令名,用于错误前缀
 * @returns 文件文本;读失败则 stderr 报错 + exit 2(区别于门禁 FAIL 的 1)
 */
export function readFileOrExit(path: string, cmd: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    process.stderr.write(`${cmd}: cannot read "${path}"\n`);
    process.exit(2);
  }
}
