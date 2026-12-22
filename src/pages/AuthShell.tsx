import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CreatedBy } from "../components";
import { GROUP } from "../lib/company";

/** ARLEOSA Group frame shared by the sign-in, signed-out, CEO code and CEO setup screens. Everyone sees these
 *  before the app knows which business they belong to, so they carry the group's name, not a business's.
 *  Phones: logo + name on top, card below. Desktop: brand panel on the left, card on the right. */
export default function AuthShell({ children, links = true }: { children: ReactNode; links?: boolean }) {
  // The browser tab shows the group name here too, and goes back to the app's own title after signing in.
  useEffect(() => { const before = document.title; document.title = GROUP.name; return () => { document.title = before; }; }, []);
  return (
    <div className="auth-shell">
      <aside className="auth-brand">
        <img className="auth-logo" src="/arleosa-icon-512.png" alt="" width={512} height={512} />
        <div className="auth-name">ARLEOSA <span>GROUP LIMITED</span></div>
        <p className="auth-tag">One app for sales, attendance and pay across all four businesses.</p>
        <ul className="auth-biz" aria-label="Businesses">
          <li>LeoPrints</li>
          <li>LeoNet Wifi</li>
          <li>Ahema Aqua</li>
          <li>PATH Group Limited</li>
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
