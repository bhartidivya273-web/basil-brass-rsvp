/** One accepted guest and the people they bring, seated or waitlisted as one unit. */
export type Party = {
  pk: number;
  vip: boolean;
  plus_ones: number;
  /** When Gmail received the accepting reply. */
  replied_at: Date;
  /** File order, used only to break reply-time ties. */
  position: number;
};

export type Allocation = {
  attending: { pk: number; seats: number }[];
  /** `seats` = the party size they would have needed. */
  waitlisted: { pk: number; seats: number }[];
  total: number;
};

/** The order parties are considered: VIPs first, then by reply time, then file order. */
export function seatingOrder<T extends Pick<Party, "vip" | "replied_at" | "position">>(parties: T[]): T[] {
  return [...parties].sort(
    (a, b) =>
      Number(b.vip) - Number(a.vip) ||
      a.replied_at.getTime() - b.replied_at.getTime() ||
      a.position - b.position,
  );
}

/**
 * Spec section 7, run once at window close. VIP parties first (by reply time), then the rest by
 * reply time. A party that doesn't fit is waitlisted whole, and the walk continues, so a later,
 * smaller party can still take the remaining seats. Never seats more than capacity.
 */
export function allocate(parties: Party[], capacity: number): Allocation {
  const order = seatingOrder(parties);
  const attending: Allocation["attending"] = [];
  const waitlisted: Allocation["waitlisted"] = [];
  let total = 0;
  for (const p of order) {
    const size = 1 + Math.max(0, Math.floor(p.plus_ones));
    if (total + size <= capacity) {
      attending.push({ pk: p.pk, seats: size });
      total += size;
    } else {
      waitlisted.push({ pk: p.pk, seats: size });
    }
  }
  if (total > capacity) throw new Error(`allocate: ${total} seats exceeds capacity ${capacity}`);
  return { attending, waitlisted, total };
}
