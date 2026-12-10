import { useCallback, useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly } from "../../lib/format";
import { monthLabel, monthStart } from "../../lib/payroll";
import { isLow, KIND_LABEL, num, packText, useLiveRefresh, type StockItem, type StockMove } from "../../lib/stock";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import StockForm from "../StockForm";

/** CEO stock page: levels, value on hand, low-stock items, stock used this month at cost, and the item list. */
export default function OwnerStock() {
  const { businesses } = useRefData(true);
  const [items, setItems] = useState<StockItem[]>([]);
  const [moves, setMoves] = useState<(StockMove & { stock_items?: { name: string; unit: string; business_id: string } })[]>([]);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<StockItem> | null>(null); const [rec, setRec] = useState(false);
  const month = monthStart();
  const load = useCallback(() => {
    // Costs are CEO-only in the database, so they come from their own call and are merged in.
    Promise.all([supabase.from("stock_levels").select("*").order("business_name").order("sort_order"), supabase.rpc("stock_costs")]).then(([lv, cs]) => {
      if (lv.error || cs.error) return setErr((lv.error ?? cs.error)!.message);
      const cost = new Map(((cs.data as { id: string; unit_cost: number }[]) ?? []).map((c) => [c.id, +c.unit_cost]));
      setItems((lv.data as StockItem[]).map((i) => ({ ...i, unit_cost: cost.get(i.id) ?? 0 })));
    });
    supabase.from("stock_movements").select("*, stock_items(name, unit, business_id)").order("created_at", { ascending: false }).limit(300)
      .then(({ data }) => setMoves((data as typeof moves) ?? []));
  }, []);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load);
  const live = items.filter((i) => i.active);
  const value = live.reduce((a, i) => a + Math.max(0, +i.level) * +i.unit_cost, 0);
  const used = moves.filter((m) => m.moved_on >= month && ["used", "sold", "damaged"].includes(m.kind));
  const usedCost = (bid?: string) => used.filter((m) => !bid || m.stock_items?.business_id === bid).reduce((a, m) => a + -m.qty * +m.unit_cost, 0);
  const low = live.filter(isLow);
  const bizWithStock = businesses.filter((b) => items.some((i) => i.business_id === b.id));

  return (
    <div>
      <div className="row"><h1>Stock</h1><div style={{ flex: "0 0 auto", display: "flex", gap: 6 }}>
        <button className="btn secondary" onClick={() => setEdit({ unit: "pcs", reorder_level: 0, unit_cost: 0, active: true, sort_order: 10 })}>Add item</button>
        <button className="btn" onClick={() => setRec(true)}>Record stock</button></div></div>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      {low.length ? <div className="alert error">Low stock: {low.map((i) => `${i.name} (${num(i.level)} ${i.unit})`).join(", ")}</div> : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10, marginBottom: 14 }}>
        <div className="kpi"><div className="k">Stock value on hand</div><div className="v">{cedi(value)}</div><div className="s">at latest cost</div></div>
        <div className="kpi"><div className="k">Stock used · {monthLabel(month)}</div><div className="v">{cedi(usedCost())}</div><div className="s">{bizWithStock.map((b) => `${b.name} ${cedi(usedCost(b.id))}`).join(" · ")}</div></div>
        <div className="kpi"><div className="k">Low items</div><div className="v" style={{ color: low.length ? "#b3261e" : undefined }}>{low.length}</div></div>
      </div>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Item</th><th>Business</th><th className="num">On hand</th><th className="num">Reorder at</th><th className="num">Cost / unit</th><th className="num">Value</th><th></th></tr></thead>
        <tbody>{items.map((i) => <tr key={i.id} style={!i.active ? { opacity: .5 } : undefined}>
          <td><b>{i.name}</b> {isLow(i) ? <span className="badge bad">Low</span> : null}{!i.active ? <span className="badge">Off</span> : null}</td><td>{i.business_name}</td>
          <td className="num">{num(i.level)} {i.unit}{packText(i, +i.level) ? <div className="muted" style={{ fontSize: 12 }}>{packText(i, +i.level)}</div> : null}</td><td className="num">{+i.reorder_level ? `${num(i.reorder_level)} ${i.unit}` : <span className="muted">not set</span>}</td>
          <td className="num">{+i.unit_cost ? cedi(i.unit_cost) : <span className="muted">not set</span>}</td><td className="num">{cedi(Math.max(0, +i.level) * +i.unit_cost)}</td>
          <td><button className="btn small secondary" onClick={() => setEdit(i)}>Edit</button></td></tr>)}</tbody>
      </table></div>
      <h2 style={{ marginTop: 20 }}>Recent stock movements</h2>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Day</th><th>Item</th><th>What</th><th className="num">Qty</th><th className="num">Level after</th><th>By</th><th>Note</th></tr></thead>
        <tbody>{moves.slice(0, 60).map((m) => <tr key={m.id}><td>{dateOnly(m.moved_on)}</td><td>{m.stock_items?.name}</td><td>{KIND_LABEL[m.kind]}</td>
          <td className="num" style={{ color: m.qty < 0 ? "#b3261e" : "#11713f" }}>{m.qty > 0 ? "+" : ""}{num(m.qty)}</td><td className="num">{num(m.level_after)} {m.stock_items?.unit}</td><td>{m.created_by_name}</td><td>{m.note}</td></tr>)}
          {!moves.length ? <tr><td colSpan={7} className="muted">Nothing recorded yet. Start with a stock count of each item.</td></tr> : null}</tbody>
      </table></div>
      <p className="muted" style={{ fontSize: 13 }}>Stock purchases are still recorded as expenses, so profit is not changed by this page. "Stock used" shows what the goods sold or used this month cost you.</p>
      {rec ? <Modal title="Record stock" onClose={() => setRec(false)}><StockForm items={live} onDone={(m) => { setRec(false); setMsg(m); load(); }} /></Modal> : null}
      {edit ? <EditItem it={edit} businesses={businesses} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} /> : null}
    </div>
  );
}

