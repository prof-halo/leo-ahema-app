import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Bell, ShellContext, CreatedBy } from "../../components";
import { signOut, useAuth } from "../../lib/auth";
import { RefreshAppButton } from "../../lib/webUpdate";
import { AppUpdateBanner } from "../../lib/appUpdate";
import { Ico } from "../owner/OwnerLayout";
import { EarlyLeavePrompt } from "../../lib/earlyLeave";

const HOME = "M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6";
const MINUS = "M5 12h14";

function Item({ to, icon, children, end }: { to: string; icon: string; children: ReactNode; end?: boolean }) {
  return <NavLink to={to} end={end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}><Ico d={icon} /><span>{children}</span></NavLink>;
}

/** Staff app frame: the same left menu as the CEO's (a slide-out drawer on phones). */
export default function StaffLayout({ children, register }: { children: ReactNode; register?: boolean }) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => { document.body.style.overflow = open ? "hidden" : ""; return () => { document.body.style.overflow = ""; }; }, [open]);
  const initials = (profile?.full_name ?? "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <ShellContext.Provider value={true}>
      <div className={"shell" + (open ? " nav-open" : "")}>
        <header className="mobile-bar">
          <button className="icon-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Ico d="menu" size={22} /></button>
          <img src="/logo-mark.png" alt="" className="mb-logo" /><span className="brand">Leo-Ahema Ventures</span>
          <Bell to="/notifications" />
        </header>
        <div className="scrim" onClick={() => setOpen(false)} />
        <aside className="sidebar" aria-label="Main menu">
          <div className="sb-brand">
            <img className="logo" src="/logo-mark.png" alt="" />
            <div><b>Leo-Ahema Ventures</b><small>Staff</small></div>
            <span className="sb-bell"><Bell to="/notifications" /></span>
          </div>
          <NavLink to="/record/income" className="sb-cta"><Ico d="plus" /> Record income</NavLink>
          <nav>
            <Item to="/" icon={HOME} end>Dashboard</Item>
            <Item to="/record/expense" icon={MINUS}>Record expense</Item>
            <Item to="/my-transactions" icon="list">My transactions</Item>
            <div className="sec">Shop</div>
            <Item to="/cash-up" icon="cash">Cash-up</Item>
            <Item to="/deliveries" icon="truck">Delivery orders</Item>
            <Item to="/debtors" icon="debt">Debtors</Item>
            <Item to="/stock" icon="box">Stock</Item>
            <Item to="/wifi" icon="wifi">Wifi customers</Item>
            {register ? <Item to="/share-register" icon="audit">PATH company &amp; shares</Item> : null}
            <div className="sec">Me</div>
            <Item to="/attendance" icon="clock">Clock in / out</Item>
            <Item to="/profile" icon="user">My profile</Item>
            <Item to="/my-pay" icon="pay">My pay</Item>
            <Item to="/projects" icon="proj">My projects &amp; commission</Item>
            <Item to="/leave" icon="leave">Leave &amp; excuses</Item>
            <Item to="/notifications" icon="bell">Notifications</Item>
            <Item to="/app" icon="dl">App &amp; updates</Item>
          </nav>
          <div className="sb-foot">
            <RefreshAppButton />
            <div className="me">
              <div className="avatar">{initials}</div>
              <div className="who"><b>{profile?.full_name}</b><small>{profile?.employee_code}</small></div>
              <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => { if (confirm("Sign out?")) void signOut(); }}><Ico d="out" /></button>
            </div>
          </div>
        </aside>
        <main className="content"><AppUpdateBanner />{children}<CreatedBy /></main>
        {profile?.role === "employee" ? <EarlyLeavePrompt employeeId={profile.id} /> : null}
      </div>
    </ShellContext.Provider>
  );
}
