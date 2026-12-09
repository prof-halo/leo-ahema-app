import { useState } from "react";
import { ErrorBox } from "../components";
import { KIND_LABEL, num, type StockItem, type StockMove } from "../lib/stock";
import { supabase } from "../lib/supabase";

/** Record stock received, used, sold, damaged, or a shelf count. Used by staff and the CEO. */
export default function StockForm({ items, onDone }: { items: StockItem[]; onDone: (msg: string) => void }) {
  const [itemId, setItemId] = useState(""); const [kind, setKind] = useState<StockMove["kind"]>("used");
  const [qty, setQty] = useState(""); const [cost, setCost] = useState(""); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const it = items.find((i) => i.id === itemId);
  const groups = [...new Set(items.map((i) => i.business_name))];
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const { data, error } = await supabase.rpc("record_stock", { p_item_id: itemId, p_kind: kind, p_qty: +qty, p_unit_cost: kind === "received" && cost ? +cost : null, p_note: note || null });
    setBusy(false);
    if (error) return setErr(error.message);
    const m = data as StockMove;
    setQty(""); setCost(""); setNote("");
    onDone(`${KIND_LABEL[kind]} saved. ${it?.name} now: ${num(m.level_after)} ${it?.unit}.`);
  }
  return (
    <form onSubmit={save}>
      <label>Item</label>
      <select value={itemId} onChange={(e) => setItemId(e.target.value)} required>
        <option value="">Choose…</option>
        {groups.map((g) => <optgroup key={g} label={g}>{items.filter((i) => i.business_name === g).map((i) => <option key={i.id} value={i.id}>{i.name} ({num(i.level)} {i.unit})</option>)}</optgroup>)}
      </select>
      <label>What happened</label>
      <div className="chips">{(Object.keys(KIND_LABEL) as StockMove["kind"][]).map((k) => <button type="button" key={k} className={"chip" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>)}</div>
      <div className="row">
        <div><label>{kind === "count" ? `Number on the shelf now${it ? ` (${it.unit})` : ""}` : `Quantity${it ? ` (${it.unit})` : ""}`}</label>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={qty} onChange={(e) => setQty(e.target.value)} required /></div>
        {kind === "received" ? <div><label>Cost per {it?.unit ?? "unit"} (GH₵, optional)</label><input type="number" inputMode="decimal" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} placeholder={it && +it.unit_cost ? String(it.unit_cost) : ""} /></div> : null}
      </div>
      <label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} />
      {kind === "received" ? <p className="muted" style={{ fontSize: 13 }}>Paying for stock is still recorded as an expense in the usual way. This just adds the items to the shelf count.</p> : null}
      <ErrorBox msg={err} />
      <button className="btn block" disabled={busy || !itemId} style={{ marginTop: 10 }}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}
