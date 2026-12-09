/**
 * Append-only, double-entry wallet ledger on SQLite (node:sqlite, Node-only).
 * Amounts are integer cents. Every posted journal has entries summing to zero.
 */
import { DatabaseSync } from "node:sqlite";

export type LedgerTxType = "DEPOSIT" | "PAYMENT" | "TRANSFER" | "REVERSAL";
export const EXTERNAL = "EXTERNAL"; // system counter-account for money entering/leaving the wallet
export interface LedgerRules { minimumBalance: number; dailyTransferLimit: number; maxTransfersPerWindow: number; velocityWindowMs: number; reversalWindowMs: number }
export const defaultRules: LedgerRules = { minimumBalance: 0, dailyTransferLimit: 100_000_00, maxTransfersPerWindow: 1_000_000, velocityWindowMs: 60_000, reversalWindowMs: 86_400_000 };
export interface PostRequest { idempotencyKey: string; type: Exclude<LedgerTxType, "REVERSAL">; amount: number; accountId: string; toAccountId?: string }
export type PostResult = { ok: true; journalId: number; replayed: boolean } | { ok: false; error: string; replayed: boolean };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, owner TEXT NOT NULL, is_system INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT, idempotency_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
  type TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('POSTED','REJECTED')), reason TEXT,
  account_id TEXT, to_account_id TEXT, amount INTEGER NOT NULL, reverses_id INTEGER UNIQUE REFERENCES journal(id), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, journal_id INTEGER NOT NULL REFERENCES journal(id),
  account_id TEXT NOT NULL REFERENCES accounts(id), amount INTEGER NOT NULL CHECK (amount <> 0));
CREATE INDEX IF NOT EXISTS entries_account ON entries(account_id);
CREATE INDEX IF NOT EXISTS journal_sender ON journal(account_id, type, status, created_at);
CREATE TABLE IF NOT EXISTS balances (account_id TEXT PRIMARY KEY REFERENCES accounts(id), balance INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS journal_no_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER IF NOT EXISTS journal_no_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER IF NOT EXISTS entries_no_update BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT, 'entries are append-only'); END;
CREATE TRIGGER IF NOT EXISTS entries_no_delete BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT, 'entries are append-only'); END;
CREATE TRIGGER IF NOT EXISTS balance_never_negative BEFORE UPDATE ON balances
  WHEN NEW.balance < 0 AND NEW.account_id <> '${EXTERNAL}' BEGIN SELECT RAISE(ABORT, 'balance would go negative'); END;
