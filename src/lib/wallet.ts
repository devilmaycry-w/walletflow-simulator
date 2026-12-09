export type TxType = "DEPOSIT" | "PAYMENT" | "TRANSFER";
export interface Account { id: string; owner: string; balance: number; openingBalance: number; createdAt: number }
export interface Transaction {
  id: string; type: TxType; amount: number; accountId: string; toAccountId?: string;
  status: "SUCCESS" | "REJECTED"; reason?: string; timestamp: number; note?: string;
}
export interface WalletState { accounts: Record<string, Account>; transactions: Transaction[] }
export interface TxRequest { id: string; type: TxType; amount: number; accountId: string; toAccountId?: string; note?: string }
export type Result<T> = { ok: true; state: WalletState; value: T } | { ok: false; state: WalletState; error: string };

export const emptyState = (): WalletState => ({ accounts: {}, transactions: [] });
const round = (n: number) => Math.round(n * 100) / 100;
const validAmount = (n: number) => Number.isFinite(n) && n > 0 && round(n) === n;

export function createAccount(s: WalletState, id: string, owner: string, opening: number, now = Date.now()): Result<Account> {
  const key = id.trim();
  if (!key) return { ok: false, state: s, error: "Account ID is required" };
  if (!owner.trim()) return { ok: false, state: s, error: "Owner name is required" };
  if (s.accounts[key]) return { ok: false, state: s, error: `Account ${key} already exists` };
  if (!Number.isFinite(opening) || opening < 0 || round(opening) !== opening)
    return { ok: false, state: s, error: "Opening balance must be zero or a positive amount (max 2 decimals)" };
  const acc: Account = { id: key, owner: owner.trim(), balance: opening, openingBalance: opening, createdAt: now };
  return { ok: true, value: acc, state: { ...s, accounts: { ...s.accounts, [key]: acc } } };
}

function validate(s: WalletState, r: TxRequest): string | null {
  if (!r.id.trim()) return "Transaction ID is required";
  if (s.transactions.some((t) => t.id === r.id.trim())) return `Duplicate transaction ID ${r.id.trim()}`;
  if (!validAmount(r.amount)) return r.amount <= 0 ? "Amount must be greater than zero" : "Invalid amount";
  const from = s.accounts[r.accountId];
  if (!from) return `Unknown account ${r.accountId}`;
  if (r.type === "TRANSFER") {
    if (!r.toAccountId) return "Receiver account is required";
    if (r.toAccountId === r.accountId) return "Sender and receiver must be different";
    if (!s.accounts[r.toAccountId]) return `Unknown receiver account ${r.toAccountId}`;
  }
  if (r.type !== "DEPOSIT" && from.balance < r.amount) return "Insufficient balance";
  return null;
}

/** Applies a transaction. Rejected attempts are recorded (except duplicate IDs, which would collide). */
export function processTransaction(s: WalletState, r: TxRequest, now = Date.now()): Result<Transaction> {
  const err = validate(s, r);
  const base = { id: r.id.trim(), type: r.type, amount: r.amount, accountId: r.accountId, timestamp: now,
    ...(r.toAccountId && r.type === "TRANSFER" ? { toAccountId: r.toAccountId } : {}), ...(r.note ? { note: r.note } : {}) };
  if (err) {
    const dup = err.startsWith("Duplicate");
    const tx: Transaction = { ...base, status: "REJECTED", reason: err };
    return { ok: false, error: err, state: dup || !base.id ? s : { ...s, transactions: [...s.transactions, tx] } };
  }
  const accounts = { ...s.accounts };
  const from = accounts[r.accountId]!;
  if (r.type === "DEPOSIT") accounts[from.id] = { ...from, balance: round(from.balance + r.amount) };
  else accounts[from.id] = { ...from, balance: round(from.balance - r.amount) };
  if (r.type === "TRANSFER") {
    const to = accounts[r.toAccountId!]!;
    accounts[to.id] = { ...to, balance: round(to.balance + r.amount) };
  }
  const tx: Transaction = { ...base, status: "SUCCESS" };
  return { ok: true, value: tx, state: { accounts, transactions: [...s.transactions, tx] } };
}

export interface StatementLine { tx: Transaction; credit: number; debit: number; balance: number }
export function statement(s: WalletState, accountId: string) {
  const acc = s.accounts[accountId];
  if (!acc) return null;
  let bal = acc.openingBalance;
  const lines: StatementLine[] = [];
  let credits = 0, debits = 0;
  for (const tx of s.transactions) {
    if (tx.status !== "SUCCESS") continue;
    let c = 0, d = 0;
    if (tx.type === "DEPOSIT" && tx.accountId === accountId) c = tx.amount;
    else if (tx.type === "PAYMENT" && tx.accountId === accountId) d = tx.amount;
    else if (tx.type === "TRANSFER" && tx.accountId === accountId) d = tx.amount;
    else if (tx.type === "TRANSFER" && tx.toAccountId === accountId) c = tx.amount;
    else continue;
    bal = round(bal + c - d); credits = round(credits + c); debits = round(debits + d);
    lines.push({ tx, credit: c, debit: d, balance: bal });
  }
  return { account: acc, opening: acc.openingBalance, lines, credits, debits, closing: bal };
}

export function summary(s: WalletState) {
  const ok = s.transactions.filter((t) => t.status === "SUCCESS");
  const sum = (t: TxType) => round(ok.filter((x) => x.type === t).reduce((a, x) => a + x.amount, 0));
  const rejections: Record<string, number> = {};
  for (const t of s.transactions) if (t.status === "REJECTED" && t.reason) {
    const k = t.reason.replace(/ account .*$/, " account").replace(/ ID .*$/, " ID");
    rejections[k] = (rejections[k] ?? 0) + 1;
  }
  return {
    total: s.transactions.length, success: ok.length, rejected: s.transactions.length - ok.length,
    deposits: sum("DEPOSIT"), payments: sum("PAYMENT"), transfers: sum("TRANSFER"),
    totalBalance: round(Object.values(s.accounts).reduce((a, x) => a + x.balance, 0)), rejections,
  };
}
