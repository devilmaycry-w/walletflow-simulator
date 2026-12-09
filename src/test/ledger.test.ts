import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { Ledger, EXTERNAL } from "../ledger/ledger";

const T0 = Date.UTC(2026, 11, 9, 12);
function setup(rules = {}) {
  const l = new Ledger(":memory:", rules);
  l.createAccount("A", "Alice", 10_000, T0);
  l.createAccount("B", "Bob", 5_000, T0);
  return l;
}
const transfer = (key: string, amount: number, accountId = "A", toAccountId = "B") => ({ idempotencyKey: key, type: "TRANSFER" as const, amount, accountId, toAccountId });
const sumAll = (l: Ledger) => (l.db.prepare("SELECT SUM(balance) AS s FROM balances").get() as { s: number }).s;

describe("SQLite ledger", () => {
  it("posts double entries that always sum to zero", () => {
    const l = setup();
    expect(l.post(transfer("t1", 2_500), T0).ok).toBe(true);
    expect(l.post({ idempotencyKey: "p1", type: "PAYMENT", amount: 1_000, accountId: "B" }, T0).ok).toBe(true);
    expect([l.balance("A"), l.balance("B"), l.balance(EXTERNAL)]).toEqual([7_500, 6_500, -14_000]);
    expect(sumAll(l)).toBe(0);
    expect(l.reconcile().unbalancedJournals).toBe(0);
  });

  it("is append-only: journal and entries cannot be edited or deleted", () => {
    const l = setup();
    expect(() => l.db.exec("UPDATE entries SET amount = 1")).toThrow(/append-only/);
    expect(() => l.db.exec("DELETE FROM journal")).toThrow(/append-only/);
  });

  it("replays duplicate requests by idempotency key without posting twice", () => {
    const l = setup();
    const first = l.post(transfer("same", 1_000), T0);
    const again = l.post(transfer("same", 1_000), T0);
    expect(again).toMatchObject({ ok: true, replayed: true });
    expect(first.ok && again.ok && first.journalId === again.journalId).toBe(true);
    expect(l.balance("A")).toBe(9_000);
    expect(l.post(transfer("same", 2_000), T0)).toMatchObject({ ok: false, error: expect.stringContaining("different request") });
  });

  it("rejects invalid transfers atomically and records the attempt", () => {
    const l = setup();
    for (const [key, req] of [["n", transfer("n", -5)], ["u", transfer("u", 5, "A", "Z")], ["s", transfer("s", 5, "A", "A")], ["i", transfer("i", 10_001)]] as const)
      expect(l.post(req, T0).ok, key).toBe(false);
    expect([l.balance("A"), l.balance("B")]).toEqual([10_000, 5_000]);
    expect((l.db.prepare("SELECT COUNT(*) AS n FROM journal WHERE status='REJECTED'").get() as { n: number }).n).toBe(4);
  });

  it("enforces daily amount and velocity limits on transfers", () => {
    const l = setup({ dailyTransferLimit: 3_000, maxTransfersPerWindow: 2, velocityWindowMs: 60_000 });
    expect(l.post(transfer("1", 1_000), T0).ok).toBe(true);
    expect(l.post(transfer("2", 1_000), T0 + 1).ok).toBe(true);
    expect(l.post(transfer("3", 100), T0 + 2)).toMatchObject({ ok: false, error: expect.stringContaining("velocity") });
    expect(l.post(transfer("4", 100), T0 + 60_001).ok).toBe(true);
    expect(l.post(transfer("5", 1_000), T0 + 120_000)).toMatchObject({ ok: false, error: expect.stringContaining("Daily") });
  });

  it("reverses once, never a reversal, only within the window and only if affordable", () => {
    const l = setup({ reversalWindowMs: 1_000 });
    const t = l.post(transfer("t", 4_000), T0);
    if (!t.ok) throw new Error("setup");
    l.post({ idempotencyKey: "spend", type: "PAYMENT", amount: 8_000, accountId: "B" }, T0);
    expect(l.reverse("r0", t.journalId, T0 + 1)).toMatchObject({ ok: false, error: expect.stringContaining("minimum") });
    l.post({ idempotencyKey: "top", type: "DEPOSIT", amount: 8_000, accountId: "B" }, T0);
    const r = l.reverse("r1", t.journalId, T0 + 2);
    expect(r.ok).toBe(true);
    expect([l.balance("A"), l.balance("B")]).toEqual([10_000, 5_000]);
    expect(l.reverse("r2", t.journalId, T0 + 3)).toMatchObject({ ok: false, error: expect.stringContaining("already") });
    if (r.ok) expect(l.reverse("r3", r.journalId, T0 + 3)).toMatchObject({ ok: false, error: expect.stringContaining("cannot be reversed") });
    const late = l.post(transfer("late", 100), T0);
    if (late.ok) expect(l.reverse("r4", late.journalId, T0 + 5_000)).toMatchObject({ ok: false, error: expect.stringContaining("window") });
  });

  it("reconcile rebuilds drifted balances from the ledger", () => {
    const l = setup();
    l.post(transfer("t", 1_234), T0);
    l.db.exec("UPDATE balances SET balance = 999999 WHERE account_id = 'A'");
    const report = l.reconcile();
    expect(report.mismatches).toEqual([{ accountId: "A", cached: 999_999, ledger: 8_766 }]);
    expect(l.balance("A")).toBe(8_766);
    expect(l.reconcile().mismatches).toEqual([]);
  });
});

describe("concurrency", () => {
  it("never lets a balance go negative under parallel transfers from separate connections", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "ledger-")), "wallet.sqlite");
    const accounts = ["A", "B", "C", "D", "E"];
    const setupLedger = new Ledger(path);
    for (const id of accounts) setupLedger.createAccount(id, id, 10_000);
    setupLedger.close();
    const workerUrl = join(process.cwd(), "src/ledger/transfer-worker.mjs");
    const results = await Promise.all(Array.from({ length: 6 }, (_, seed) => new Promise<{ posted: number; rejected: number }>((resolve, reject) => {
      const w = new Worker(workerUrl, { workerData: { path, accounts, count: 300, seed: seed + 1 } });
      w.once("message", resolve); w.once("error", reject);
    })));
    const l = new Ledger(path);
    const balances = accounts.map((id) => l.balance(id) ?? -1);
    expect(results.reduce((a, r) => a + r.rejected, 0)).toBeGreaterThan(0); // contention actually hit the guard
    expect(Math.min(...balances)).toBeGreaterThanOrEqual(0);
    expect(balances.reduce((a, b) => a + b, 0)).toBe(50_000);
    const report = l.reconcile();
    expect(report.mismatches).toEqual([]);
    expect(report.unbalancedJournals).toBe(0);
    l.close();
  }, 60_000);
});
