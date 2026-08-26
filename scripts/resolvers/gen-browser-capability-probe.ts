/**
 * @fileoverview 构建浏览器能力探测和缺失依赖处理规则
 */

/**
 * 生成 Skill 构建阶段的浏览器能力门禁
 *
 * 由 design-review 和 design-html Skills 在创建运行产物前消费
 * @returns 浏览器探测命令和不可用处理规则
 */
export function genBrowserCapabilityProbe(): string {
    return `### Browser capability gate

Before creating a run or audit, and before the first browser command, execute the single Browser
authority once:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-browser.ts status
\`\`\`

Read the JSON field \`available\`. When it is \`true\`, continue and do not repeat the probe during the
same run. When it is \`false\`, do not call another Browser command, do not install dependencies from
the Skill, and do not create or finalize a run or audit. Report \`BLOCKED\` with the returned \`reason\`,
tell the user to run \`parax setup\` and enable Browser automation, then stop. Missing Browser capability
never changes the status of unrelated ParaX workflows and must not be replaced with ad-hoc Playwright.`;
}