function EditItem({ it, businesses, onClose, onDone }: { it: Partial<StockItem>; businesses: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ business_id: it.business_id ?? "", name: it.name ?? "", unit: it.unit ?? "pcs", unit_cost: String(it.unit_cost ?? 0), reorder_level: String(it.reorder_level ?? 0), active: it.active ?? true, pack_unit: it.pack_unit ?? "", pack_size: it.pack_size != null ? String(it.pack_size) : "", count: "" });
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (/\d/.test(v.unit)) return setErr(`"Unit" is just the word, like sachets or envelopes. Put how many you have in "Count on the shelf now" below.`);
    const row = { business_id: v.business_id, name: v.name.trim(), unit: v.unit.trim() || "pcs", unit_cost: +v.unit_cost || 0, reorder_level: +v.reorder_level || 0, active: v.active,
      pack_unit: v.pack_unit.trim() && +v.pack_size > 1 ? v.pack_unit.trim() : null, pack_size: v.pack_unit.trim() && +v.pack_size > 1 ? +v.pack_size : null };
    const { data, error } = it.id ? await supabase.from("stock_items").update(row).eq("id", it.id).select("id").single() : await supabase.from("stock_items").insert(row).select("id").single();
    if (error) return setErr(error.message);
    if (v.count.trim() !== "") {
      const { error: e2 } = await supabase.rpc("record_stock", { p_item_id: (data as { id: string }).id, p_kind: "count", p_qty: +v.count, p_unit_cost: null, p_note: "Count set from Edit item" });
      if (e2) return setErr(e2.message);
    }
    onDone();
  }
  return (
    <Modal title={it.id ? `Edit ${it.name}` : "Add stock item"} onClose={onClose}>
      <form onSubmit={save}>
        <label>Business</label><select value={v.business_id} onChange={(e) => setV({ ...v, business_id: e.target.value })} required disabled={!!it.id}><option value="">Choose…</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <div className="row"><div><label>Item name</label><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required /></div>
          <div><label>Unit (word only)</label><input value={v.unit} onChange={(e) => setV({ ...v, unit: e.target.value })} placeholder="sachets, reams, envelopes…" /></div></div>
        <div className="row"><div><label>Cost per unit (GH₵)</label><input type="number" min="0" step="0.01" value={v.unit_cost} onChange={(e) => setV({ ...v, unit_cost: e.target.value })} /></div>
          <div><label>Alert me when at or below</label><input type="number" min="0" step="0.01" value={v.reorder_level} onChange={(e) => setV({ ...v, reorder_level: e.target.value })} /></div></div>
        <div className="row"><div><label>Bought in (optional)</label><input value={v.pack_unit} onChange={(e) => setV({ ...v, pack_unit: e.target.value })} placeholder="bag, pack, box…" /></div>
          <div><label>{v.unit || "Units"} in one {v.pack_unit || "pack"}</label><input type="number" min="0" step="any" value={v.pack_size} onChange={(e) => setV({ ...v, pack_size: e.target.value })} placeholder="e.g. 30" /></div></div>
        <label>Count on the shelf now (optional{it.id ? `, now ${num(it.level ?? 0)} ${it.unit}` : ""})</label>
        <input type="number" min="0" step="any" value={v.count} onChange={(e) => setV({ ...v, count: e.target.value })} placeholder={`How many ${v.unit || "units"} you have`} />
        <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>Count stock in the smallest unit you sell (e.g. sachets). With a pack size, stock can be received in packs and the app converts it.</p>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> In use</label>
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Save</button>
      </form>
    </Modal>
  );
}
