export function sanitizePublicMessage(message: string, secrets: string[]): string {
  let output = message.replace(/\s+/g, ' ').trim();
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    output = output.split(secret).join('[redacted]');
  }
  output = output.replace(/\bsk-[a-zA-Z0-9_-]{8,}\b/g, '[redacted]');
  output = output.replace(/bearer\s+[a-z0-9._~+/-]{8,}/gi, 'Bearer [redacted]');
  if (output.length > 400) output = `${output.slice(0, 400)}…`;
  return output || 'The request could not be completed.';
}
