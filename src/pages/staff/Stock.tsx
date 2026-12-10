import { useCallback, useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { dateOnly, dateTime } from "../../lib/format";
import { isLow, KIND_LABEL, num, packText, useLiveRefresh, type StockHistoryRow, type StockItem } from "../../lib/stock";
import { supabase } from "../../lib/supabase";
import StockForm from "../StockForm";

/** Staff stock: record movements and see the same live levels and history as the CEO (no costs shown). */
export default function StaffStock() {
  const [items, setItems] = useState<StockItem[]>([]); const [hist, setHist] = useState<StockHistoryRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const [biz, setBiz] = useState(""); const [updated, setUpdated] = useState<Date | null>(null);
  const load = useCallback(() => {
    supabase.from("stock_levels").select("id,business_id,business_name,name,unit,reorder_level,active,sort_order,level,pack_unit,pack_size").eq("active", true).order("business_name").order("sort_order").order("name")
      .then(({ data, error }) => { if (error) return setErr(error.message); setItems((data as StockItem[]) ?? []); setUpdated(new Date()); });
    supabase.rpc("stock_history", { p_limit: 150 }).then(({ data, error }) => (error ? setErr(error.message) : setHist((data as StockHistoryRow[]) ?? [])));
  }, []);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load);
  const groups = [...new Set(items.map((i) => i.business_name))];
  const shown = biz ? items.filter((i) => i.business_name === biz) : items;
  const low = items.filter(isLow);
  const h = biz ? hist.filter((r) => r.business_name === biz) : hist;
  return (
    <>
      <TopBar back="/" />
      <div className="page wide">
        <h1>Stock</h1>
        <p className="muted" style={{ marginTop: -6 }}>Everyone sees the same stock as the CEO. It refreshes by itself{updated ? `, last at ${updated.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}.</p>
        <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
        {low.length ? <div className="alert error">Running low: {low.map((i) => `${i.name} (${num(i.level)} ${i.unit})`).join(", ")}. Tell the CEO.</div> : null}
        <div className="stock-cols">
          <div className="card"><h2 style={{ fontSize: 16, marginTop: 0 }}>Record stock</h2><StockForm items={items} onDone={(m) => { setMsg(m); load(); }} /></div>
          <div className="card">
            <div className="row" style={{ alignItems: "center" }}><h2 style={{ fontSize: 16, margin: 0 }}>On the shelf now</h2>
              <select style={{ flex: "0 0 auto", width: "auto" }} value={biz} onChange={(e) => setBiz(e.target.value)}><option value="">All businesses</option>{groups.map((g) => <option key={g}>{g}</option>)}</select></div>
            {shown.map((i) => <div key={i.id} className="list-item"><span>{i.name}<br /><span className="muted">{i.business_name}{+i.reorder_level ? ` · reorder at ${num(i.reorder_level)}` : ""}</span></span>
              <b>{num(i.level)} {i.unit}{packText(i, +i.level) ? <span className="muted" style={{ fontWeight: 400 }}> ({packText(i, +i.level)})</span> : null} {isLow(i) ? <span className="badge bad">Low</span> : null}</b></div>)}
            {!shown.length ? <p className="muted">No stock items yet. The CEO adds them.</p> : null}
          </div>
        </div>
        <h2 style={{ fontSize: 16 }}>Stock history</h2>
        <div className="table-wrap"><table className="data">
          <thead><tr><th>Day</th><th>Item</th><th>What</th><th className="num">Qty</th><th className="num">Left after</th><th>By</th></tr></thead>
          <tbody>{h.map((r) => <tr key={r.id} title={dateTime(r.created_at)}><td>{dateOnly(r.moved_on)}</td><td>{r.item_name}<div className="muted" style={{ fontSize: 12 }}>{r.business_name}{r.note ? ` · ${r.note}` : ""}</div></td><td>{KIND_LABEL[r.kind]}</td>
            <td className="num" style={{ color: r.qty < 0 ? "#b3261e" : "#11713f" }}>{r.qty > 0 ? "+" : ""}{num(r.qty)}</td><td className="num">{num(r.level_after)} {r.unit}</td><td>{r.created_by_name}</td></tr>)}
            {!h.length ? <tr><td colSpan={6} className="muted">Nothing recorded yet.</td></tr> : null}</tbody>
        </table></div>
      </div>
    </>
  );
}
