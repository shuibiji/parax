/**
 * @fileoverview 生成前言里说明项目标识和项目状态位置的两句话
 */

/**
 * 生成项目标识和项目状态位置的说明
 * @returns 固定的两句说明
 */
export function genSlugSetup(): string {
    return `When the preamble printed \`SLUG\`, it has verified the ParaX runtime and set \`$SLUG\` (project slug).
In that case, use \`$SLUG\` for all per-project store paths: \`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/\`.`;
}
