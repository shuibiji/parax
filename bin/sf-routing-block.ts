/**
 * @fileoverview 打印 `## Skill routing` 块,供首次运行注入项目 CLAUDE.md。
 * 用法:bun sf-routing-block.ts        消费方契约:stdout = 路由块(命名空间 /strictest-father:<skill>);exit 0。
 */
import { routingBlock } from "../lib/skill-routing.ts";

function main(): void {
  process.stdout.write(routingBlock());
}

if (import.meta.main) {main();}
