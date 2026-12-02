"use client";

import Signature from "./Signature";
import { I, Words } from "./ui";

/** The first screen when no event exists: an aubergine, cinematic welcome that opens onto the light workspace below it. */
export default function Welcome({ onCreate, onSample, onHow }: { onCreate: () => void; onSample: () => void; onHow: () => void }) {
  return (
    <div className="stack">
      <section className="hero-band" aria-labelledby="welcome-title">
        <span className="hero-orb hero-orb-a" aria-hidden="true" />
        <span className="hero-orb hero-orb-b" aria-hidden="true" />
        <div className="hero-in">
          <div>
            <p className="hero-eyebrow">Basil &amp; Brass Events</p>
            <h1 id="welcome-title">
              <Words text="Every guest accounted for." />{" "}
              <em className="sweep">
                <Words text="Every event under control." />
              </em>
            </h1>
            <p className="hero-lede hero-fade">From the first invitation to the final headcount, without chasing a single guest.</p>
            <div className="cta">
              <button type="button" className="btn btn-primary btn-lg" onClick={onCreate}>
                {I.plus} Create an event
              </button>
              <button type="button" className="btn btn-hero" onClick={onSample}>
                {I.play} Explore a sample event
              </button>
            </div>
            <p className="hero-journey hero-steps" aria-label="How it works">
              <span>Upload once</span>
              <i>→</i>
              <span>Collect replies automatically</span>
              <i>→</i>
              <span>Receive a reliable headcount</span>
            </p>
          </div>
          <Signature dark />
        </div>
      </section>

      <section className="problem" aria-label="The problem this solves">
        <div>
          <b>1 in 3</b>
          <span>events end with the wrong headcount today</span>
        </div>
        <div>
          <b>₹40,000 to ₹60,000</b>
          <span>wasted each time the caterer over-orders</span>
        </div>
        <div>
          <b>2 hours</b>
          <span>to a final headcount, with no one chasing guests</span>
        </div>
      </section>
      <p className="muted small">
        Figures from the Basil &amp; Brass case brief: they describe today&apos;s manual process, not results from this product. Guests and the host are the only people ever contacted, never the caterer.{" "}
        <button type="button" className="link" onClick={onHow}>
          See how it works
        </button>
      </p>
    </div>
  );
}
