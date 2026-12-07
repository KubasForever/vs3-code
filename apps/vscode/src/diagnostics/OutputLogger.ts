import type { SecretRedactor } from "./Redactor.ts";

export interface OutputChannelLike {
  appendLine(value: string): void;
  show(preserveFocus?: boolean): void;
  dispose(): void;
}

export type LogLevel = "INFO" | "WARN" | "ERROR" | "DEBUG";

export interface DiagnosticLogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly scope: string;
  readonly message: string;
}

const MAX_RECENT_ENTRIES = 200;

export class OutputLogger {
  readonly #channel: OutputChannelLike;
  readonly #redactor: SecretRedactor;
  readonly #recent: DiagnosticLogEntry[] = [];

  constructor(channel: OutputChannelLike, redactor: SecretRedactor) {
    this.#channel = channel;
    this.#redactor = redactor;
  }

  log(level: LogLevel, scope: string, message: string): void {
    const sanitized = this.#redactor.redact(message);
    const timestamp = new Date().toISOString();
    const entry: DiagnosticLogEntry = { timestamp, level, scope, message: sanitized };
    this.#recent.push(entry);
    if (this.#recent.length > MAX_RECENT_ENTRIES) {
      this.#recent.shift();
    }
    this.#channel.appendLine(`[${timestamp}] [${level}] [${scope}] ${sanitized}`);
  }

  info(scope: string, message: string): void {
    this.log("INFO", scope, message);
  }

  warn(scope: string, message: string): void {
    this.log("WARN", scope, message);
  }

  error(scope: string, message: string, err?: unknown): void {
    const suffix = err === undefined ? "" : `: ${this.#redactor.redactUnknown(err)}`;
    this.log("ERROR", scope, `${message}${suffix}`);
  }

  debug(scope: string, message: string): void {
    this.log("DEBUG", scope, message);
  }

  getRecentEntries(): ReadonlyArray<DiagnosticLogEntry> {
    return [...this.#recent];
  }

  show(preserveFocus = true): void {
    this.#channel.show(preserveFocus);
  }

  dispose(): void {
    this.#channel.dispose();
  }
}
