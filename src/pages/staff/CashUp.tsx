import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { accraToday, CASHUP_BADGE, type CashUp } from "../../lib/cashup";
import { cedi, dateOnly } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";

/** Closing count for a shop. Staff enter what they counted; the app compares it with the recorded sales after they submit. */
export default function CashUpPage() {
  const { profile } = useAuth();
  const { businesses } = useRefData();
  const today = accraToday();
  const yesterday = new Date(Date.now() - 864e5).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const [biz, setBiz] = useState(""); const [date, setDate] = useState(today);
  const [cash, setCash] = useState(""); const [momo, setMomo] = useState(""); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<CashUp | null>(null);
  const [mine, setMine] = useState<CashUp[]>([]);

  const load = () => supabase.from("cash_ups").select("*").eq("submitted_by", profile!.id).order("cashup_date", { ascending: false }).limit(10)
    .then(({ data }) => setMine((data as CashUp[]) ?? []));
  useEffect(() => { void load(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!biz) return setErr("Choose the shop.");
    if (!confirm(`Submit the cash-up for ${businesses.find((b) => b.id === biz)?.name} on ${dateOnly(date)}? You cannot change it afterwards.`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("submit_cash_up", { p_business_id: biz, p_date: date, p_cash: +cash || 0, p_momo: +momo || 0, p_note: note || null });
    setBusy(false);
    if (error) return setErr(error.message);
    setDone(data as CashUp); setCash(""); setMomo(""); setNote(""); void load();
  }

  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>Cash-up</h1>
        {done ? <Result c={done} onAgain={() => setDone(null)} /> : (
          <form className="card" onSubmit={submit}>
            <p className="muted" style={{ marginTop: 0 }}>At closing, count the money taken today for one shop. Leave out the starting float. Enter 0 if there was none.</p>
            <label>Shop</label>
            <select value={biz} onChange={(e) => setBiz(e.target.value)} required>
              <option value="">Choose…</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <label>Day</label>
            <div className="chips">
              <button type="button" className={"chip" + (date === today ? " on" : "")} onClick={() => setDate(today)}>Today</button>
              <button type="button" className={"chip" + (date === yesterday ? " on" : "")} onClick={() => setDate(yesterday)}>Yesterday</button>
            </div>
            <div className="row">
              <div><label>Cash counted (GH₵)</label><input type="number" inputMode="decimal" min="0" step="0.01" value={cash} onChange={(e) => setCash(e.target.value)} required placeholder="0.00" /></div>
              <div><label>Mobile Money received (GH₵)</label><input type="number" inputMode="decimal" min="0" step="0.01" value={momo} onChange={(e) => setMomo(e.target.value)} required placeholder="0.00" /></div>
            </div>
            <label>Note (optional)</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. GH₵20 change owed to a customer" />
            <ErrorBox msg={err} />
            <button className="btn block" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Checking…" : "Submit cash-up"}</button>
          </form>
        )}
        {mine.length ? <div className="card">
          <h2 style={{ fontSize: 16 }}>My recent cash-ups</h2>
          {mine.map((c) => <div key={c.id} className="list-item"><span>{c.business_name}<br /><span className="muted">{dateOnly(c.cashup_date)}</span></span>
            <span style={{ textAlign: "right" }}><b>{cedi(+c.counted_cash + +c.counted_momo)}</b><br /><span className={"badge " + CASHUP_BADGE[c.status][0]}>{CASHUP_BADGE[c.status][1]}</span></span></div>)}
        </div> : null}
      </div>
    </>
  );
}

function Result({ c, onAgain }: { c: CashUp; onAgain: () => void }) {
  const counted = +c.counted_cash + +c.counted_momo, expected = +c.expected_cash + +c.expected_momo;
  return (
    <div className="card">
      <div className={"alert " + (c.status === "balanced" ? "ok" : c.status === "short" ? "error" : "warn")}>
        {c.status === "balanced" ? "Balanced. Thank you!" : c.status === "short" ? `Short by ${cedi(-c.difference)}. The CEO has been told. Check the drawer and your entries for today.` : `Over by ${cedi(c.difference)}. A sale may not have been recorded. The CEO has been told.`}
      </div>
      <div className="list-item"><span className="muted">Shop · day</span><b>{c.business_name} · {dateOnly(c.cashup_date)}</b></div>
      <div className="list-item"><span className="muted">Cash: counted / recorded</span><b>{cedi(c.counted_cash)} / {cedi(c.expected_cash)}</b></div>
      <div className="list-item"><span className="muted">Mobile Money: counted / recorded</span><b>{cedi(c.counted_momo)} / {cedi(c.expected_momo)}</b></div>
      <div className="list-item"><span className="muted">Total: counted / recorded</span><b>{cedi(counted)} / {cedi(expected)}</b></div>
      <button className="btn block secondary" style={{ marginTop: 12 }} onClick={onAgain}>Cash up another shop</button>
    </div>
  );
}
