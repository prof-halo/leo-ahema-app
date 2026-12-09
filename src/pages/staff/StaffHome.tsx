import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { flush, onQueueChange, pending } from "../../lib/queue";
import { PushToggle } from "../../lib/push";
import { MyWifiCard } from "../../lib/wifi";
import { MyDashboard } from "../../lib/staffDash";

export default function StaffHome() {
  const { profile } = useAuth();
  const [queued, setQueued] = useState(pending().length);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const off = onQueueChange(() => setQueued(pending().length));
    const on = () => setOnline(navigator.onLine);
    window.addEventListener("online", on); window.addEventListener("offline", on);
    void flush();
    return () => { off(); window.removeEventListener("online", on); window.removeEventListener("offline", on); };
  }, []);
  return (
    <>
      <TopBar />
      <div className="page">
        {!online ? <div className="alert warn">You are offline. Transactions will be saved on this phone and sent when you are back online.</div> : null}
        {queued > 0 ? <div className="alert warn">{queued} transaction{queued > 1 ? "s" : ""} waiting to send. <Link to="/my-transactions">View</Link></div> : null}
        {profile ? <MyDashboard profile={profile} /> : null}
        <PushToggle compact light />

        <div style={{ marginTop: 14 }}><MyWifiCard /></div>
        <p className="muted center" style={{ marginTop: 24 }}><Link to="/privacy">Privacy and location notice</Link></p>
      </div>
    </>
  );
}
