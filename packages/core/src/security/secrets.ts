const SECRET_PATTERNS: RegExp[] = [
  /ghp_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];

export function findSecrets(text: string, extra: readonly string[] = []): string[] {
  const found = new Set<string>();
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match[0]) found.add(match[0]);
    }
  }
  for (const secret of extra) {
    if (secret.length >= 8 && text.includes(secret)) found.add(secret);
  }
  return [...found];
}

export function redactSecrets(text: string, extra: readonly string[] = []): string {
  let redacted = text;
  for (const secret of findSecrets(text, extra)) {
    redacted = redacted.split(secret).join('[REDACTED]');
  }
  return redacted;
}
