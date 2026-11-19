/**
 * @fileoverview 生成浏览器可用性检查一节，嵌进 Design HTML 和 Design Review 的规则
 */

/**
 * 生成两个设计流程共用的浏览器检查和各自的处理方式
 * @param caller 嵌入这一节的调用方
 * @param hostName 目标宿主名称
 * @returns 浏览器可用性检查一节
 */
export function genBrowserCapabilityProbe(caller: "design-html" | "design-review", hostName: string): string {
    const host = hostName === "codex" ? "codex" : "claude";
    const unavailable = caller === "design-review"
        ? "stop; do not create or finalize a run or audit"
        : "say that automatic viewport verification was not run, and continue the preview and feedback loop with the existing preview method";
    return `### Browser capability gate

Before creating a run or audit, and before the first browser command, check the browser once:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-browser.ts" status
\`\`\`

If either status check fails or gives no boolean result, report its exit code and diagnostic and say
browser availability is unverified. Read the JSON field \`available\` on a successful check.
When it is \`true\`, continue and do not check again during the same run.
Only when the initial check returns \`false\`, report its \`reason\` and ask: "Reinstall this host's
integration and prepare the browser dependencies now (recommended)?" If the user agrees, run:

\`\`\`bash
parax setup --host ${host} --custom --with browser --quiet
\`\`\`

If setup fails, report its exit code and diagnostic. After setup returns, even on failure,
run the check once more in a separate call:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-browser.ts" status
\`\`\`

If the recheck returns \`false\`, report its \`reason\`. If the user declines setup, the recheck returns
\`false\`, or availability is unverified, ${unavailable}. Missing Browser capability never changes the
status of unrelated ParaX workflows and must not be replaced with ad-hoc Playwright.`;
}
