import StaffLeave from "./pages/staff/Leave";
import MyProjects from "./pages/staff/MyProjects";
import MyProfile from "./pages/MyProfile";
import AppDownload from "./pages/AppDownload";
import StaffWifi from "./pages/staff/Wifi";
import StaffDebtors from "./pages/staff/Debtors";
import StaffStock from "./pages/staff/Stock";
import CashUpPage from "./pages/staff/CashUp";
import Deliveries from "./pages/Deliveries";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth, signOut, IdleWarning } from "./lib/auth";
import { UpdateBanner } from "./lib/webUpdate";
import { DesktopNotifier } from "./lib/desktopNotify";
import Login from "./pages/Login";
import OwnerSetup from "./pages/OwnerSetup";
import Privacy from "./pages/Privacy";
import StaffHome from "./pages/staff/StaffHome";
import RecordTxn from "./pages/staff/RecordTxn";
import MyTransactions from "./pages/staff/MyTransactions";
import Attendance from "./pages/staff/Attendance";
import MyPay from "./pages/staff/MyPay";
import Notifications from "./pages/Notifications";
import OwnerLayout from "./pages/owner/OwnerLayout";
import LocationGate from "./LocationGate";
import StaffLayout from "./pages/staff/StaffLayout";
import { MfaGate } from "./lib/mfa";
import ShareRegisterPage from "./pages/ShareRegister";
import { useMyRegisters } from "./lib/shareRegister";
import ShareholderApp from "./pages/shareholder/ShareholderApp";

export default function App() {
  return <><UpdateBanner /><IdleWarning /><AppMain /></>;
}

function AppMain() {
  const { session, profile, shareholder, loading, error } = useAuth();
  const registers = useMyRegisters(profile?.role === "employee" ? profile.id : null);
  if (loading) return <div className="page center muted" style={{ paddingTop: 80 }}>Loading…</div>;

  if (session && !profile && shareholder) return <ShareholderApp />;

  if (!session || !profile) {
    return (
      <Routes>
        <Route path="/setup" element={<OwnerSetup />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="*" element={<Login notice={session ? error : null} onSignOut={session ? signOut : undefined} />} />
      </Routes>
    );
  }

  if (profile.role === "owner") {
    return (
      <>
      <DesktopNotifier fallback="/owner/notifications" />
      <Routes>
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/owner/*" element={<MfaGate><OwnerLayout /></MfaGate>} />
        {/* clock-in/out notices link to /attendance; for the CEO that is their own clock-in page */}
        <Route path="/attendance" element={<Navigate to="/owner/clock-in" replace />} />
        <Route path="*" element={<Navigate to="/owner" replace />} />
      </Routes>
      </>
    );
  }

  return (
    <StaffLayout register={!!registers?.length}>
    <DesktopNotifier fallback="/notifications" />
    <LocationGate />
    <Routes>
      <Route path="/" element={<StaffHome />} />
      <Route path="/record/:type" element={<RecordTxn />} />
      <Route path="/my-transactions" element={<MyTransactions />} />
      <Route path="/attendance" element={<Attendance />} />
      <Route path="/my-pay" element={<MyPay />} />
      <Route path="/cash-up" element={<CashUpPage />} />
      <Route path="/stock" element={<StaffStock />} />
      <Route path="/deliveries" element={<Deliveries />} />
      <Route path="/wifi" element={<StaffWifi />} />
      <Route path="/debtors" element={<StaffDebtors />} />
      <Route path="/share-register" element={registers === null ? <p className="muted">Loading…</p> : registers.length ? <ShareRegisterPage businessId={registers[0].business_id} /> : <Navigate to="/" replace />} />
      <Route path="/leave" element={<StaffLeave />} />
      <Route path="/projects" element={<MyProjects />} />
      <Route path="/app" element={<AppDownload />} />
      <Route path="/profile" element={<MyProfile />} />
      <Route path="/notifications" element={<Notifications />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </StaffLayout>
  );
}
