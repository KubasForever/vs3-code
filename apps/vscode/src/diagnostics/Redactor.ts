const REDACTED = "[REDACTED]";

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /(authorization\s*[:=]\s*(?:bearer|dpop)\s+)([^\s,"'&]+)/gi,
  /(bearer\s+)([A-Za-z0-9._~+/-]{12,}=*)/gi,
  /((?:access_token|subject_token|refresh_token|desktopBootstrapToken|desktopBootstrapSecret|desktopReadinessSecret|bootstrapToken|wsTicket|token)["']?\s*[:=]\s*["']?)([^\s,"'&}]+)/gi,
  /([?&#](?:token|wsTicket|access_token|subject_token)=)([^&\s"']+)/gi,
];

export class SecretRedactor {
  readonly #exactSecrets = new Set<string>();

  registerSecret(secret: string | undefined): void {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      this.#exactSecrets.add(trimmed);
    }
  }

  unregisterSecret(secret: string | undefined): void {
    const trimmed = secret?.trim();
    if (trimmed) {
      this.#exactSecrets.delete(trimmed);
    }
  }

  redact(input: string): string {
    let output = input;
    for (const secret of this.#exactSecrets) {
      if (output.includes(secret)) {
        output = output.split(secret).join(REDACTED);
      }
    }
    for (const pattern of SECRET_PATTERNS) {
      output = output.replace(pattern, `$1${REDACTED}`);
    }
    return output;
  }

  redactUnknown(value: unknown): string {
    if (value instanceof Error) {
      return this.redact(`${value.name}: ${value.message}`);
    }
    if (typeof value === "string") {
      return this.redact(value);
    }
    try {
      return this.redact(JSON.stringify(value));
    } catch {
      return this.redact(String(value));
    }
  }
}
