// Usage: node scripts/reconcile.ts <path-to-ledger.sqlite>
import { Ledger } from "../src/ledger/ledger.ts";
const path = process.argv[2];
if (!path) { console.error("Usage: node scripts/reconcile.ts <ledger.sqlite>"); process.exit(1); }
const ledger = new Ledger(path);
const report = ledger.reconcile();
console.log(`Rebuilt ${report.accounts} balances from the ledger.`);
for (const m of report.mismatches) console.log(`  fixed ${m.accountId}: cached ${m.cached} -> ledger ${m.ledger}`);
console.log(report.mismatches.length ? `${report.mismatches.length} drifted balance(s) corrected.` : "All balances already matched.");
if (report.unbalancedJournals) { console.error(`${report.unbalancedJournals} journal(s) do not sum to zero!`); process.exitCode = 2; }
ledger.close();
