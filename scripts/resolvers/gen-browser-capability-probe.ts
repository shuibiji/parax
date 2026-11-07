/**
 * @fileoverview 生成浏览器可用性检查一节，嵌进 Design HTML 和 Design Review 的规则
 */

/**
 * 生成浏览器可用性检查：不可用时经同意准备一次，仍不可用时按调用方停下或跳过自动核验
 * @param caller 嵌入这一节的调用方
 * @param hostName 目标宿主名称
 * @returns 浏览器可用性检查一节
 */
export function genBrowserCapabilityProbe(caller: "design-html" | "design-review", hostName: string): string {
    const host = hostName === "codex" ? "codex" : "claude";
    const unavailable = caller === "design-review"
        ? "report the reason and stop; do not create or finalize a run or audit"
        : "say that automatic viewport verification was not run, and continue the preview and feedback loop with the existing preview method";
    return `### Browser capability gate

Before creating a run or audit, and before the first browser command, check the browser once:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-browser.ts" status
\`\`\`

Read the JSON field \`available\`. When it is \`true\`, continue and do not check again during the same run.
When it is \`false\`, report the returned \`reason\` and ask whether to prepare browser automation now
(recommended). If the user agrees, run the existing setup command, which reinstalls this host's
integration and prepares the browser dependencies, then check once more:

\`\`\`bash
parax setup --host ${host} --custom --with browser --quiet
bun "\${PARAX_ROOT}/bin/parax-browser.ts" status
\`\`\`

When it is now \`true\`, continue without checking again. When it is still \`false\`, or the user declines,
${unavailable}. Missing Browser capability never changes the status of unrelated ParaX workflows and must
not be replaced with ad-hoc Playwright.`;
}
