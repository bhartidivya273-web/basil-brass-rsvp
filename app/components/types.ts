import type { HostSummary } from "@/lib/hostSummary";
import type { Attention, ControlSnapshot, TimelineEntry } from "@/lib/controlRoom";

export type BoardGuest = {
  guest_id: string;
  name: string;
  status: string;
  seats: number;
  vip: boolean;
  plus_ones: number;
  dietary: { guest: string[]; plus_ones: string[][] };
};

export type StatusResponse = {
  ok: boolean;
  event: {
    event_id: string;
    name: string;
    status: string;
    capacity: number;
    window_closes_at: string;
    final_sent: boolean;
  } | null;
  lines: string[];
  summary: HostSummary | null;
  guests: BoardGuest[];
};

export type TickSummary = {
  ran: boolean;
  skipped?: string;
  invites_sent?: number;
  replies_processed?: number;
  clarifications_sent?: number;
  waiting?: number;
  errors?: string[];
};

export type ControlResponse = ControlSnapshot & {
  ok: boolean;
  error?: string;
  timeline: TimelineEntry[];
  attention: Attention[];
};
