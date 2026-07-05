/**
 * One-Way Door Classifier — belt-and-suspenders safety layer.
 * Primary safety gate is door_type in scripts/question-registry.ts.
 * This is the SECONDARY keyword-pattern fallback for questions without a registry id.
 * Order: registry lookup → keyword patterns → default two-way.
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
  skill?: string;
  category?: string;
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
