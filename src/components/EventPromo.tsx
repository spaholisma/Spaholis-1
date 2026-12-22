import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useLocation } from "react-router-dom";
import { Clock, MapPin, MessageCircle, Tag, X } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageProvider";
import { shouldShowPromo } from "@/lib/promoPopup";
import {
  EVENT_PROMO, eventPromoIsOn, eventPromoSeen, eventPromoWhatsApp, markEventPromoSeen,
} from "@/lib/eventPromo";

const COPY = {
  en: { local: "local rates available", cta: "Sign up via WhatsApp", close: "Close" },
  es: { local: "tarifas locales disponibles", cta: "Inscribirme por WhatsApp", close: "Cerrar" },
} as const;

/** Waits for the flyer (5 s at most), so the window doesn't open with a blank space. */
function flyerReady(): Promise<unknown> {
  const img = new Image();
  img.src = EVENT_PROMO.image;
  if (typeof img.decode !== "function") return Promise.resolve();
  return Promise.race([img.decode().catch(() => undefined), new Promise((done) => window.setTimeout(done, 5000))]);
}

/**
 * The event flyer as a window over the site: the flyer's own picture and
 * colours, its details as text, and "Sign up" as a real button to Holis'
 * WhatsApp. Opens once per visit, never on booking, sign-in or admin pages;
 * closes with the X, Escape or a click outside. See lib/eventPromo.
 */
export default function EventPromo() {
  const { pathname } = useLocation();
  const { language } = useLanguage();
  const es = language === "es";
  const t = COPY[es ? "es" : "en"];
  const [open, setOpen] = useState(false);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    // Not inside the admin's content-editor preview frame.
    if (window.self !== window.top || eventPromoSeen()) return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      if (!shouldShowPromo(pathRef.current) || !(await eventPromoIsOn())) return;
      await flyerReady();
      if (!alive || !shouldShowPromo(pathRef.current)) return;
      markEventPromoSeen();
      setOpen(true);
    }, EVENT_PROMO.delaySeconds * 1000);
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);

  // Moving to a page where it doesn't belong (e.g. straight to /book) closes it.
  useEffect(() => {
    if (!shouldShowPromo(pathname)) setOpen(false);
  }, [pathname]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[3px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 duration-300" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-[60] w-[calc(100%-2rem)] max-w-[440px] -translate-x-1/2 -translate-y-1/2 max-h-[92dvh] overflow-y-auto overflow-x-hidden rounded-3xl bg-[#fff8f0] text-[#2b2b2b] shadow-2xl focus:outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 duration-300"
        >
          <DialogPrimitive.Close
            aria-label={t.close}
            className="absolute right-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-[#fff8f0]/95 text-[#243e21] shadow-md transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#243e21]"
          >
            <X className="h-5 w-5" />
          </DialogPrimitive.Close>
          <DialogPrimitive.Title className="sr-only">{EVENT_PROMO.title}</DialogPrimitive.Title>

          <img
            src={EVENT_PROMO.image}
            alt="Cacao, Breathwork & Gong Bath with Kerri & Anja — 29.12.2026"
            width={1080}
            height={850}
            className="block h-auto w-full"
          />

          <div className="px-4 pb-6 sm:px-6">
            <div className="grid grid-cols-3 divide-x divide-[#e3d9cd] border-t border-[#e3d9cd] pt-5 text-center font-body">
              <Detail icon={Clock} main="5–7:15 PM" />
              <Detail icon={Tag} main="USD 45" sub={t.local} />
              <Detail icon={MapPin} main="Holis Wellness Center" sub="Manuel Antonio" />
            </div>

            <a
              href={eventPromoWhatsApp(es)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="mx-auto mt-5 flex min-h-12 w-full max-w-xs items-center justify-center gap-2 rounded-full bg-[#243e21] px-6 py-3 text-center font-body text-sm font-medium uppercase tracking-wide text-[#fff8f0] transition-colors hover:bg-[#31542d] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#243e21] focus-visible:ring-offset-2"
            >
              <MessageCircle className="h-5 w-5 shrink-0" /> {t.cta}
            </a>

            <div className="mt-5 flex justify-between gap-3 font-body text-[11px] leading-relaxed text-[#2b2b2b]/80">
              <p>@cacao_de_la_bruja<br />www.cacaodelabruja.com</p>
              <p className="text-right">@unda_breath<br />www.unda-breath.com</p>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Detail({ icon: Icon, main, sub }: { icon: typeof Clock; main: string; sub?: string }) {
  return (
    <div className="px-2">
      <Icon className="mx-auto h-5 w-5 text-[#243e21]" aria-hidden />
      <p className="mt-2 text-[13px] leading-snug">{main}</p>
      {sub && <p className="mt-0.5 text-[11px] leading-snug text-[#2b2b2b]/75">{sub}</p>}
    </div>
  );
}
