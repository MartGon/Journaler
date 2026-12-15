// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ApiError, isUnreachable } from "./api";
import { forgetKey, recallKey, rememberedAccount, rememberKey } from "./keystore";

describe("opening offline", () => {
  it("remembers the account name as typed, alongside the key", async () => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await rememberKey("Martin", key);
    expect(await rememberedAccount()).toEqual({ username: "Martin", key });
    expect(await recallKey("MARTIN")).toBe(key);
    await forgetKey();
    expect(await rememberedAccount()).toBeNull();
  });

  it("treats no connection and proxy errors as unreachable, not other failures", () => {
    expect(isUnreachable(new ApiError(0, {}))).toBe(true);
    expect(isUnreachable(new ApiError(502, {}))).toBe(true);
    expect(isUnreachable(new ApiError(503, {}))).toBe(true);
    expect(isUnreachable(new ApiError(500, {}))).toBe(false);
    expect(isUnreachable(new ApiError(401, {}))).toBe(false);
    expect(isUnreachable(new Error("x"))).toBe(false);
  });
});
