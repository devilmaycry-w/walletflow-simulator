import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  createAccount, emptyState, processTransaction, statement, summary,
  type TxType, type WalletState,
} from "../lib/wallet";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Ledgerline — Digital Wallet Transaction Simulator" },
      { name: "description", content: "Simulate wallet deposits, payments and transfers with validation, statements and summaries." },
      { property: "og:title", content: "Ledgerline — Digital Wallet Simulator" },
      { property: "og:description", content: "Simulate wallet deposits, payments and transfers with validation, statements and summaries." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function seed(): WalletState {
  let s = emptyState();
  s = createAccount(s, "ACC-1001", "Aarav Mehta", 1200, 0).state;
  s = createAccount(s, "ACC-1002", "Priya Nair", 450, 0).state;
  s = createAccount(s, "ACC-1003", "Rohan Das", 80, 0).state;
  return s;
}

type Log = { ok: boolean; msg: string } | null;

function Index() {
  const [state, setState] = useState<WalletState>(seed);
  const [log, setLog] = useState<Log>(null);
  const [counter, setCounter] = useState(1);
  const accounts = Object.values(state.accounts);
  const [selected, setSelected] = useState("ACC-1001");
  const sum = useMemo(() => summary(state), [state]);
  const st = useMemo(() => statement(state, selected), [state, selected]);

  // Create account form
  const [aId, setAId] = useState(""); const [aOwner, setAOwner] = useState(""); const [aBal, setABal] = useState("0");
  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    const r = createAccount(state, aId, aOwner, Number(aBal));
    setState(r.state);
    setLog(r.ok ? { ok: true, msg: `Account ${r.value.id} opened with ${money(r.value.balance)}` } : { ok: false, msg: r.error });
    if (r.ok) { setAId(""); setAOwner(""); setABal("0"); }
  };

  // Transaction form
  const [type, setType] = useState<TxType>("DEPOSIT");
  const [txId, setTxId] = useState("TXN-0001");
  const [from, setFrom] = useState("ACC-1001"); const [to, setTo] = useState("ACC-1002");
  const [amount, setAmount] = useState("");
  const onTx = (e: FormEvent) => {
    e.preventDefault();
    const r = processTransaction(state, { id: txId, type, amount: amount === "" ? NaN : Number(amount), accountId: from, ...(type === "TRANSFER" ? { toAccountId: to } : {}) });
    setState(r.state);
    setLog(r.ok ? { ok: true, msg: `${type} ${r.value.id} of ${money(r.value.amount)} succeeded` } : { ok: false, msg: `Rejected: ${r.error}` });
    if (r.ok || !r.error.startsWith("Duplicate")) { const n = counter + 1; setCounter(n); setTxId(`TXN-${String(n).padStart(4, "0")}`); }
    if (r.ok) setAmount("");
  };

  const input = "w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm outline-hidden focus:ring-2 focus:ring-ring";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-7xl items-end justify-between gap-4 px-6 py-6">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-primary">Wallet prototype · v0.1</p>
            <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">Ledgerline</h1>
          </div>
          <p className="hidden max-w-sm text-right text-sm text-muted-foreground sm:block">
            Transaction simulator with balance guards, duplicate detection and reconciled statements.
          </p>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-6 px-6 py-8 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="space-y-6">
          <Panel title="New transaction">
            <form onSubmit={onTx} className="space-y-3">
              <div className="grid grid-cols-3 gap-1 rounded-md bg-muted p-1">
                {(["DEPOSIT", "PAYMENT", "TRANSFER"] as TxType[]).map((t) => (
                  <button type="button" key={t} onClick={() => setType(t)}
                    className={`rounded px-2 py-1.5 font-mono text-xs ${type === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{t}</button>
                ))}
              </div>
              <Field label="Transaction ID"><input className={input} value={txId} onChange={(e) => setTxId(e.target.value)} /></Field>
              <Field label={type === "TRANSFER" ? "Sender" : "Account"}>
                <select className={input} value={from} onChange={(e) => setFrom(e.target.value)}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.id} · {a.owner}</option>)}
                </select>
              </Field>
              {type === "TRANSFER" && (
                <Field label="Receiver account ID">
                  <input className={input} list="acc-list" value={to} onChange={(e) => setTo(e.target.value)} />
                  <datalist id="acc-list">{accounts.map((a) => <option key={a.id} value={a.id} />)}</datalist>
                </Field>
              )}
              <Field label="Amount (USD)"><input className={input} type="number" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></Field>
              <button className="w-full rounded-md bg-primary py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">Process {type.toLowerCase()}</button>
            </form>
            {log && (
              <div role="status" className={`mt-3 rounded-md border px-3 py-2 font-mono text-xs ${log.ok ? "border-success/40 bg-success/10 text-success" : "border-destructive/40 bg-destructive/10 text-destructive"}`}>{log.msg}</div>
            )}
          </Panel>

          <Panel title="Open account">
            <form onSubmit={onCreate} className="space-y-3">
              <Field label="Account ID"><input className={input} value={aId} onChange={(e) => setAId(e.target.value)} placeholder="ACC-1004" /></Field>
              <Field label="Owner"><input className={input} value={aOwner} onChange={(e) => setAOwner(e.target.value)} placeholder="Full name" /></Field>
              <Field label="Opening balance"><input className={input} type="number" step="any" value={aBal} onChange={(e) => setABal(e.target.value)} /></Field>
              <button className="w-full rounded-md border border-border py-2.5 text-sm font-medium hover:bg-accent">Create account</button>
            </form>
          </Panel>
        </div>

        <div className="min-w-0 space-y-6">
          <section className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border md:grid-cols-4">
            <Stat label="Total held" value={money(sum.totalBalance)} />
            <Stat label="Deposits" value={money(sum.deposits)} />
            <Stat label="Payments" value={money(sum.payments)} />
            <Stat label="Transfers" value={money(sum.transfers)} />
            <Stat label="Transactions" value={String(sum.total)} />
            <Stat label="Succeeded" value={String(sum.success)} tone="success" />
            <Stat label="Rejected" value={String(sum.rejected)} tone="destructive" />
            <Stat label="Accounts" value={String(accounts.length)} />
          </section>

          <Panel title="Accounts">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {accounts.map((a) => (
                <button key={a.id} onClick={() => setSelected(a.id)}
                  className={`rounded-md border p-4 text-left transition-colors ${selected === a.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}>
                  <p className="font-mono text-xs text-muted-foreground">{a.id}</p>
                  <p className="truncate font-medium">{a.owner}</p>
                  <p className="mt-2 font-mono text-xl">{money(a.balance)}</p>
                </button>
              ))}
            </div>
          </Panel>

          {st && (
            <Panel title={`Statement · ${st.account.id} · ${st.account.owner}`}>
              <div className="mb-3 grid grid-cols-2 gap-3 font-mono text-sm sm:grid-cols-4">
                <Kv k="Opening" v={money(st.opening)} /><Kv k="Credits" v={`+${money(st.credits)}`} />
                <Kv k="Debits" v={`−${money(st.debits)}`} /><Kv k="Closing" v={money(st.closing)} />
              </div>
              <Table head={["Txn", "Type", "Detail", "Credit", "Debit", "Balance"]}>
                {st.lines.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">No posted transactions yet.</td></tr>}
                {st.lines.map((l) => (
                  <tr key={l.tx.id} className="border-t border-border">
                    <td className="py-2 pr-3">{l.tx.id}</td><td className="pr-3">{l.tx.type}</td>
                    <td className="pr-3 text-muted-foreground">{l.tx.type === "TRANSFER" ? (l.credit ? `from ${l.tx.accountId}` : `to ${l.tx.toAccountId}`) : "—"}</td>
                    <td className="pr-3 text-success">{l.credit ? money(l.credit) : ""}</td>
                    <td className="pr-3 text-destructive">{l.debit ? money(l.debit) : ""}</td>
                    <td>{money(l.balance)}</td>
                  </tr>
                ))}
              </Table>
            </Panel>
          )}

          <Panel title="Transaction history">
            {Object.keys(sum.rejections).length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {Object.entries(sum.rejections).map(([k, n]) => (
                  <span key={k} className="rounded-full border border-destructive/40 px-2.5 py-0.5 font-mono text-xs text-destructive">{k} × {n}</span>
                ))}
              </div>
            )}
            <Table head={["Txn", "Type", "From", "To", "Amount", "Status"]}>
              {state.transactions.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">No transactions yet. Try an edge case: negative amount, self-transfer, or unknown receiver.</td></tr>}
              {[...state.transactions].reverse().map((t, i) => (
                <tr key={`${t.id}-${i}`} className="border-t border-border">
                  <td className="py-2 pr-3">{t.id}</td><td className="pr-3">{t.type}</td><td className="pr-3">{t.accountId}</td>
                  <td className="pr-3">{t.toAccountId ?? "—"}</td><td className="pr-3">{Number.isFinite(t.amount) ? money(t.amount) : "—"}</td>
                  <td>{t.status === "SUCCESS" ? <span className="text-success">SUCCESS</span> : <span className="text-destructive" title={t.reason}>REJECTED · {t.reason}</span>}</td>
                </tr>
              ))}
            </Table>
          </Panel>
        </div>
      </main>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <h2 className="mb-4 font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1"><span className="text-xs text-muted-foreground">{label}</span>{children}</label>;
}
function Stat({ label, value, tone }: { label: string; value: string; tone?: "success" | "destructive" }) {
  const c = tone === "success" ? "text-success" : tone === "destructive" ? "text-destructive" : "";
  return <div className="bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 font-mono text-lg ${c}`}>{value}</p></div>;
}
function Kv({ k, v }: { k: string; v: string }) {
  return <div className="rounded-md bg-muted px-3 py-2"><p className="text-xs text-muted-foreground">{k}</p><p>{v}</p></div>;
}
function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full font-mono text-xs">
        <thead><tr className="text-left text-muted-foreground">{head.map((h) => <th key={h} className="pb-2 pr-3 font-normal">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
