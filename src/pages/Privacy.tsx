import { Link } from "react-router-dom";
export default function Privacy() {
  return (
    <div className="page">
      <h1>Privacy and location notice</h1>
      <div className="card">
        <h2>Who runs this app</h2>
        <p>This app is run by Leo-Ahema Ventures (LeoPrints, LeoNet Wifi and Ahema Aqua) to record business income and expenses and staff attendance.</p>
        <h2>What we record</h2>
        <ul>
          <li>Your name, Employee ID and the transactions you submit, with the date and time.</li>
          <li>Your phone's location <b>only</b> at these moments: when you submit a transaction (if you allow it), when you clock in, when you clock out, and when you enter or leave a workplace boundary after clocking in.</li>
          <li>Basic device information (phone model and app version) with attendance events.</li>
        </ul>
        <h2>What we do not do</h2>
        <ul>
          <li>We do not track your location continuously or outside working time. Location monitoring stops when you clock out.</li>
          <li>We do not sell or share your information. Only the owner can see attendance and location records.</li>
        </ul>
        <h2>Why</h2>
        <p>To confirm attendance at the workplace, to clock you out automatically if you leave the workplace and do not return within the grace period, and to keep an accurate record of business money.</p>
        <h2>Your choices</h2>
        <p>You can refuse location permission. You can still record transactions and clock in or out, but those records are marked "no location" for the owner to review. If you think an automatic clock-out was wrong, you can send an explanation in the app.</p>
        <h2>How long we keep it</h2>
        <p>Financial records are kept as business accounting records. Attendance and location records are kept for 24 months unless the owner sets a different period.</p>
        <h2>Questions</h2>
        <p>Speak to the owner of Leo-Ahema Ventures.</p>
      </div>
      <Link to="/">Back</Link>
    </div>
  );
}
