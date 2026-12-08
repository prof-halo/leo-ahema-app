import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export interface Wifi { employee_id: string; username: string; password: string; note: string | null; updated_at: string }

/** Owner: save (or clear) an employee's WiFi login. Returns an error message or null. */
export async function saveWifi(employeeId: string, username: string, password: string): Promise<string | null> {
  const u = username.trim(), p = password.trim();
  if (!u && !p) {
    const { error } = await supabase.from("employee_wifi").delete().eq("employee_id", employeeId);
    return error ? error.message : null;
  }
  const { data, error } = await supabase.from("employee_wifi").upsert({ employee_id: employeeId, username: u, password: p }).select("employee_id");
  if (error) return error.message.includes("employee_wifi") ? "The WiFi update has not been added to the database yet." : error.message;
  return data?.length ? null : "The WiFi login was not saved.";
}

/** Employee: their own WiFi username and password, password hidden until tapped. */
export function MyWifiCard() {
  const [w, setW] = useState<Wifi | null | undefined>(undefined);
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { void supabase.from("employee_wifi").select("*").maybeSingle().then(({ data, error }) => setW(error ? null : (data as Wifi | null))); }, []);
  if (w === undefined) return null;
  const copy = (label: string, v: string) => { void navigator.clipboard?.writeText(v).then(() => { setCopied(label); setTimeout(() => setCopied(null), 1500); }); };
  return (
    <div className="card wifi-card">
      <h2 style={{ marginBottom: 8 }}>📶 My WiFi login</h2>
      {!w ? <p className="muted" style={{ margin: 0 }}>Your WiFi login has not been added yet. Ask the owner.</p> : <>
        <div className="wifi-row"><span className="muted">Username</span><b>{w.username || "–"}</b>{w.username ? <button className="btn small secondary" onClick={() => copy("u", w.username)}>{copied === "u" ? "Copied" : "Copy"}</button> : null}</div>
        <div className="wifi-row"><span className="muted">Password</span><b style={{ fontFamily: "monospace" }}>{w.password ? (show ? w.password : "••••••••") : "–"}</b>
          {w.password ? <><button className="btn small secondary" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button><button className="btn small secondary" onClick={() => copy("p", w.password)}>{copied === "p" ? "Copied" : "Copy"}</button></> : null}</div>
      </>}
    </div>
  );
}
