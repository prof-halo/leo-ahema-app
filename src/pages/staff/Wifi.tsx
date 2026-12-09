import { useEffect, useState } from "react";
import { TopBar } from "../../components";
import { subStatus, TakePayment, type WifiSub } from "../../lib/wifiSubs";
import { supabase } from "../../lib/supabase";

export default function StaffWifi() {
  const [rows, setRows] = useState<WifiSub[]>([]); const [pay, setPay] = useState<WifiSub | null>(null);
  const [msg, setMsg] = useState<string | null>(null); const [q, setQ] = useState("");
  const load = () => supabase.from("wifi_subscribers").select("*").eq("active", true).order("name").then(({ data }) => setRows((data as WifiSub[]) ?? []));
  useEffect(() => { void load(); }, []);
  const shown = rows.filter((r) => !q || (r.name + " " + (r.phone ?? "")).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>Wifi customers</h1>
        {msg ? <div className="alert ok">{msg}</div> : null}
        <input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="card" style={{ marginTop: 10 }}>
          {shown.map((r) => { const st = subStatus(r); return <div key={r.id} className="list-item">
            <span>{r.name}<br /><span className={"badge " + st.cls}>{st.label}</span></span>
            <button className="btn small" onClick={() => setPay(r)}>Take payment</button></div>; })}
          {!shown.length ? <p className="muted">No customers found.</p> : null}
        </div>
      </div>
      {pay ? <TakePayment s={pay} onClose={() => setPay(null)} onDone={(m) => { setPay(null); setMsg(m); void load(); }} /> : null}
    </>
  );
}
