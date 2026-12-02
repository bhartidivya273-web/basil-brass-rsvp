/**
 * One source of truth for every number the product shows. Everything on the dashboard, the
 * guest directory, the venue, the final dossier and the sandbox is computed here, from the
 * same guest list, so two screens can never disagree.
 *
 * Definitions (BUILD_SPEC and the Basil & Brass brief):
 *  invited          unique primary guest records
 *  responded        guests who gave a relevant reply (accepted, declined, unclear, attending, waitlisted)
 *  positiveParties  parties that said yes: accepted before close; attending or waitlisted after
 *  requestedSeats   sum of party sizes (1 + plus-ones) of positive parties, BEFORE allocation. Never capped.
 *  allocatedSeats   seats given out by the deterministic rules at close (attending parties only)
 *  finalHeadcount   allocatedSeats, once the event is closed
 *  vacantSeats      capacity minus allocated seats, once closed
 *  excessDemand     max(0, requestedSeats - capacity)
 */

export type MetricGuest = {
  guest_id: string;
  status: string;
  vip: boolean;
  plus_ones: number;
  /** Seats held after allocation; 0 until the event closes. */
  seats: number;
  opted_out?: boolean;
};

export type EventMetrics = {
  closed: boolean;
  capacity: number;
  invited: number;
  responded: number;
  /** responded / invited, as a whole percent; 0 when nobody is invited. */
  responseRate: number;
  awaiting: number;
  clarifying: number;
  declined: number;
  optedOut: number;
  noReply: number;
  positiveParties: number;
  requestedSeats: number;
  excessDemand: number;
  /** Capacity left if every positive party were seated (live view). */
  headroom: number;
  attendingParties: number;
  allocatedSeats: number;
  finalHeadcount: number | null;
  vacantSeats: number | null;
  primaryAttendees: number;
  accompanyingGuests: number;
  waitlistedParties: number;
  waitlistedSeats: number;
  vipTotal: number;
  vipAwaiting: number;
  vipNoReply: number;
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const size = (g: MetricGuest) => 1 + Math.max(0, g.plus_ones);

export function computeMetrics(guests: MetricGuest[], capacity: number, eventClosed: boolean): EventMetrics {
  const is = (...s: string[]) => (g: MetricGuest) => s.includes(g.status);
  const invited = guests.length;
  const responded = guests.filter(is("ACCEPTED", "DECLINED", "CLARIFYING", "ATTENDING", "WAITLISTED")).length;

  const positive = guests.filter(is("ACCEPTED", "ATTENDING", "WAITLISTED"));
  const requestedSeats = sum(positive.map(size));
  const attending = guests.filter(is("ATTENDING"));
  const waitlisted = guests.filter(is("WAITLISTED"));
  const allocatedSeats = sum(attending.map((g) => g.seats));

  return {
    closed: eventClosed,
    capacity,
    invited,
    responded,
    responseRate: invited ? Math.round((responded / invited) * 100) : 0,
    awaiting: guests.filter(is("INVITED")).length,
    clarifying: guests.filter(is("CLARIFYING")).length,
    declined: guests.filter(is("DECLINED")).length,
    optedOut: guests.filter((g) => g.opted_out).length,
    noReply: guests.filter(is("NO_REPLY")).length,
    positiveParties: positive.length,
    requestedSeats,
    excessDemand: Math.max(0, requestedSeats - capacity),
    headroom: Math.max(0, capacity - requestedSeats),
    attendingParties: attending.length,
    allocatedSeats: eventClosed ? allocatedSeats : 0,
    finalHeadcount: eventClosed ? allocatedSeats : null,
    vacantSeats: eventClosed ? capacity - allocatedSeats : null,
    primaryAttendees: eventClosed ? attending.length : 0,
    accompanyingGuests: eventClosed ? sum(attending.map((g) => Math.max(0, g.seats - 1))) : 0,
    waitlistedParties: waitlisted.length,
    waitlistedSeats: sum(waitlisted.map(size)),
    vipTotal: guests.filter((g) => g.vip).length,
    vipAwaiting: guests.filter((g) => g.vip && (g.status === "INVITED" || g.status === "CLARIFYING")).length,
    vipNoReply: guests.filter((g) => g.vip && g.status === "NO_REPLY").length,
  };
}

export type Reconciliation = { key: string; label: string; ok: boolean; detail: string };

/**
 * The checks the final report must pass before it may say "verified". Each one is computed
 * from the data, never asserted.
 */
export function reconcile(
  guests: MetricGuest[],
  capacity: number,
  opts: { tableLoad?: { table_id: string; capacity: number; occupied: number }[] } = {},
): Reconciliation[] {
  const FINAL = ["ATTENDING", "WAITLISTED", "DECLINED", "NO_REPLY"];
  const attending = guests.filter((g) => g.status === "ATTENDING");
  const total = sum(attending.map((g) => g.seats));
  const sizes = sum(attending.map(size));
  const open = guests.filter((g) => !FINAL.includes(g.status));
  const checks: Reconciliation[] = [
    {
      key: "headcount-sum",
      label: "Final headcount equals the sum of attending parties",
      ok: total === sizes,
      detail: `${total} seats against ${sizes} from party sizes.`,
    },
    {
      key: "capacity",
      label: "Final headcount does not exceed venue capacity",
      ok: total <= capacity,
      detail: `${total} of ${capacity} seats.`,
    },
    {
      key: "accounted",
      label: "Every invited guest has a final outcome",
      ok: open.length === 0,
      detail: open.length === 0 ? `${guests.length} of ${guests.length} guests settled.` : `${open.length} guest(s) still undecided: ${open.map((g) => g.guest_id).join(", ")}.`,
    },
    {
      key: "waitlist-zero",
      label: "No waitlisted or declined guest holds a seat",
      ok: guests.every((g) => g.status === "ATTENDING" || g.seats === 0),
      detail: "Only attending parties hold seats.",
    },
  ];
  if (opts.tableLoad) {
    const over = opts.tableLoad.filter((t) => t.occupied > t.capacity);
    checks.push({
      key: "tables",
      label: "No table holds more people than it has chairs",
      ok: over.length === 0,
      detail: over.length === 0 ? `${opts.tableLoad.length} tables checked.` : `Over capacity: ${over.map((t) => t.table_id).join(", ")}.`,
    });
  }
  return checks;
}
