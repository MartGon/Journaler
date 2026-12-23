import { describe, expect, it } from "vitest";
import { backupProblem } from "./backups";

const now = Date.UTC(2026, 11, 23, 12);
const ago = (days: number) => now - days * 86_400_000;

describe("backup warning", () => {
  it("says nothing while backups run, or where none were set up", () => {
    expect(backupProblem({ madeAt: ago(0.3), pulledAt: ago(1) }, now)).toBeNull();
    expect(backupProblem({ madeAt: ago(2), pulledAt: ago(6) }, now)).toBeNull();
    expect(backupProblem({ madeAt: null, pulledAt: null }, now)).toBeNull();
  });

  it("warns when they stop, the server's own first", () => {
    expect(backupProblem({ madeAt: ago(3.2), pulledAt: ago(0) }, now)).toContain("3 days old");
    expect(backupProblem({ madeAt: ago(0), pulledAt: ago(8) }, now)).toContain("for 8 days");
    expect(backupProblem({ madeAt: ago(10), pulledAt: ago(10) }, now)).toContain("last good backup");
  });
});
