/**
 * @fileoverview 时间戳工具:全局时间规约 YYYYMMDD-HHMMSS 的生成与校验。
 * 与领域无关——计划号、评审文件名等任何需要秒级时间戳的地方共用。
 */

/** 当前时刻的 YYYYMMDD-HHMMSS 字符串(全局时间规约)。 */
export function getTimestamp(d: Date = new Date()): string {
  const Y = String(d.getFullYear());
  const M = String(d.getMonth() + 1).padStart(2, "0");
  const D = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  return `${Y}${M}${D}-${h}${m}${s}`;
}

/** 时间戳合法性:形(YYYYMMDD-HHMMSS)+ 历(拒 13 月、32 日这类不存在的日期)双验。 */
export function isValidTimestamp(s: string): boolean {
  if (!/^\d{8}-\d{6}$/.test(s)) {
    return false;
  }
  const y = parseInt(s.slice(0, 4), 10);
  // JS 月份 0 起算
  const mo = parseInt(s.slice(4, 6), 10) - 1;
  const d = parseInt(s.slice(6, 8), 10);
  const hh = parseInt(s.slice(9, 11), 10);
  const mm = parseInt(s.slice(11, 13), 10);
  const ss = parseInt(s.slice(13, 15), 10);
  const dt = new Date(y, mo, d, hh, mm, ss);
  return (
    dt.getFullYear() === y &&
    dt.getMonth() === mo &&
    dt.getDate() === d &&
    dt.getHours() === hh &&
    dt.getMinutes() === mm &&
    dt.getSeconds() === ss
  );
}
