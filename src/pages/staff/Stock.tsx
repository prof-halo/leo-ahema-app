import { useEffect, useState } from "react";
import { TopBar } from "../../components";
import { isLow, num, type StockItem } from "../../lib/stock";
import { supabase } from "../../lib/supabase";
import StockForm from "../StockForm";

export default function StaffStock() {
  const [items, setItems] = useState<StockItem[]>([]); const [msg, setMsg] = useState<string | null>(null);
  const load = () => supabase.from("stock_levels").select("*").eq("active", true).order("business_name").order("sort_order").then(({ data }) => setItems((data as StockItem[]) ?? []));
  useEffect(() => { void load(); }, []);
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>Stock</h1>
        {msg ? <div className="alert ok">{msg}</div> : null}
        <div className="card"><StockForm items={items} onDone={(m) => { setMsg(m); void load(); }} /></div>
        <div className="card">
          <h2 style={{ fontSize: 16 }}>On the shelf now</h2>
          {items.map((i) => <div key={i.id} className="list-item"><span>{i.name}<br /><span className="muted">{i.business_name}</span></span>
            <b>{num(i.level)} {i.unit} {isLow(i) ? <span className="badge bad">Low</span> : null}</b></div>)}
        </div>
      </div>
    </>
  );
}
