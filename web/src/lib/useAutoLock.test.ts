// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppLock } from "./appLock";
import { useAutoLock } from "./useAutoLock";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let visible = true;
const due = vi.fn(async () => {});
const covered = () => "covered" in document.documentElement.dataset;
const show = (on: boolean) => {
  visible = on;
  document.dispatchEvent(new Event("visibilitychange"));
};
const Probe = ({ lock }: { lock: AppLock | null }) => (useAutoLock(lock, due), null);
const render = (lock: AppLock | null) => act(() => root.render(createElement(Probe, { lock })));

beforeEach(() => {
  vi.useFakeTimers();
  due.mockClear();
  visible = true;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (visible ? "visible" : "hidden"));
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const five = { minutes: 5 } as AppLock;

it("covers the app in the background and uncovers it on a quick return", () => {
  render(five);
  show(false);
  expect(covered()).toBe(true);
  vi.advanceTimersByTime(4 * 60_000);
  show(true);
  expect(covered()).toBe(false);
  expect(due).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10 * 60_000); // in use: never locks
  expect(due).not.toHaveBeenCalled();
});

it("locks on return when the phone had suspended the page, staying covered until locked", async () => {
  render(five);
  show(false);
  vi.setSystemTime(Date.now() + 6 * 60_000); // time passes, timers don't run
  show(true);
  expect(due).toHaveBeenCalledTimes(1);
  expect(covered()).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(covered()).toBe(false);
});

it("locks on time in the background where timers run", () => {
  render(five);
  show(false);
  vi.advanceTimersByTime(5 * 60_000);
  expect(due).toHaveBeenCalledTimes(1);
});

it("does nothing without a lock", () => {
  render(null);
  show(false);
  expect(covered()).toBe(false);
  vi.advanceTimersByTime(60 * 60_000);
  show(true);
  expect(due).not.toHaveBeenCalled();
});
