/**
 * @fileoverview 仓库协作模式行为段:根据 REPO_MODE 控制跨文件修改权限。
 * solo=项目是你一个人的,看到问题主动修;collaborative/unknown=别人的地盘,只标不碰。
 */
export function genRepoModeSection(): string {
    return `## Repo Ownership — See Something, Say Something

\`REPO_MODE\` controls how to handle issues outside your branch:
- **\`solo\`** — You own everything. Investigate and offer to fix proactively.
- **\`collaborative\`** / **\`unknown\`** — Flag via AskUserQuestion, don't fix (may be someone else's).

Always flag anything that looks wrong — one sentence, what you noticed and its impact.`;
}
