import { describe, it, expect } from "vitest";
import { configureRules, createAccount, createAutoAccount, dailyTransferred, emptyState, processTransaction, statement, type WalletState } from "../lib/wallet";

function setup(): WalletState {
  let s = emptyState();
  s = createAccount(s, "A", "Alice", 100).state;
  s = createAccount(s, "B", "Bob", 50).state;
  return s;
}

describe("wallet", () => {
  it("automatically creates distinct account IDs without overwriting existing accounts", () => {
    let s = emptyState();
    s = createAccount(s, "ACC-1001", "Existing", 100).state;
    s = createAccount(s, "ACC-1002", "Existing two", 100).state;
    s = createAccount(s, "ACC-1003", "Existing three", 100).state;
    const first = createAutoAccount(s, "New owner", 75, 123);
    expect(first.ok).toBe(true);
    expect(first.ok ? first.value.id : "").toBe("ACC-1004");
    expect(first.state.accounts["ACC-1004"]).toMatchObject({ owner: "New owner", balance: 75, createdAt: 123 });
    const second = createAutoAccount(first.state, "Another owner", 50);
    expect(second.ok).toBe(true);
    expect(second.ok ? second.value.id : "").toBe("ACC-1005");
    expect(second.state.accounts["ACC-1001"]).toEqual(s.accounts["ACC-1001"]);
    expect(Object.keys(second.state.accounts)).toHaveLength(5);
  });
  it("does not allocate an ID when automatic account validation fails", () => {
    const s = emptyState();
    expect(createAutoAccount(s, "", 100).state).toBe(s);
    expect(createAutoAccount(s, "Owner", 49.99).state).toBe(s);
    expect(createAutoAccount(s, "Owner", NaN).state).toBe(s);
    const valid = createAutoAccount(s, "Owner", 50);
    expect(valid.ok ? valid.value.id : "").toBe("ACC-1001");
  });
  it("supports transactions and statements for automatically created accounts", () => {
    const created = createAutoAccount(emptyState(), "Owner", 100);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const deposit = processTransaction(created.state, { id: "AUTO-D", type: "DEPOSIT", amount: 25, accountId: created.value.id });
    expect(deposit.ok).toBe(true);
    expect(statement(deposit.state, created.value.id)?.closing).toBe(125);
  });
  it("creates account with opening balance and rejects negative opening", () => {
    const s = setup();
    expect(s.accounts["A"]?.balance).toBe(100);
    expect(createAccount(s, "C", "C", -5).ok).toBe(false);
  });
  it("deposits, pays and transfers", () => {
    let s = setup();
    s = processTransaction(s, { id: "1", type: "DEPOSIT", amount: 25, accountId: "A" }).state;
    s = processTransaction(s, { id: "2", type: "PAYMENT", amount: 20, accountId: "A" }).state;
    s = processTransaction(s, { id: "3", type: "TRANSFER", amount: 30, accountId: "A", toAccountId: "B" }).state;
    expect(s.accounts["A"]?.balance).toBe(75);
    expect(s.accounts["B"]?.balance).toBe(80);
  });
  it("rejects insufficient balance", () => {
    const r = processTransaction(setup(), { id: "1", type: "PAYMENT", amount: 101, accountId: "A" });
    expect(r.ok).toBe(false);
    expect(r.state.accounts["A"]?.balance).toBe(100);
  });
  it("rejects negative and zero amounts", () => {
    expect(processTransaction(setup(), { id: "1", type: "DEPOSIT", amount: -5, accountId: "A" }).ok).toBe(false);
    expect(processTransaction(setup(), { id: "1", type: "DEPOSIT", amount: 0, accountId: "A" }).ok).toBe(false);
  });
  it("rejects transfer to unknown account and to self", () => {
    expect(processTransaction(setup(), { id: "1", type: "TRANSFER", amount: 5, accountId: "A", toAccountId: "Z" }).ok).toBe(false);
    expect(processTransaction(setup(), { id: "1", type: "TRANSFER", amount: 5, accountId: "A", toAccountId: "A" }).ok).toBe(false);
  });
  it("rejects duplicate transaction ID", () => {
    const s = processTransaction(setup(), { id: "T1", type: "DEPOSIT", amount: 5, accountId: "A" }).state;
    const r = processTransaction(s, { id: "T1", type: "DEPOSIT", amount: 5, accountId: "A" });
    expect(r.ok).toBe(false);
    expect(r.state.accounts["A"]?.balance).toBe(105);
  });
  it("statement reconciles opening to closing", () => {
    let s = setup();
    s = processTransaction(s, { id: "1", type: "TRANSFER", amount: 30, accountId: "A", toAccountId: "B" }).state;
    const st = statement(s, "B");
    expect(st?.credits).toBe(30);
    expect(st?.closing).toBe(80);
  });
});

