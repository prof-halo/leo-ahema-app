import { useState } from "react";
import { ErrorBox } from "../../components";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { TxnType } from "../../lib/types";

export default function Lists() {
  const { categories, methods, reload } = useRefData(true);
  const [err, setErr] = useState<string | null>(null);
  const [newCat, setNewCat] = useState<{ name: string; type: TxnType }>({ name: "", type: "Income" });
  const [newPm, setNewPm] = useState("");

  async function run(p: PromiseLike<{ error: { message: string } | null }>) { setErr(null); const { error } = await p; if (error) setErr(error.message.includes("unique") ? "That name already exists." : error.message); else reload(); }
  const rename = (table: "categories" | "payment_methods", id: string, old: string) => {
    const name = prompt("New name (past transactions keep the old name):", old);
    if (name && name.trim() && name !== old) void run(supabase.from(table).update({ name: name.trim() }).eq("id", id));
  };

  return (
    <div>
      <h1>Categories and payment methods</h1>
      <p className="muted">Deactivated items disappear from staff forms but stay on past transactions. New categories should also be added to the workbook's Lists sheet so its category charts include them.</p>
      <ErrorBox msg={err} />
      <div className="row" style={{ alignItems: "flex-start" }}>
        {(["Income", "Expense"] as TxnType[]).map((t) => (
          <div className="card" key={t}>
            <h2>{t} categories</h2>
            {categories.filter((c) => c.type === t).map((c) => (
              <div className="list-item" key={c.id} style={!c.active ? { opacity: 0.5 } : undefined}>
                <span>{c.name}</span>
                <span className="row" style={{ flex: "0 0 auto", gap: 6 }}>
                  <button className="btn small secondary" onClick={() => rename("categories", c.id, c.name)}>Rename</button>
                  <button className="btn small secondary" onClick={() => run(supabase.from("categories").update({ active: !c.active }).eq("id", c.id))}>{c.active ? "Deactivate" : "Activate"}</button>
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="card">
        <h2>Add a category</h2>
        <div className="row">
          <select value={newCat.type} onChange={(e) => setNewCat({ ...newCat, type: e.target.value as TxnType })} style={{ flex: "0 0 140px" }}><option>Income</option><option>Expense</option></select>
          <input value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} placeholder="Category name" />
          <button className="btn" style={{ flex: "0 0 auto" }} disabled={!newCat.name.trim()} onClick={() => { void run(supabase.from("categories").insert({ name: newCat.name.trim(), type: newCat.type, sort_order: 100 })); setNewCat({ ...newCat, name: "" }); }}>Add</button>
        </div>
      </div>
      <div className="card">
        <h2>Payment methods</h2>
        {methods.map((m) => (
          <div className="list-item" key={m.id} style={!m.active ? { opacity: 0.5 } : undefined}>
            <span>{m.name}</span>
            <span className="row" style={{ flex: "0 0 auto", gap: 6 }}>
              <button className="btn small secondary" onClick={() => rename("payment_methods", m.id, m.name)}>Rename</button>
              <button className="btn small secondary" onClick={() => run(supabase.from("payment_methods").update({ active: !m.active }).eq("id", m.id))}>{m.active ? "Deactivate" : "Activate"}</button>
            </span>
          </div>
        ))}
        <div className="row" style={{ marginTop: 10 }}>
          <input value={newPm} onChange={(e) => setNewPm(e.target.value)} placeholder="New payment method" />
          <button className="btn" style={{ flex: "0 0 auto" }} disabled={!newPm.trim()} onClick={() => { void run(supabase.from("payment_methods").insert({ name: newPm.trim(), sort_order: 100 })); setNewPm(""); }}>Add</button>
        </div>
      </div>
    </div>
  );
}