`;

class Rejection extends Error {}
const utcDayStart = (t: number) => Math.floor(t / 86_400_000) * 86_400_000;

export class Ledger {
  readonly db: DatabaseSync;
  rules: LedgerRules;
  constructor(path = ":memory:", rules: Partial<LedgerRules> = {}) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON;");
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
    this.db.prepare("INSERT OR IGNORE INTO accounts VALUES (?, 'External world', 1, 0)").run(EXTERNAL);
    this.db.prepare("INSERT OR IGNORE INTO balances VALUES (?, 0)").run(EXTERNAL);
    this.rules = { ...defaultRules, ...rules };
  }
  close() { this.db.close(); }

  /** BEGIN IMMEDIATE takes the write lock up front so concurrent writers serialize instead of racing. */
  private atomic<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; }
    catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  createAccount(id: string, owner: string, openingCents = 0, now = Date.now()): PostResult {
    if (!id.trim() || !owner.trim() || id === EXTERNAL) return { ok: false, error: "Valid account ID and owner are required", replayed: false };
    try {
      this.atomic(() => {
        this.db.prepare("INSERT INTO accounts VALUES (?, ?, 0, ?)").run(id, owner.trim(), now);
        this.db.prepare("INSERT INTO balances VALUES (?, 0)").run(id);
      });
    } catch { return { ok: false, error: `Account ${id} already exists`, replayed: false }; }
    return openingCents > 0 ? this.post({ idempotencyKey: `open:${id}`, type: "DEPOSIT", amount: openingCents, accountId: id }, now) : { ok: true, journalId: 0, replayed: false };
  }

  balance(id: string): number | undefined {
    const row = this.db.prepare("SELECT balance FROM balances WHERE account_id = ?").get(id) as { balance: number } | undefined;
    return row?.balance;
  }

  private replay(key: string, hash: string): PostResult | null {
    const row = this.db.prepare("SELECT id, request_hash, status, reason FROM journal WHERE idempotency_key = ?").get(key) as
      { id: number; request_hash: string; status: string; reason: string | null } | undefined;
    if (!row) return null;
    if (row.request_hash !== hash) return { ok: false, error: "Idempotency key reused with a different request", replayed: true };
    return row.status === "POSTED" ? { ok: true, journalId: row.id, replayed: true } : { ok: false, error: row.reason ?? "Rejected", replayed: true };
  }

  private writeJournal(key: string, hash: string, type: LedgerTxType, status: "POSTED" | "REJECTED", reason: string | null,
    from: string | null, to: string | null, amount: number, reverses: number | null, now: number): number {
    const r = this.db.prepare("INSERT INTO journal (idempotency_key, request_hash, type, status, reason, account_id, to_account_id, amount, reverses_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(key, hash, type, status, reason, from, to, amount, reverses, now);
    return Number(r.lastInsertRowid);
  }

  /** Posts balanced entries and updates the cached balances inside the caller's transaction. */
  private postEntries(journalId: number, legs: Array<[string, number]>) {
    if (legs.reduce((a, [, n]) => a + n, 0) !== 0) throw new Error("Unbalanced journal");
    for (const [acc, amt] of legs) {
      this.db.prepare("INSERT INTO entries (journal_id, account_id, amount) VALUES (?,?,?)").run(journalId, acc, amt);
      this.db.prepare("UPDATE balances SET balance = balance + ? WHERE account_id = ?").run(amt, acc);
    }
  }

  private validate(r: PostRequest, now: number) {
    if (!Number.isSafeInteger(r.amount) || r.amount <= 0) throw new Rejection("Amount must be a positive whole number of cents");
    const bal = this.balance(r.accountId);
    if (bal === undefined || r.accountId === EXTERNAL) throw new Rejection(`Unknown account ${r.accountId}`);
    if (r.type === "TRANSFER") {
      if (!r.toAccountId) throw new Rejection("Receiver account is required");
      if (r.toAccountId === r.accountId) throw new Rejection("Sender and receiver must be different");
      if (this.balance(r.toAccountId) === undefined || r.toAccountId === EXTERNAL) throw new Rejection(`Unknown receiver account ${r.toAccountId}`);
    }
    if (r.type === "DEPOSIT") return;
    if (bal < r.amount) throw new Rejection("Insufficient balance");
    if (bal - r.amount < this.rules.minimumBalance) throw new Rejection("Minimum balance must be maintained");
    if (r.type === "TRANSFER") {
      const q = (since: number) => this.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM journal WHERE account_id = ? AND type = 'TRANSFER' AND status = 'POSTED' AND created_at >= ? AND created_at <= ?")
        .get(r.accountId, since, now) as { n: number; total: number };
      if (q(utcDayStart(now)).total + r.amount > this.rules.dailyTransferLimit) throw new Rejection("Daily transfer limit exceeded (UTC)");
      if (q(now - this.rules.velocityWindowMs + 1).n >= this.rules.maxTransfersPerWindow) throw new Rejection("Too many transfers in a short time (velocity limit)");
    }
  }

  /** Same key + same request returns the original outcome without posting again. Rejections are journaled too. */
  post(r: PostRequest, now = Date.now()): PostResult {
    const key = r.idempotencyKey.trim();
    if (!key) return { ok: false, error: "Idempotency key is required", replayed: false };
    const hash = JSON.stringify([r.type, r.amount, r.accountId, r.toAccountId ?? null]);
    return this.atomic(() => {
      const prior = this.replay(key, hash);
      if (prior) return prior;
      try { this.validate(r, now); } catch (e) {
        if (!(e instanceof Rejection)) throw e;
        this.writeJournal(key, hash, r.type, "REJECTED", e.message, r.accountId, r.toAccountId ?? null, Number.isSafeInteger(r.amount) ? r.amount : 0, null, now);
        return { ok: false, error: e.message, replayed: false } as PostResult;
      }
      const to = r.type === "TRANSFER" ? r.toAccountId ?? EXTERNAL : EXTERNAL;
      const id = this.writeJournal(key, hash, r.type, "POSTED", null, r.accountId, r.type === "TRANSFER" ? to : null, r.amount, null, now);
      this.postEntries(id, r.type === "DEPOSIT" ? [[r.accountId, r.amount], [EXTERNAL, -r.amount]] : [[r.accountId, -r.amount], [to, r.amount]]);
      return { ok: true, journalId: id, replayed: false } as PostResult;
    });
  }

  /**
   * Reversal rules: only a POSTED, non-reversal journal; at most once; within the reversal window;
   * and only if every account it debits back can afford it (no balance below zero / minimum).
   */
  reverse(idempotencyKey: string, journalId: number, now = Date.now()): PostResult {
    const key = idempotencyKey.trim();
    if (!key) return { ok: false, error: "Idempotency key is required", replayed: false };
    const hash = JSON.stringify(["REVERSAL", journalId]);
    return this.atomic(() => {
      const prior = this.replay(key, hash);
      if (prior) return prior;
      const reject = (reason: string): PostResult => {
        this.writeJournal(key, hash, "REVERSAL", "REJECTED", reason, null, null, 0, null, now);
        return { ok: false, error: reason, replayed: false };
      };
      const orig = this.db.prepare("SELECT id, type, status, amount, created_at FROM journal WHERE id = ?").get(journalId) as
        { id: number; type: string; status: string; amount: number; created_at: number } | undefined;
      if (!orig || orig.status !== "POSTED") return reject("Only posted transactions can be reversed");
      if (orig.type === "REVERSAL") return reject("A reversal cannot be reversed");
      if (this.db.prepare("SELECT 1 FROM journal WHERE reverses_id = ?").get(journalId)) return reject("Transaction already reversed");
      if (now - orig.created_at > this.rules.reversalWindowMs) return reject("Reversal window has passed");
      const legs = (this.db.prepare("SELECT account_id, amount FROM entries WHERE journal_id = ?").all(journalId) as Array<{ account_id: string; amount: number }>)
        .map((e): [string, number] => [e.account_id, -e.amount]);
      for (const [acc, amt] of legs) if (acc !== EXTERNAL && amt < 0 && (this.balance(acc) ?? 0) + amt < this.rules.minimumBalance)
        return reject(`Reversal would take ${acc} below its minimum balance`);
      const id = this.writeJournal(key, hash, "REVERSAL", "POSTED", null, null, null, orig.amount, journalId, now);
      this.postEntries(id, legs);
      return { ok: true, journalId: id, replayed: false } as PostResult;
    });
  }

  /** Rebuilds every cached balance from the ledger entries and reports any drift that was corrected. */
  reconcile(): { accounts: number; mismatches: Array<{ accountId: string; cached: number; ledger: number }>; unbalancedJournals: number } {
    return this.atomic(() => {
      const rows = this.db.prepare(`SELECT a.id AS id, COALESCE(b.balance, 0) AS cached, COALESCE((SELECT SUM(amount) FROM entries e WHERE e.account_id = a.id), 0) AS ledger
        FROM accounts a LEFT JOIN balances b ON b.account_id = a.id`).all() as Array<{ id: string; cached: number; ledger: number }>;
      const mismatches = rows.filter((r) => r.cached !== r.ledger).map((r) => ({ accountId: r.id, cached: r.cached, ledger: r.ledger }));
      for (const r of rows) this.db.prepare("INSERT INTO balances VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET balance = excluded.balance").run(r.id, r.ledger);
      const unbalanced = (this.db.prepare("SELECT COUNT(*) AS n FROM (SELECT journal_id FROM entries GROUP BY journal_id HAVING SUM(amount) <> 0)").get() as { n: number }).n;
      return { accounts: rows.length, mismatches, unbalancedJournals: unbalanced };
    });
  }
}
