import UploadForm from "./UploadForm";
import StatusBoard from "./StatusBoard";

/** Static page: no data fetching, no server call on load. */
export default function Home() {
  return (
    <main className="wrap">
      <header>
        <p className="brand">Basil &amp; Brass Events</p>
        <h1>Basil &amp; Brass RSVP</h1>
        <p className="lede">
          Upload one guest list. We email the guests, collect their replies, and send the host a
          final headcount and dietary summary.
        </p>
      </header>

      <section className="card" aria-labelledby="upload-heading">
        <h2 id="upload-heading">Upload a guest list</h2>
        <p className="hint">
          One .xlsx file per event, with a <code>Guests</code> sheet and an <code>Event</code> sheet.{" "}
          <a href="/template.xlsx" download>
            Download the template
          </a>
        </p>
        <UploadForm />
      </section>

      <StatusBoard />
    </main>
  );
}
