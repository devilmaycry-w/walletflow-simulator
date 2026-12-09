# Digital Wallet Transaction Simulator

A browser-based prototype of a digital wallet. It creates wallet accounts, processes deposits, payments and transfers, keeps a transaction history, and refuses any operation that would produce an invalid balance.

Single file, no build step, no backend: `wallet-simulator.html`.

## Features

- **Wallet accounts** with an owner name and an opening balance (zero allowed).
- **Three transaction types**: deposit, payment, transfer.
- **Validation** on every operation. Rejected attempts never change a balance.
- **Account statements** with debit, credit and running balance per wallet.
- **Summaries** per wallet (opening, current, deposits, payments, transfers in/out) and across all wallets.
- **Rejected-attempts log** with the reason for each refusal.
- **Ledger integrity badge**: total balances must equal opening balances plus deposits minus payments.
- **Edge-case test**: one click resets the app, loads two demo wallets and runs 10 scenarios.

## Run it

Open `wallet-simulator.html` in any modern browser. Nothing to install.

Data is held in memory only, so a page refresh clears all wallets and history.

## Screenshots

### Wallet Rules & Limits
![Wallet Rules configuration showing daily transfer limit and minimum balance](https://i.ibb.co/Jw2ThfQs/Whats-App-Image-2026-12-09-at-7-27-33-PM.jpg)

### Wallet Accounts Overview
![Wallet accounts overview cards for ACC-1001 through ACC-1004](https://i.ibb.co/5XNm8Bph/Whats-App-Image-2026-12-09-at-7-27-37-PM.jpg)

### Account Statement & Transaction History
![Account statement and transaction history showing accepted and rejected transactions](https://i.ibb.co/whDCx35S/Whats-App-Image-2026-12-09-at-7-27-41-PM.jpg)

## How to use

1. Create a wallet: enter an owner name and opening balance, then press **Create wallet**. Wallet IDs are assigned automatically (`W-1001`, `W-1002`, ...).
2. Choose a transaction type, confirm the transaction ID (auto-generated, editable), enter the wallet, amount and an optional note.
3. For a transfer, also enter the receiver wallet.
4. Press **Process transaction**. A green or red banner shows the outcome.
5. Use the tabs to view the **Statement**, **Summary**, **Rejected** attempts, or run the **Edge-case test**.

## Validation rules

Checks run in this order and the first failure is reported.

| # | Rule | Rejected when |
|---|------|---------------|
| 1 | Transaction ID format | Not 3-30 letters, digits, `-` or `_` |
| 2 | Duplicate ID | ID already used by an accepted transaction (case-insensitive) |
| 3 | Account exists | Sender or wallet ID not found |
| 4 | Amount valid | Blank, non-numeric, negative, zero, more than 2 decimals, above ₹1,00,00,000 |
| 5 | Transfer receiver | Missing, unknown, or same as sender |
| 6 | Sufficient balance | Payment or transfer exceeds the wallet balance |

A rejected ID is not consumed, so it can be reused for a corrected retry.

## Edge cases covered

| Case | Result |
|------|--------|
| Transfer to unknown account | Rejected |
| Negative amount | Rejected |
| Same sender and receiver | Rejected |
| Duplicate transaction ID | Rejected |
| Zero amount | Rejected |
| More than 2 decimal places | Rejected |
| Payment above balance | Rejected |
| Payment of exact balance | Accepted, balance becomes ₹0.00 |

## Design notes

- **Integer money.** Amounts are stored in paise, never as floating-point rupees, so there is no rounding drift.
- **One record per transaction.** A transfer is stored once and shown as a debit on the sender's statement and a credit on the receiver's.
- **Running balances are derived** by replaying the history from the opening balance, so a statement always agrees with the ledger.
- **Output is escaped** before display, so names and notes cannot inject markup.

## Project structure

```
wallet-simulator.html   App: markup, styles and logic in one file
README.md               This file
```

Core functions inside the script:

| Function | Purpose |
|----------|---------|
| `parseAmt` | Parses and validates an amount string into paise |
| `createWallet` | Validates inputs and adds a wallet |
| `process` | Runs all validation rules, then applies a transaction |
| `lines` / `totals` | Build statement rows and per-wallet summaries |
| `runSuite` | Resets state and runs the edge-case scenarios |

## Release Changelog & Capabilities

### Version 1.1 – Transfer Controls, Atomic Transactions & Running Balances
* **Configurable Transfer Rules:** Added customizable daily transfer limits and minimum account balance requirements to prevent unauthorized or over-limit outflows.
* **Atomic Transactions:** Implemented transactional integrity for transfers, ensuring that any failed operation rolls back completely and leaves both sender and receiver balances unchanged.
* **Running Balance Statements:** Updated account statements to calculate and display the running balance immediately following each transaction entry.

### Version 1.2 – Double-Entry SQLite Ledger, Idempotency & Concurrency Hardening
* **Double-Entry Append-Only Ledger:** Migrated transaction storage to an immutable, append-only SQLite ledger using double-entry bookkeeping and ACID-compliant atomic transactions.
* **Idempotency & Reversals:** Added idempotency key support to safely deduplicate repeated requests, alongside structured reversal rules for rolling back completed transfers.
* **Velocity & Rate Limiting:** Implemented rate-limit and transaction velocity checks to detect and block rapid-fire transfer spikes.
* **Ledger Reconciliation:** Added a reconciliation utility that audits and rebuilds all account balances directly from historical ledger entries.
* **Concurrency Verification:** Added an automated parallel-transfer test suite proving account balances remain non-negative under high-concurrency load.


Made with ❤️ in **Python Class**



