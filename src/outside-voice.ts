// outside-voice.ts — 双声音共识(I8c,机制一)。codex + Claude 子agent 各审 → 共识表。
// 这里只做确定性部分:共识表合并 + 降级标记。Claude 子agent 的 spawn 在 skill prose(Agent 工具)。
// 关键:两模型各审一次,DISAGREE 不触发再审 → 一次定性交用户(见设计 SC-15 / 双模型分歧不进循环)。

export type Consensus = "CONFIRMED" | "DISAGREE" | "single-voice";

export interface ConsensusRow {
  dimension: string;
  claude: string;
  codex: string;
  consensus: Consensus;
}

/**
 * 合并两把声音的逐维度判断成共识表。
 * - codex 缺失(null)→ 全部 single-voice(降级,标记;不阻断调用方)。
 * - 两边同维度判断相等 → CONFIRMED;不等或单边缺该维度 → DISAGREE。
 */
export function buildConsensus(
  claude: Record<string, string>,
  codex: Record<string, string> | null,
): { rows: ConsensusRow[]; degraded: boolean } {
  const degraded = codex === null;
  const dims = new Set<string>([...Object.keys(claude), ...(codex ? Object.keys(codex) : [])]);
  const rows: ConsensusRow[] = [];
  for (const dimension of dims) {
    const c = claude[dimension] ?? "";
    if (degraded) {
      rows.push({ dimension, claude: c, codex: "[codex-unavailable]", consensus: "single-voice" });
      continue;
    }
    const x = codex![dimension] ?? "";
    const consensus: Consensus = c !== "" && x !== "" && c === x ? "CONFIRMED" : "DISAGREE";
    rows.push({ dimension, claude: c, codex: x, consensus });
  }
  return { rows, degraded };
}

/** 取需要交用户拍的行(DISAGREE);CONFIRMED 高信度、single-voice 降级提示。 */
export function disagreements(rows: ConsensusRow[]): ConsensusRow[] {
  return rows.filter((r) => r.consensus === "DISAGREE");
}
