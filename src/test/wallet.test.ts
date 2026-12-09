import { describe, it, expect } from "vitest";
import { createAccount, emptyState, processTransaction, statement, type WalletState } from "../lib/wallet";

function setup(): WalletState {
  let s = emptyState();
  s = createAccount(s, "A", "Alice", 100).state;
  s = createAccount(s, "B", "Bob", 50).state;
  return s;
}

describe("wallet", () => {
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
    const st = statement(s, "B")!;
    expect(st.credits).toBe(30);
    expect(st.closing).toBe(80);
  });
});
