/**
 * @fileoverview 判断一个问题能不能替用户自动回答。
 *
 * 用户嫌某个问题烦,可以设"以后别问了,按上次的答案办"。但答错的代价分两种:
 * 能改回来的(换个命名、调个配置),和改不回来的(库删了、别人的提交被强推
 * 覆盖了、表结构改了)。后一种绝对不能替用户答,再烦也得当面问一次。
 * 这里就是判断眼前这题属于哪种,三步走、前面的说了算:
 * 1. 带编号、且花名册(question-registry.ts)登记过 → 用登记的 door_type;
 * 2. 没登记 → 拿问题摘要碰关键词(删除、清空、强推、drop table、改表结构……);
 * 3. 一个都不沾 → 算能改回来的,放行。
 * 第 2 步只是兜底,关键词就那么几十个、肯定有漏网的说法,所以取向是宁可拦错
 * 也不放过:拦错顶多多问用户一次,漏了就是替用户答掉一个撤不回的决定。
 *
 * 消费方:bin/parax-question-preference.ts —— 它决定"这题要不要替用户答"之前
 * 先来问一声。不注入任何 skill,是纯代码模块。
 */
import { getQuestion } from './question-registry';

const DESTRUCTIVE_PATTERNS: RegExp[] = [
  /\brm\s+-rf\b/i,
  /\bdelete\b/i,
  /\bremove\s+(directory|folder|files?)\b/i,
  /\bwipe\b/i,
  /\bpurge\b/i,
  /\btruncate\b/i,
  /\bdrop\s+(table|database|schema|index|column)\b/i,
  /\bdelete\s+from\b/i,
  /\bforce[- ]push\b/i,
  /\boverwrite\b/i,
  /\bpush\s+--force\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bcheckout\s+--\b/i,
  /\brestore\s+\.\b/i,
  /\bclean\s+-f\b/i,
  /\bbranch\s+-D\b/i,
  /\bkubectl\s+delete\b/i,
  /\bterraform\s+destroy\b/i,
  /\brollback\b/i,
  /\brevoke\s+[\w\s]*\b(api key|token|credential|access key|password)\b/i,
  /\breset\s+[\w\s]*\b(api key|token|password|credential)\b/i,
  /\brotate\s+[\w\s]*\b(api key|token|secret|credential|access key|password)\b/i,
  /\barchitectur(e|al)\s+(change|fork|shift|decision)\b/i,
  /\bdata\s+model\s+change\b/i,
  /\bschema\s+migration\b/i,
  /\bbreaking\s+change\b/i,
];

export interface ClassifyInput {
  question_id?: string;
  summary?: string;
}

export interface ClassifyResult {
  oneWay: boolean;
  reason: 'registry' | 'keyword' | 'default-two-way';
  matched?: string;
}

export function classifyQuestion(input: ClassifyInput): ClassifyResult {
  if (input.question_id) {
    const registered = getQuestion(input.question_id);
    if (registered) {
      return { oneWay: registered.door_type === 'one-way', reason: 'registry' };
    }
  }
  if (input.summary) {
    for (const pattern of DESTRUCTIVE_PATTERNS) {
      if (pattern.test(input.summary)) {
        return { oneWay: true, reason: 'keyword', matched: pattern.toString() };
      }
    }
  }
  return { oneWay: false, reason: 'default-two-way' };
}

export function isOneWayDoor(input: ClassifyInput): boolean {
  return classifyQuestion(input).oneWay;
}
