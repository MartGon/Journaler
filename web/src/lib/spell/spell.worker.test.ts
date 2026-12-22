import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("keeps the first copy's handler when the file is run twice, as Safari does", async () => {
  const scope: { onmessage: unknown } = { onmessage: null };
  vi.stubGlobal("self", scope);
  vi.resetModules();
  await import("./spell.worker");
  const first = scope.onmessage;
  expect(first).toBeTypeOf("function");
  vi.resetModules();
  await import("./spell.worker");
  expect(scope.onmessage).toBe(first);
});
