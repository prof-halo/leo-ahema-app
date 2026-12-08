import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { TopBar } from "../components";
import { useAuth } from "../lib/auth";
import { dateTime } from "../lib/format";
import { supabase } from "../lib/supabase";
import type { Notice } from "../lib/types";
import { PushToggle } from "../lib/push";

export function NoticeList() {
  const [rows, setRows] = useState<Notice[]>([]);
  useEffect(() => {
    supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(100).then(async ({ data }) => {
      const list = (data as Notice[]) ?? []; setRows(list);
      const unread = list.filter((x) => !x.read_at).map((x) => x.id);
      if (unread.length) await supabase.from("notifications").update({ read_at: new Date().toISOString() }).in("id", unread);
    });
  }, []);
  if (!rows.length) return <p className="muted">No notifications yet.</p>;
  return <div className="card">{rows.map((n) => (
    <div className="list-item" key={n.id} style={!n.read_at ? { fontWeight: 600 } : undefined}>
      <div><div>{n.title}</div><div className="muted">{n.body}</div><div className="muted">{dateTime(n.created_at)}</div></div>
      {n.link ? <Link to={n.link} className="btn small secondary" style={{ alignSelf: "center" }}>Open</Link> : null}
    </div>))}</div>;
}

export default function Notifications() {
  const { profile } = useAuth();
  return profile?.role === "owner" ? <div><h1>Notifications</h1><PushToggle /><NoticeList /></div> : <><TopBar back="/" /><div className="page"><h1>Notifications</h1><PushToggle /><NoticeList /></div></>;
}
