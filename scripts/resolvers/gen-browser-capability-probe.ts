/**
 * @fileoverview 生成浏览器可用性检查一节，供 browse、Design HTML 和 Design Review 使用
 */

/**
 * 生成 browse、design-html 和 design-review 共用的可用性检查及各自的停止条件
 * @param caller 嵌入这一节的调用方
 * @param hostName 目标宿主名称
 * @returns 浏览器可用性检查一节
 */
export function genBrowserCapabilityProbe(caller: "browse" | "design-html" | "design-review", hostName: string): string {
    const host = hostName === "codex" || hostName === "agy" ? hostName : "claude";
    let introduction: string;
    if (caller === "browse") {
        introduction = `Before the first page action, check browser availability:

If the user specified a test CDP endpoint or browser executable, use that same authorized value in the environment for both status checks and the first browser launch (PARAX_BROWSER_CDP_ENDPOINT or PARAX_BROWSER_EXECUTABLE_PATH). When a local executable was explicitly requested, omit any inherited CDP endpoint from those calls and from any authorized restart. For a current-tab request, if status reports running: false, report that no ParaX session is active and stop before setup or any page action.

Run each line of the page example in a separate call. Take the snapshot only after navigation succeeds. If navigation fails, report its error and stop.`;
    } else if (caller === "design-html") {
        introduction = "Before the first preview browser command, check the browser once:";
    } else {
        introduction = "Before creating a run or audit, and before the first browser command, check the browser once:";
    }
    let unavailable: string;
    if (caller === "browse") {
        unavailable = "report BLOCKED, stop before any page command, and do not use another browser";
    } else if (caller === "design-review") {
        unavailable = "stop; do not create or finalize a run or audit";
    } else {
        unavailable = "say that automatic viewport verification was not run, and continue the preview and feedback loop with the existing preview method";
    }
    return `### Browser capability gate

${introduction}

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-browser.ts" status
\`\`\`

If either status check fails or gives no boolean result, report its exit code and diagnostic and say
browser availability is unverified. Read the JSON field \`available\` on a successful check.
When it is \`true\`, continue and do not check again during the same run.
Only when the initial check returns \`false\`, report its \`reason\` and ask: "Reinstall this host's
integration and prepare the browser dependencies now (recommended)?"${caller === "browse" ? " While approval is pending, stop without running setup or a page action." : ""} If the user agrees, run:

\`\`\`bash
parax setup --host ${host} --quiet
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
