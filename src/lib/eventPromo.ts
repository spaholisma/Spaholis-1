import { HOLIS_WHATSAPP_URL } from "@/lib/whatsapp";
import { supabase } from "@/integrations/supabase/client";

/**
 * The event promoted on the website right now (src/components/EventPromo.tsx):
 * a window with its flyer and a button that opens Holis' WhatsApp.
 *
 * It takes itself down: it shows only while the event is on the schedule at
 * this very date and time and has not started — cancel or move it in Admin →
 * Classes and the window stops showing. For the next event, change this block.
 */
export const EVENT_PROMO = {
  classId: "4f0eb8b4-a971-4865-9cc8-96193a97ea97",
  /** Tuesday, December 29, 2026 · 5:00 PM in Costa Rica. */
  startsAt: "2026-12-29T23:00:00.000Z",
  title: "Cacao, Breathwork & Gong Bath",
  /** The flyer down to the date (1080×850); the rest is text, so it reads well on a phone. */
  image: "/events/cacao-breathwork-gong-2026-12-29-promo.jpg",
  delaySeconds: 2.5,
} as const;

/** Holis' WhatsApp with the message already written. */
export const eventPromoWhatsApp = (es: boolean): string =>
  `${HOLIS_WHATSAPP_URL}?text=${encodeURIComponent(
    es
      ? `¡Hola! Quiero inscribirme en ${EVENT_PROMO.title} con Kerri & Anja, el martes 29 de diciembre a las 5:00 PM.`
      : `Hi! I'd like to sign up for ${EVENT_PROMO.title} with Kerri & Anja on Tuesday, December 29 at 5:00 PM.`,
  )}`;

/** Is it still on the schedule, not cancelled and not started? */
export async function eventPromoIsOn(now: Date = new Date()): Promise<boolean> {
  if (now.getTime() >= new Date(EVENT_PROMO.startsAt).getTime()) return false;
  const { data, error } = await supabase
    .from("class_schedule")
    .select("id")
    .eq("class_id", EVENT_PROMO.classId)
    .eq("start_time", EVENT_PROMO.startsAt)
    .eq("is_cancelled", false)
    .limit(1);
  return !error && (data?.length ?? 0) > 0;
}

// Once per visit, like the Wellness Programs window (lib/promoPopup).
const SEEN_KEY = `holis-event-promo-seen:${EVENT_PROMO.startsAt}`;

export function eventPromoSeen(): boolean {
  try {
    return window.sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markEventPromoSeen(): void {
  try {
    window.sessionStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* storage blocked — nothing to remember */
  }
}
