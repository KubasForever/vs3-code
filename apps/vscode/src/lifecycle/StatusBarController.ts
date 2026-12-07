export type ExtensionStatusState =
  | "Not initialized"
  | "Stopped"
  | "Starting"
  | "Connecting"
  | "Authenticated"
  | "Ready"
  | "Reconnecting"
  | "Stopping"
  | "Restricted"
  | "Error";

export interface StatusBarItemLike {
  text: string;
  tooltip: string | { value: string } | undefined;
  command: string | { title: string; command: string } | undefined;
  show(): void;
  dispose(): void;
}

const STATE_ICONS: Readonly<Record<ExtensionStatusState, string>> = {
  "Not initialized": "$(circle-outline)",
  Stopped: "$(debug-stop)",
  Starting: "$(sync~spin)",
  Connecting: "$(sync~spin)",
  Authenticated: "$(key)",
  Ready: "$(check)",
  Reconnecting: "$(sync~spin)",
  Stopping: "$(sync~spin)",
  Restricted: "$(shield)",
  Error: "$(error)",
};

export class StatusBarController {
  readonly #item: StatusBarItemLike;
  #state: ExtensionStatusState = "Not initialized";
  #detail: string | undefined;
  readonly #history: ExtensionStatusState[] = ["Not initialized"];

  constructor(item: StatusBarItemLike) {
    this.#item = item;
    this.#item.command = "vs3code.showServerStatus";
    this.#render();
    this.#item.show();
  }

  get state(): ExtensionStatusState {
    return this.#state;
  }

  get detail(): string | undefined {
    return this.#detail;
  }

  get history(): ReadonlyArray<ExtensionStatusState> {
    return [...this.#history];
  }

  setState(next: ExtensionStatusState, detail?: string): void {
    this.#state = next;
    this.#detail = detail;
    if (this.#history.at(-1) !== next) {
      this.#history.push(next);
    }
    this.#render();
  }

  #render(): void {
    const icon = STATE_ICONS[this.#state];
    this.#item.text = `${icon} VS3 Code: ${this.#state}`;
    this.#item.tooltip = this.#detail
      ? `VS3 Code: ${this.#state}\n${this.#detail}`
      : `VS3 Code: ${this.#state}`;
  }

  dispose(): void {
    this.#item.dispose();
  }
}
