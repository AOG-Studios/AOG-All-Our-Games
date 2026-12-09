export function getErrorCode(message: string): number {
  const normalized = message.toLowerCase();
  if (/cancel(?:led|ed)/.test(normalized)) return 499;
  const statusMatch = normalized.match(/\b(?:http(?: status)?|status(?: code)?)\s*[:=]?\s*([45]\d{2})\b/);
  if (statusMatch) return Number(statusMatch[1]);

  if (/unauthori[sz]ed|authentication|token|credentials?/.test(normalized)) {
    return 401;
  }
  if (/forbidden|permission|access denied/.test(normalized)) return 403;
  if (/not found|does not exist|missing|no .* found/.test(normalized)) return 404;
  if (/timed? ?out|timeout/.test(normalized)) return 408;
  if (/conflict|already exists|duplicate/.test(normalized)) return 409;
  if (/invalid|unsupported|malformed|corrupt/.test(normalized)) return 422;
  if (/rate.?limit|too many requests/.test(normalized)) return 429;
  if (/network|connection|offline|unavailable|failed to connect|service/.test(normalized)) return 503;
  return 500;
}

export function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/[\r\n]+/g, " ")
    .replace(/((?:access|refresh|auth)?[_ -]?token\s*[:=]\s*)[^\s,;]+/gi, "$1[redacted]")
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, "[redacted]")
    .trim();
}