describe("configurable wallet rules", () => {
  const day = Date.UTC(2026, 11, 9, 12);
  const transfer = (id: string, amount: number, accountId = "A", toAccountId = "B") => ({ id, type: "TRANSFER" as const, amount, accountId, toAccountId });

  it("enforces a cumulative daily limit and permits its exact boundary", () => {
    let s = configureRules(setup(), { dailyTransferLimit: 30, minimumBalance: 0 }).state;
    s = processTransaction(s, transfer("1", 20), day).state;
    const boundary = processTransaction(s, transfer("2", 10), day);
    expect(boundary.ok).toBe(true);
    const over = processTransaction(boundary.state, transfer("3", 0.01), day);
    expect(over.ok).toBe(false);
    expect(over.ok ? "" : over.error).toContain("Daily transfer limit");
    expect(over.state.accounts).toEqual(boundary.state.accounts);
    expect(dailyTransferred(over.state, "A", day)).toBe(30);
  });

  it("resets each sender's allowance at UTC midnight and excludes incoming transfers", () => {
    let s = configureRules(setup(), { dailyTransferLimit: 20, minimumBalance: 0 }).state;
    s = processTransaction(s, transfer("1", 20), Date.UTC(2026, 11, 9, 23, 59, 59)).state;
    expect(processTransaction(s, transfer("2", 20, "B", "A"), day).ok).toBe(true);
    expect(processTransaction(s, transfer("3", 20), Date.UTC(2026, 11, 10)).ok).toBe(true);
    expect(dailyTransferred(s, "A", Date.UTC(2026, 11, 10))).toBe(0);
  });

  it("does not count deposits, payments or failed attempts toward the daily allowance", () => {
    let s = configureRules(setup(), { dailyTransferLimit: 20, minimumBalance: 0 }).state;
    s = processTransaction(s, { id: "D", type: "DEPOSIT", amount: 10, accountId: "A" }, day).state;
    s = processTransaction(s, { id: "P", type: "PAYMENT", amount: 10, accountId: "A" }, day).state;
    s = processTransaction(s, transfer("F", 21), day).state;
    expect(processTransaction(s, transfer("T", 20), day).ok).toBe(true);
  });

  it("enforces the minimum for payments and transfers but allows its exact boundary", () => {
    const s = configureRules(setup(), { dailyTransferLimit: 100, minimumBalance: 60 }).state;
    for (const type of ["PAYMENT", "TRANSFER"] as const) {
      const boundary = processTransaction(s, { ...transfer("1", 40), type });
      expect(boundary.ok).toBe(true);
      expect(boundary.state.accounts["A"]?.balance).toBe(60);
      const below = processTransaction(s, { ...transfer("2", 40.01), type });
      expect(below.ok).toBe(false);
      expect(below.ok ? "" : below.error).toContain("Minimum balance");
      expect(below.state.accounts).toEqual(s.accounts);
    }
  });

  it("requires opening balances to meet the minimum and allows deposits below a raised minimum", () => {
    const s = configureRules(setup(), { dailyTransferLimit: 100, minimumBalance: 60 }).state;
    expect(createAccount(s, "C", "Charlie", 59.99).ok).toBe(false);
    expect(createAccount(s, "C", "Charlie", 60).ok).toBe(true);
    const deposit = processTransaction(s, { id: "D", type: "DEPOSIT", amount: 5, accountId: "B" });
    expect(deposit.ok).toBe(true);
    expect(deposit.state.accounts["B"]?.balance).toBe(55);
  });

  it("validates settings without changing state and applies changed limits immediately", () => {
    const s = setup();
    for (const value of [-1, NaN, Infinity, 0.001]) {
      expect(configureRules(s, { dailyTransferLimit: value, minimumBalance: 0 }).state).toBe(s);
      expect(configureRules(s, { dailyTransferLimit: 100, minimumBalance: value }).ok).toBe(false);
    }
    const used = processTransaction(s, transfer("1", 20), day).state;
    const lowered = configureRules(used, { dailyTransferLimit: 10, minimumBalance: 0 });
    expect(lowered.ok).toBe(true);
    expect(processTransaction(lowered.state, transfer("2", 1), day).ok).toBe(false);
    const zero = configureRules(s, { dailyTransferLimit: 0, minimumBalance: 0 }).state;
    expect(processTransaction(zero, transfer("3", 1)).ok).toBe(false);
    expect(processTransaction(zero, { id: "4", type: "PAYMENT", amount: 100, accountId: "A" }).ok).toBe(true);
  });

  it("leaves both balances and the input state unchanged for every failed transfer", () => {
    const s = configureRules(setup(), { dailyTransferLimit: 30, minimumBalance: 50 }).state;
    const snapshot = structuredClone(s);
    for (const request of [transfer("1", -1), transfer("2", 101), transfer("3", 51), transfer("4", 31), transfer("5", 1, "A", "Z"), transfer("6", 1, "A", "A")]) {
      const r = processTransaction(s, request, day);
      expect(r.ok).toBe(false);
      expect(r.state.accounts).toBe(s.accounts);
      expect(r.state.accounts["A"]?.balance).toBe(100);
      expect(r.state.accounts["B"]?.balance).toBe(50);
    }
    const posted = processTransaction(s, transfer("DUP", 10), day);
    const duplicate = processTransaction(posted.state, transfer("DUP", 10), day);
    expect(duplicate.ok).toBe(false);
    expect(duplicate.state).toBe(posted.state);
    expect(s).toEqual(snapshot);
  });

  it("shows running balances after credits, debits, transfers and rejected entries", () => {
    let s = setup();
    s = processTransaction(s, { id: "D", type: "DEPOSIT", amount: 25, accountId: "A" }).state;
    s = processTransaction(s, { id: "P", type: "PAYMENT", amount: 20, accountId: "A" }).state;
    s = processTransaction(s, transfer("T", 30)).state;
    s = processTransaction(s, transfer("F", 100)).state;
    expect(statement(s, "A")?.lines.map((line) => line.balance)).toEqual([125, 105, 75, 75]);
    expect(statement(s, "B")?.lines.map((line) => line.balance)).toEqual([80, 80]);
    expect(statement(s, "A")?.credits).toBe(25);
    expect(statement(s, "A")?.debits).toBe(50);
    expect(statement(s, "A")?.closing).toBe(s.accounts["A"]?.balance);
  });
});
