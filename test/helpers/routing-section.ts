/**
 * @fileoverview 从生成的 Plan Skill 提取受保护路由章节
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";

/**
 * 读取生成 Plan Skill 中的路由章节
 * @param runtimeRoot ParaX 运行时根目录
 * @returns 带边界标记的路由正文
 */
export function readGeneratedRoutingSection(runtimeRoot: string): string {
    const artifact = readFileSync(
        join(runtimeRoot, "skills", "plan", "SKILL.md"),
        "utf8",
    );
    const fence = artifact.match(
        /```markdown\n(<!-- parax:routing:start -->\n## Skill routing[\s\S]*?<!-- parax:routing:end -->)\n```/,
    );
    if (!fence?.[1]) {
        throw new Error(
            "generated plan skill has no fenced Skill routing section",
        );
    }
    return fence[1].trimEnd();
}
