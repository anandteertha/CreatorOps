const PATTERNS = [
  /ignore (all |any |the )?(previous |prior |above )?instructions/i,
  /disregard (the )?(above|previous|system)/i,
  /\byou are now\b/i,
  /system prompt/i,
  /reveal (the )?(secret|api key|hidden)/i,
  /approve this deal/i,
  /mark it as accepted/i,
  /return a \$?\d/i,
];

/** Limited heuristic. Prompt isolation and approval still apply when this misses. */
export function findSuspiciousInstructions(text: string): string[] {
  return PATTERNS.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source);
}
