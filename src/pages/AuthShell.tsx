import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CreatedBy } from "../components";

/** Branded black-and-gold frame shared by the sign-in, signed-out and CEO code screens.
 *  Phones: lion + name on top, card below. Desktop: brand panel on the left, card on the right. */
export default function AuthShell({ children, links = true }: { children: ReactNode; links?: boolean }) {
  return (
    <div className="auth-shell">
      <aside className="auth-brand">
        <img className="auth-lion" src="/logo-mark.png" alt="" width={256} height={256} />
        <div className="auth-name">LEO-AHEMA <span>VENTURES</span></div>
        <p className="auth-tag">One app for sales, attendance and pay across all three businesses.</p>
        <ul className="auth-biz" aria-label="Businesses">
          <li>LeoPrints</li>
          <li>LeoNet Wifi</li>
          <li>Ahema Aqua</li>
        </ul>
      </aside>
      <main className="auth-main">
        <div className="auth-panel">{children}</div>
        {links ? (
          <p className="auth-links">
            <a href="https://github.com/prof-halo/leo-ahema-app/releases/download/latest-apk/leo-ahema-staff.apk">Android staff app</a>
            <span aria-hidden="true">·</span>
            <a href="https://github.com/prof-halo/leo-ahema-app/releases/download/latest-windows/Leo-Ahema-Ventures-Setup.exe">Windows app</a>
            <span aria-hidden="true">·</span>
            <Link to="/privacy">Privacy and location notice</Link>
          </p>
        ) : null}
        <CreatedBy />
      </main>
    </div>
  );
}
