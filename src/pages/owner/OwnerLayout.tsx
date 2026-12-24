import Debts from "./Debts";
import Customers from "./Customers";
import Deliveries from "../Deliveries";
import LeaveRequests from "./LeaveRequests";
import ReportsBackups from "./ReportsBackups";
import PriceList from "./PriceList";
import Approvals from "./Approvals";
import Performance from "./Performance";
import Security from "./Security";
import Projects from "./Projects";
import AppDownload from "../AppDownload";
import WifiSubscribers from "./WifiSubscribers";
import OwnerStock from "./Stock";
import CashUps from "./CashUps";
import Owners from "./Owners";
import ShareRegisterPage from "../ShareRegister";
import { useMyRegisters } from "../../lib/shareRegister";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Bell, CreatedBy } from "../../components";
import MyProfile from "../MyProfile";
import { signOut, useAuth } from "../../lib/auth";
import { RefreshAppButton } from "../../lib/webUpdate";
import { PushToggle } from "../../lib/push";
import Overview from "./Overview";
import Payroll from "./Payroll";
import WorkbookSync from "./WorkbookSync";
import RecordEntry from "./RecordEntry";
import Transactions from "./Transactions";
import Corrections from "./Corrections";
import Employees from "./Employees";
import Businesses from "./Businesses";
import Lists from "./Lists";
import AuditLog from "./AuditLog";
import AttendanceAdmin from "./AttendanceAdmin";
import Notifications from "../Notifications";
import Attendance from "../staff/Attendance";

const P: Record<string, string> = {
  dash: "M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z",
  plus: "M12 5v14M5 12h14",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  fix: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  clock: "M12 7v5l3 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  pay: "M2 7h20v12H2zM2 11h20M6 15h4",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  shop: "M3 9l1-5h16l1 5M4 9v11h16V9M9 20v-6h6v6M3 9h18",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8zM7 7h.01",
  sheet: "M4 3h16v18H4zM4 9h16M4 15h16M10 3v18",
  audit: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  out: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  menu: "M3 6h18M3 12h18M3 18h18",
  box: "M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
  wifi: "M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 20h.01",
  debt: "M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  leave: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  cloud: "M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9zM12 12v6M9 15l3 3 3-3",
  dl: "M12 3v12M7 10l5 5 5-5M5 21h14",
  proj: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  perf: "M3 3v18h18M7 15l4-4 3 3 6-6",
  check: "M20 6 9 17l-5-5",
  price: "M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01",
  cash: "M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01",
  truck: "M1 3h15v13H1zM16 8h4l3 3v5h-7M5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
};
export const Ico = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[d] ?? d} /></svg>
);

function Item({ to, icon, children, end }: { to: string; icon: string; children: ReactNode; end?: boolean }) {
  return <NavLink to={to} end={end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}><Ico d={icon} /><span>{children}</span></NavLink>;
}

