/**
 * @fileoverview 共用评审命令匹配规则、设计命令块提取和计划节点顺序断言
 */
import {expect} from "bun:test";

// 评审命令后直接指定旧档位的写法
export const LEGACY_AGENT_LEVEL = /run (?:review|challenge|consult) (?:high|medium)/;

/**
 * 提取设计正文中唯一包含指定标记的命令块
 * @param text 生成正文
 * @param marker 命令标记
 */
export function designBlock(text: string, marker: string): string {
    const matches = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!).filter((value) => value.includes(marker));
    expect(matches, marker).toHaveLength(1);
    return matches[0]!;
}

/**
 * 断言标记按顺序出现
 * @param source 待检查正文
 * @param markers 有序标记
 */
export function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker, previous + 1);
        expect(current, `${marker} missing`).toBeGreaterThan(previous);
        previous = current;
    }
}
