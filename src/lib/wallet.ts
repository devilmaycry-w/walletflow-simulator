export type TxType = "DEPOSIT" | "PAYMENT" | "TRANSFER";
export interface Account { id: string; owner: string; balance: number; openingBalance: number; createdAt: number }
export interface Transaction {
  id: string; type: TxType; amount: number; accountId: string; toAccountId?: string;
  status: "SUCCESS" | "REJECTED"; reason?: string; timestamp: number; note?: string;
}
export interface WalletRules { dailyTransferLimit: number; minimumBalance: number }
export interface WalletState { accounts: Record<string, Account>; transactions: Transaction[]; rules: WalletRules }
export interface TxRequest { id: string; type: TxType; amount: number; accountId: string; toAccountId?: string; note?: string }
export type Result<T> = { ok: true; state: WalletState; value: T } | { ok: false; state: WalletState; error: string };

export const emptyState = (): WalletState => ({ accounts: {}, transactions: [], rules: { dailyTransferLimit: 1000, minimumBalance: 50 } });
const round = (n: number) => Math.round(n * 100) / 100;
const validAmount = (n: number) => Number.isFinite(n) && n > 0 && round(n) === n;
const validSetting = (n: number) => Number.isFinite(n) && n >= 0 && round(n) === n;
const utcDay = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);

export function configureRules(s: WalletState, rules: WalletRules): Result<WalletRules> {
  if (!validSetting(rules.dailyTransferLimit) || !validSetting(rules.minimumBalance))
    return { ok: false, state: s, error: "Limits must be zero or positive amounts (max 2 decimals)" };
  return { ok: true, value: { ...rules }, state: { ...s, rules: { ...rules } } };
}

/** Only posted outgoing transfers count; each sender's allowance resets at midnight UTC. */
export function dailyTransferred(s: WalletState, accountId: string, now = Date.now()): number {
  return round(s.transactions.reduce((total, tx) => total + (
    tx.status === "SUCCESS" && tx.type === "TRANSFER" && tx.accountId === accountId && utcDay(tx.timestamp) === utcDay(now)
      ? tx.amount : 0), 0));
}

export function createAccount(s: WalletState, id: string, owner: string, opening: number, now = Date.now()): Result<Account> {
  const key = id.trim();
  if (!key) return { ok: false, state: s, error: "Account ID is required" };
  if (!owner.trim()) return { ok: false, state: s, error: "Owner name is required" };
  if (s.accounts[key]) return { ok: false, state: s, error: `Account ${key} already exists` };
  if (!Number.isFinite(opening) || opening < 0 || round(opening) !== opening)
    return { ok: false, state: s, error: "Opening balance must be zero or a positive amount (max 2 decimals)" };
  if (opening < s.rules.minimumBalance)
    return { ok: false, state: s, error: `Opening balance must meet the minimum balance of ${s.rules.minimumBalance.toFixed(2)} USD` };
  const acc: Account = { id: key, owner: owner.trim(), balance: opening, openingBalance: opening, createdAt: now };
  return { ok: true, value: acc, state: { ...s, accounts: { ...s.accounts, [key]: acc } } };
}

/** Allocate the first available simulator ID only when the account is created successfully. */
export function createAutoAccount(s: WalletState, owner: string, opening: number, now = Date.now()): Result<Account> {
  let number = 1001;
  while (s.accounts[`ACC-${number}`]) number += 1;
  return createAccount(s, `ACC-${number}`, owner, opening, now);
}

function validate(s: WalletState, r: TxRequest, now: number): string | null {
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
  if (r.type !== "DEPOSIT" && round(from.balance - r.amount) < s.rules.minimumBalance)
    return `Minimum balance of ${s.rules.minimumBalance.toFixed(2)} USD must be maintained`;
  if (r.type === "TRANSFER" && round(dailyTransferred(s, r.accountId, now) + r.amount) > s.rules.dailyTransferLimit)
    return `Daily transfer limit of ${s.rules.dailyTransferLimit.toFixed(2)} USD exceeded (UTC)`;
  return null;
}

/** Applies a transaction. Rejected attempts are recorded (except duplicate IDs, which would collide). */
export function processTransaction(s: WalletState, r: TxRequest, now = Date.now()): Result<Transaction> {
  const from = s.accounts[r.accountId];
  const to = r.type === "TRANSFER" && r.toAccountId ? s.accounts[r.toAccountId] : undefined;
  const err = validate(s, r, now);
  const base = { id: r.id.trim(), type: r.type, amount: r.amount, accountId: r.accountId, timestamp: now,
    ...(r.toAccountId && r.type === "TRANSFER" ? { toAccountId: r.toAccountId } : {}), ...(r.note ? { note: r.note } : {}) };
  if (err || !from || (r.type === "TRANSFER" && !to)) {
    const reason = err ?? "Account unavailable";
    const dup = reason.startsWith("Duplicate");
    const tx: Transaction = { ...base, status: "REJECTED", reason };
    return { ok: false, error: reason, state: dup || !base.id ? s : { ...s, transactions: [...s.transactions, tx] } };
  }
  // Resolve and validate both participants before preparing one immutable state update.
  const accounts = { ...s.accounts };
  if (r.type === "DEPOSIT") accounts[from.id] = { ...from, balance: round(from.balance + r.amount) };
  else accounts[from.id] = { ...from, balance: round(from.balance - r.amount) };
  if (r.type === "TRANSFER" && to) {
    accounts[to.id] = { ...to, balance: round(to.balance + r.amount) };
  }
  const tx: Transaction = { ...base, status: "SUCCESS" };
  return { ok: true, value: tx, state: { ...s, accounts, transactions: [...s.transactions, tx] } };
}

export interface StatementLine { tx: Transaction; credit: number; debit: number; balance: number }
export function statement(s: WalletState, accountId: string) {
  const acc = s.accounts[accountId];
  if (!acc) return null;
  let bal = acc.openingBalance;
  const lines: StatementLine[] = [];
  let credits = 0, debits = 0;
  for (const tx of s.transactions) {
    if (tx.accountId !== accountId && !(tx.type === "TRANSFER" && tx.toAccountId === accountId)) continue;
    let c = 0, d = 0;
    if (tx.status === "REJECTED") { lines.push({ tx, credit: 0, debit: 0, balance: bal }); continue; }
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
