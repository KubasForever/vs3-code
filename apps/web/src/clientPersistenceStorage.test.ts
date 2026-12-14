import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function getTestWindow(): Window & typeof globalThis {
  const localStorage = createLocalStorageStub();
  const testWindow = {
    localStorage,
  } as Window & typeof globalThis;
  vi.stubGlobal("window", testWindow);
  vi.stubGlobal("localStorage", localStorage);
  return testWindow;
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("clientPersistenceStorage", () => {
  it.each([
    { webview: true, stored: undefined, expected: true },
    { webview: true, stored: {}, expected: true },
    { webview: true, stored: { mathRenderingEnabled: false }, expected: false },
    { webview: true, stored: { mathRenderingEnabled: true }, expected: true },
    { webview: false, stored: {}, expected: false },
  ])(
    "resolves math defaults and opt-out for $webview / $stored",
    async ({ webview, stored, expected }) => {
      vi.stubEnv("VS3CODE_WEBVIEW", webview ? "true" : undefined);
      const testWindow = getTestWindow();
      if (stored) {
        testWindow.localStorage.setItem("t3code:client-settings:v1", JSON.stringify(stored));
      }
      const { DEFAULT_BROWSER_CLIENT_SETTINGS, readBrowserClientSettings } =
        await import("./clientPersistenceStorage");
      expect(
        (readBrowserClientSettings() ?? DEFAULT_BROWSER_CLIENT_SETTINGS).mathRenderingEnabled,
      ).toBe(expected);
    },
  );

  it.each(['{"wordWrap":"invalid"}'])(
    "does not treat invalid saved settings as absent: %s",
    async (value) => {
      const testWindow = getTestWindow();
      testWindow.localStorage.setItem("t3code:client-settings:v1", value);
      const { readBrowserClientSettings } = await import("./clientPersistenceStorage");

      expect(() => readBrowserClientSettings()).toThrow(
        expect.objectContaining({
          _tag: "LocalStorageOperationError",
          operation: "decode",
          storageKey: "t3code:client-settings:v1",
        }),
      );
      expect(testWindow.localStorage.getItem("t3code:client-settings:v1")).toBe(value);
    },
  );
});
