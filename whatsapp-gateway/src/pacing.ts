import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import { GatewayError } from './errors.js';

dayjs.extend(utc);

/**
 * Human-like pacing to lower the chance WhatsApp flags the number (unofficial client; demo use).
 * Minimum gap between sends from one tenant, plus random jitter.
 */
export const MIN_GAP_MS = 1500;
export const JITTER_MS = 2000;
/** New (never messaged today) recipients per tenant per India calendar day. */
export const DAILY_NEW_RECIPIENTS = 40;
/** India Standard Time offset for the daily counter. */
const IST_OFFSET_MIN = 330;

export interface Clock { now(): number; sleep(ms: number): Promise<void> }
export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/** Serialises sends per tenant with spacing, and caps new recipients per day. */
export class SendPacer {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly lastSent = new Map<string, number>();
  private readonly recipients = new Map<string, { day: string; set: Set<string> }>();

  constructor(private readonly clock: Clock = realClock, private readonly random: () => number = Math.random) {}

  schedule<T>(tenantId: string, recipient: string, send: () => Promise<T>): Promise<T> {
    const day = dayjs(this.clock.now()).utcOffset(IST_OFFSET_MIN).format('YYYY-MM-DD');
    const r = this.recipients.get(tenantId);
    const today = r && r.day === day ? r : { day, set: new Set<string>() };
    if (!today.set.has(recipient) && today.set.size >= DAILY_NEW_RECIPIENTS) {
      return Promise.reject(new GatewayError(429, 'LIMIT_EXCEEDED', `Daily limit of ${DAILY_NEW_RECIPIENTS} new WhatsApp contacts reached`, 'Try again tomorrow, or contact the remaining dealers yourself'));
    }
    today.set.add(recipient);
    this.recipients.set(tenantId, today);

    const prev = this.queues.get(tenantId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(async () => {
      const last = this.lastSent.get(tenantId);
      const wait = last === undefined ? 0 : last + MIN_GAP_MS + Math.floor(this.random() * JITTER_MS) - this.clock.now();
      if (wait > 0) await this.clock.sleep(wait);
      try { return await send(); } finally { this.lastSent.set(tenantId, this.clock.now()); }
    });
    this.queues.set(tenantId, next);
    return next;
  }
}
