// Worker for the concurrency test: opens its own SQLite connection and fires random transfers.
import { workerData, parentPort } from "node:worker_threads";
import { Ledger } from "./ledger.ts";
const { path, accounts, count, seed } = workerData;
const ledger = new Ledger(path);
let x = seed, posted = 0, rejected = 0;
const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; };
for (let i = 0; i < count; i++) {
  const from = accounts[rnd(accounts.length)], to = accounts[rnd(accounts.length)];
  if (from === to) continue;
  const r = ledger.post({ idempotencyKey: `w${seed}-${i}`, type: "TRANSFER", amount: 1 + rnd(5000), accountId: from, toAccountId: to });
  r.ok ? posted++ : rejected++;
}
ledger.close();
parentPort.postMessage({ posted, rejected });
