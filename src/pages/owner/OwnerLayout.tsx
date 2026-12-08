import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { TopBar } from "../../components";
import Overview from "./Overview";
import Payroll from "./Payroll";
import WorkbookSync from "./WorkbookSync";
import Transactions from "./Transactions";
import Corrections from "./Corrections";
import Employees from "./Employees";
import Businesses from "./Businesses";
import Lists from "./Lists";
import AuditLog from "./AuditLog";
import AttendanceAdmin from "./AttendanceAdmin";
import Notifications from "../Notifications";

export default function OwnerLayout() {
  const l = ({ isActive }: { isActive: boolean }) => (isActive ? "active" : "");
  return (
    <>
      <TopBar />
      <div className="owner">
        <nav className="side">
          <div className="sec">Finance</div>
          <NavLink className={l} to="/owner" end>Dashboard</NavLink>
          <NavLink className={l} to="/owner/transactions">Transactions</NavLink>
          <NavLink className={l} to="/owner/corrections">Corrections</NavLink>
          <div className="sec">Staff</div>
          <NavLink className={l} to="/owner/attendance">Attendance</NavLink>
          <NavLink className={l} to="/owner/payroll">Payroll</NavLink>
          <NavLink className={l} to="/owner/notifications">Notifications</NavLink>
          <div className="sec">Manage</div>
          <NavLink className={l} to="/owner/employees">Employees</NavLink>
          <NavLink className={l} to="/owner/businesses">Businesses</NavLink>
          <NavLink className={l} to="/owner/lists">Categories &amp; payment</NavLink>
          <NavLink className={l} to="/owner/workbook">Excel workbook</NavLink>
          <NavLink className={l} to="/owner/audit">Audit trail</NavLink>
        </nav>
        <main>
          <Routes>
            <Route index element={<Overview />} />
            <Route path="transactions" element={<Transactions />} />
            <Route path="corrections" element={<Corrections />} />
            <Route path="employees" element={<Employees />} />
            <Route path="businesses" element={<Businesses />} />
            <Route path="lists" element={<Lists />} />
            <Route path="audit" element={<AuditLog />} />
            <Route path="workbook" element={<WorkbookSync />} />
            <Route path="attendance" element={<AttendanceAdmin />} />
            <Route path="payroll" element={<Payroll />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="*" element={<Navigate to="/owner" replace />} />
          </Routes>
        </main>
      </div>
    </>
  );
}
