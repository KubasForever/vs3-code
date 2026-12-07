import { describe, expect, it } from "vite-plus/test";

import {
  StatusBarController,
  type ExtensionStatusState,
} from "../../src/lifecycle/StatusBarController.ts";

describe("StatusBarController", () => {
  it("tracks all lifecycle states and renders icon + tooltip", () => {
    const item = {
      text: "",
      tooltip: undefined as string | { value: string } | undefined,
      command: undefined as string | { title: string; command: string } | undefined,
      shown: false,
      disposed: false,
      show() {
        this.shown = true;
      },
      dispose() {
        this.disposed = true;
      },
    };

    const controller = new StatusBarController(item);
    expect(item.shown).toBe(true);
    expect(controller.state).toBe("Not initialized");

    const states: ExtensionStatusState[] = [
      "Stopped",
      "Starting",
      "Connecting",
      "Authenticated",
      "Ready",
      "Reconnecting",
      "Stopping",
      "Restricted",
      "Error",
    ];
    for (const s of states) {
      controller.setState(s, `detail:${s}`);
      expect(controller.state).toBe(s);
      expect(item.text).toContain(`VS3 Code: ${s}`);
    }

    expect(controller.history).toEqual(["Not initialized", ...states]);
    controller.dispose();
    expect(item.disposed).toBe(true);
  });
});
