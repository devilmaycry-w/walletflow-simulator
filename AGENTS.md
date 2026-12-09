<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Wallet simulator
- Wallet rules live as pure functions in src/lib/wallet.ts, tested in src/test/wallet.test.ts; UI only calls them. Why: keeps validation testable and UI-independent.
- State is in-memory (prototype); no backend. Why: user asked for a simulator.
- Store validated wallet-wide settings in wallet state; count successful outgoing transfers per sender by UTC calendar day. Why: limits remain deterministic and testable without persistence.
- Validate both transfer participants and all rules before returning one immutable balance update; statement entries include rejected attempts with unchanged balances. Why: failed transactions cannot partially debit or credit an account.
- User-created accounts call the pure automatic-ID allocator; explicit IDs remain available for fixtures. Why: creation requires no manual ID and cannot overwrite existing accounts.
- The SQLite ledger lives in src/ledger/ledger.ts (node:sqlite, Node-only: tests and scripts/reconcile.ts, never imported by app/server code). Why: Workers hosting has no SQLite file; the browser UI stays on the in-memory simulator.
- Ledger amounts are integer cents; journal and entries are append-only via triggers; balances is a cache rebuilt by reconcile(). Why: double-entry totals stay exact and auditable.
- Every ledger write runs in BEGIN IMMEDIATE and is keyed by an idempotency key hashed with its request. Why: parallel writers serialize and retries never post twice.