export default function OwnerLayout() {
  const { profile } = useAuth();
  const registers = useMyRegisters(profile?.id);
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => { document.body.style.overflow = open ? "hidden" : ""; return () => { document.body.style.overflow = ""; }; }, [open]);
  const initials = (profile?.full_name ?? "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className={"shell" + (open ? " nav-open" : "")}>
      <header className="mobile-bar">
        <button className="icon-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Ico d="menu" size={22} /></button>
        <img src="/arleosa-mark.png" alt="" className="mb-logo group-mark" /><span className="brand">ARLEOSA Group</span>
        <Bell to="/owner/notifications" />
      </header>
      <div className="scrim" onClick={() => setOpen(false)} />
      <aside className="sidebar" aria-label="Main menu">
        <div className="sb-brand">
          <img className="logo group-mark" src="/arleosa-mark.png" alt="ARLEOSA Group" />
          <div><b>ARLEOSA GROUP LIMITED</b><small>Business Management System</small></div>
          <span className="sb-bell"><Bell to="/owner/notifications" /></span>
        </div>
        <NavLink to="/owner/record" className="sb-cta"><Ico d="plus" /> Record entry</NavLink>
        <nav>
          <div className="sec">Finance</div>
          <Item to="/owner" icon="dash" end>CEO Dashboard</Item>
          <Item to="/owner/transactions" icon="list">Transactions</Item>
          <Item to="/owner/cash-ups" icon="cash">Cash-ups</Item>
          <Item to="/owner/approvals" icon="check">Expense approvals</Item>
          <Item to="/owner/corrections" icon="fix">Corrections</Item>
          <Item to="/owner/stock" icon="box">Stock</Item>
          <Item to="/owner/wifi" icon="wifi">Wifi subscribers</Item>
          <Item to="/owner/deliveries" icon="truck">Delivery orders</Item>
          <Item to="/owner/customers" icon="users">Customers</Item>
          <Item to="/owner/debts" icon="debt">Debtors &amp; creditors</Item>
          <Item to="/owner/projects" icon="proj">Project work</Item>
          <Item to="/owner/owners" icon="users">Shareholders &amp; capital</Item>
          {registers?.length ? <Item to="/owner/share-register" icon="audit">Company &amp; share register</Item> : null}
          <div className="sec">Staff</div>
          <Item to="/owner/performance" icon="perf">Staff performance</Item>
          <Item to="/owner/clock-in" icon="clock">My clock-in</Item>
          <Item to="/owner/attendance" icon="clock">Attendance</Item>
          <Item to="/owner/payroll" icon="pay">Payroll &amp; salaries</Item>
          <Item to="/owner/leave" icon="leave">Leave requests</Item>
          <Item to="/owner/notifications" icon="bell">Notifications</Item>
          <div className="sec">Manage</div>
          <Item to="/owner/employees" icon="users">Employees</Item>
          <Item to="/owner/businesses" icon="shop">Businesses</Item>
          <Item to="/owner/prices" icon="price">Price list</Item>
          <Item to="/owner/lists" icon="tag">Categories &amp; payment</Item>
          <Item to="/owner/workbook" icon="sheet">Excel workbook</Item>
          <Item to="/owner/backups" icon="cloud">Reports &amp; backups</Item>
          <Item to="/owner/audit" icon="audit">Activity log</Item>
          <Item to="/owner/profile" icon="user">My profile</Item>
          <Item to="/owner/security" icon="lock">Account security</Item>
          <Item to="/owner/app" icon="dl">App &amp; updates</Item>
        </nav>
        <div className="sb-foot">
          <RefreshAppButton />
          <PushToggle compact text="Get a pop-up on this device for staff clock-ins and other alerts." />
          <div className="me">
            <div className="avatar">{initials}</div>
            <div className="who"><b>{profile?.full_name}</b><small>CEO</small></div>
            <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => { if (confirm("Sign out?")) void signOut(); }}><Ico d="out" /></button>
          </div>
        </div>
      </aside>
      <main className="content">
        <Routes>
          <Route index element={<Overview />} />
          <Route path="record" element={<RecordEntry />} />
          <Route path="transactions" element={<Transactions />} />
          <Route path="cash-ups" element={<CashUps />} />
          <Route path="wifi" element={<WifiSubscribers />} />
          <Route path="debts" element={<Debts />} />
          <Route path="customers" element={<Customers />} />
          <Route path="deliveries" element={<Deliveries owner />} />
          <Route path="owners" element={<Owners />} />
          <Route path="share-register" element={registers === null ? <p className="muted">Loading…</p> : registers.length ? <ShareRegisterPage businessId={registers[0].business_id} group /> : <Navigate to="/owner" replace />} />
          <Route path="leave" element={<LeaveRequests />} />
          <Route path="backups" element={<ReportsBackups />} />
          <Route path="prices" element={<PriceList />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="performance" element={<Performance />} />
          <Route path="security" element={<Security />} />
          <Route path="profile" element={<MyProfile />} />
          <Route path="projects" element={<Projects />} />
          <Route path="app" element={<AppDownload />} />
          <Route path="stock" element={<OwnerStock />} />
          <Route path="corrections" element={<Corrections />} />
          <Route path="employees" element={<Employees />} />
          <Route path="businesses" element={<Businesses />} />
          <Route path="lists" element={<Lists />} />
          <Route path="audit" element={<AuditLog />} />
          <Route path="workbook" element={<WorkbookSync />} />
          <Route path="attendance" element={<AttendanceAdmin />} />
          <Route path="clock-in" element={<Attendance ceo />} />
          <Route path="payroll" element={<Payroll />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="*" element={<Navigate to="/owner" replace />} />
        </Routes>
        <CreatedBy />
      </main>
    </div>
  );
}
