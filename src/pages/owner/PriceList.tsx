import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { PriceItem } from "../../lib/types";
import { num, type StockItem } from "../../lib/stock";

/** CEO price list: staff pick these when recording income, and the total is worked out (and checked by the server). */
export default function PriceList() {
  const { businesses, categories } = useRefData(true);
  const [rows, setRows] = useState<PriceItem[]>([]); const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<PriceItem> | null>(null); const [stock, setStock] = useState<StockItem[]>([]);
  const load = () => supabase.from("price_items").select("*").order("sort_order").order("name").then(({ data, error }) => (error ? setErr(error.message) : setRows(data as PriceItem[])));
  useEffect(() => { void load(); supabase.from("stock_levels").select("*").order("sort_order").order("name").then(({ data }) => setStock((data as StockItem[]) ?? [])); }, []);
  const stockText = (r: PriceItem) => { const s = stock.find((x) => x.id === r.stock_item_id); return s && r.stock_qty ? `${num(r.stock_qty)} ${s.unit} of ${s.name}` : null; };
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "";
  return (
    <div>
      <div className="row"><h1>Price list</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setEdit({ unit: "each", active: true, sort_order: 10 })}>Add item</button></div></div>
      <p className="muted">When staff record income they tap the items sold and the app adds up the total. The server checks every total against these prices, so a total can't be changed on the phone. Anything not on the list can still be typed in as before. If an item is linked to stock, each sale takes that many units off stock by itself, and cancelling the sale puts them back.</p>
      <ErrorBox msg={err} />
      {businesses.map((b) => { const list = rows.filter((r) => r.business_id === b.id); return (
        <div key={b.id} className="card">
          <h2 style={{ marginTop: 0 }}>{b.name}</h2>
          {list.length ? <div className="table-wrap"><table className="data"><thead><tr><th>Item</th><th>Category</th><th className="num">Price</th><th>Takes off stock</th><th></th></tr></thead>
            <tbody>{list.map((r) => <tr key={r.id} style={!r.active ? { opacity: .5 } : undefined}><td><b>{r.name}</b>{!r.active ? <span className="badge">Off</span> : null}</td><td>{catName(r.category_id)}</td>
              <td className="num">{cedi(r.price)}{r.unit !== "each" ? ` / ${r.unit}` : ""}</td><td>{stockText(r) ?? <span className="muted">not linked</span>}</td><td><button className="btn small secondary" onClick={() => setEdit(r)}>Edit</button></td></tr>)}</tbody></table></div>
            : <p className="muted">No prices yet.</p>}
        </div>); })}
      {edit ? <EditPrice it={edit} stock={stock} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void load(); }} /> : null}
    </div>
  );
}

function EditPrice({ it, stock, onClose, onDone }: { it: Partial<PriceItem>; stock: StockItem[]; onClose: () => void; onDone: () => void }) {
  const { businesses, categories } = useRefData(true);
  const [v, setV] = useState({ business_id: it.business_id ?? "", category_id: it.category_id ?? "", name: it.name ?? "", unit: it.unit ?? "each", price: it.price != null ? String(it.price) : "", active: it.active ?? true, sort_order: String(it.sort_order ?? 10), stock_item_id: it.stock_item_id ?? "", stock_qty: it.stock_qty != null ? String(it.stock_qty) : "1" });
  const [err, setErr] = useState<string | null>(null);
  const cats = categories.filter((c) => c.type === "Income" && c.active);
  const bizStock = stock.filter((s) => s.business_id === v.business_id && (s.active || s.id === v.stock_item_id));
  const sel = bizStock.find((s) => s.id === v.stock_item_id);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const row = { business_id: v.business_id, category_id: v.category_id, name: v.name.trim(), unit: v.unit.trim() || "each", price: +v.price, active: v.active, sort_order: +v.sort_order || 10,
      stock_item_id: v.stock_item_id || null, stock_qty: v.stock_item_id ? +v.stock_qty : null };
    if (!(row.price > 0)) return setErr("Enter a price above zero.");
    if (row.stock_item_id && !(+v.stock_qty > 0)) return setErr("Enter how many stock units one sale takes off.");
    const { error } = it.id ? await supabase.from("price_items").update(row).eq("id", it.id) : await supabase.from("price_items").insert(row);
    if (error) setErr(error.message); else onDone();
  }
  return (
    <Modal title={it.id ? `Edit ${it.name}` : "Add price"} onClose={onClose}>
      <form onSubmit={save}>
        <label>Business</label><select value={v.business_id} onChange={(e) => setV({ ...v, business_id: e.target.value, stock_item_id: e.target.value === v.business_id ? v.stock_item_id : "" })} required><option value="">Choose…</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <label>Item or service</label><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required placeholder="e.g. A4 colour print, Sachet water (bag)" />
        <div className="row"><div><label>Price (GH₵)</label><input type="number" min="0.01" step="0.01" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} required /></div>
          <div><label>Per</label><input value={v.unit} onChange={(e) => setV({ ...v, unit: e.target.value })} placeholder="each, page, bag, pack…" /></div></div>
        <label>Counts as (income category)</label><select value={v.category_id} onChange={(e) => setV({ ...v, category_id: e.target.value })} required><option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <label>Takes off stock (optional)</label>
        <select value={v.stock_item_id} onChange={(e) => setV({ ...v, stock_item_id: e.target.value })} disabled={!v.business_id}>
          <option value="">Not linked to stock</option>
          {bizStock.map((s) => <option key={s.id} value={s.id}>{s.name} (counted in {s.unit})</option>)}
        </select>
        {sel ? <div className="row" style={{ alignItems: "flex-end" }}><div><label>How many {sel.unit} one sale takes off</label>
          <input type="number" min="0.01" step="any" value={v.stock_qty} onChange={(e) => setV({ ...v, stock_qty: e.target.value })} required /></div>
          {sel.pack_unit && +(sel.pack_size ?? 0) > 1 ? <div style={{ flex: "0 0 auto" }}><button type="button" className="btn secondary" onClick={() => setV({ ...v, stock_qty: String(+sel.pack_size!) })}>1 {sel.pack_unit} = {num(sel.pack_size!)}</button></div> : null}</div> : null}
        {sel && +v.stock_qty > 0 ? <p className="muted" style={{ fontSize: 13 }}>Each sale of “{v.name || "this item"}” will take {num(+v.stock_qty)} {sel.unit} off {sel.name}.</p> : null}
        <div className="row"><div><label>Order in the list</label><input type="number" value={v.sort_order} onChange={(e) => setV({ ...v, sort_order: e.target.value })} /></div>
          <div><label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 30 }}><input type="checkbox" style={{ width: "auto" }} checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> On sale</label></div></div>
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Save</button>
      </form>
    </Modal>
  );
}
