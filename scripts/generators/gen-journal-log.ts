/**
 * @fileoverview 台账落盘指令——注入到评审 skill 模板(plan-review/arch-review/review)。
 * 评审逐发现确认后,先 Edit plan.md 正文再写 `## REVIEW REPORT`(删旧写新),
 * 然后执行本指令写一条机器记录。{branch}-reviews.jsonl 是下游门禁的真相源;
 * REVIEW REPORT 是人读仪表盘,不参与机器判定。
 */
export function genJournalLog(): string {
  return `### 台账落盘

写完 REVIEW REPORT 后,落一条机器记录到 {branch}-reviews.jsonl(下游门禁读这个,不读 REPORT):

echo '<json>' >> ~/.tenet/projects/<slug>/$(git branch --show-current)-reviews.jsonl

JSON 字段:
- \`type\` = plan-review | arch-review | review
  - autoplan 不自写记录;它派发的子评审各自写,带上 \`via:"autoplan"\`。
- \`status\` = clean(无阻断发现) | issues_found(有阻断发现残留)
- 以下字段必填(阶段门禁 + 陈旧检测依赖):
  - \`commit\` — 当前 HEAD short sha(\`git rev-parse --short HEAD\`)。阶段门禁用此值与
    plan.md 当前 HEAD 比对,检测评审是否陈旧。
  - \`via\` — \`"standalone"\`(单独跑) | \`"autoplan"\`(autoplan 派发)。下游门禁据此显示评审来源。
- arch-review 必带 \`shasum\`(plan 实质指纹):
  \`shasum=$(shasum -a 256 plan.md | cut -c1-16)\`
  /implement 在构建时重算哈希与记录比对;不一致 = 此评审写成后 plan 又被编辑过
  (陈旧评审 → implement 阻断)。在本次评审所有 plan.md 编辑完成后计算,确保指纹的是审后态。
  不带此字段 = 废弃陈旧检测。
- 选填(镜像 REVIEW REPORT,让 jsonl 成为完整机器台账):
  - \`issues_found\`(number), \`critical_gaps\`(number), \`unresolved\`(number)
  - \`findings\`(array,供跨评审去重):
    - \`fingerprint\` = 代码发现用 \`path:line:category\`,计划级发现用 \`plan.md:<section>:<dimension>\`
    - \`action\` = skipped | fixed | auto-fixed
    - \`file\` = 仓库相对路径 或 plan.md 段名
  - \`risk_accepted\`(object;仅在用户明知某技术发现并接受风险而不修时出现):
    \`{by, reason, mitigations}\`。\`status\` 仍为 \`issues_found\`(发现真实存在);
    此块记录带风险放行,下游可见受控风险而非干净通过。
  - review 专用字段(仪表盘和跨评审去重消费):
    - \`critical\`(number), \`informational\`(number), \`quality_score\`(number)
    - \`checklists\`(object: \`name → {dispatched:bool, findings?:number, critical?:number, informational?:number}\`)

示例:
echo '{"type":"plan-review","status":"clean","issues_found":0,"via":"standalone","commit":"a1b2c3d"}' >> ~/.tenet/projects/<slug>/$(git branch --show-current)-reviews.jsonl
echo '{"type":"arch-review","status":"clean","issues_found":3,"critical_gaps":0,"via":"autoplan","commit":"a1b2c3d","shasum":"6dae5c1843b8224f"}' >> ~/.tenet/projects/<slug>/$(git branch --show-current)-reviews.jsonl
echo '{"type":"review","status":"issues_found","issues_found":1,"via":"standalone","commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}' >> ~/.tenet/projects/<slug>/$(git branch --show-current)-reviews.jsonl

\`status\` 直接从发现结果判定:有阻断发现残留 → issues_found,全清 → clean。
REVIEW REPORT 里的 "VERDICT:" 行是人读文本;jsonl 的 \`status\` 是机器判据。

落盘失败重试一次。仍失败 → 停,告知用户台账未记。下游技能读台账记录(非 REPORT)决定评审是否跑过;
未落盘的评审等于没跑,REPORT 单方面不闭环。`;
}
