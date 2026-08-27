import {readFileSync} from "node:fs";
import {join} from "node:path";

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
