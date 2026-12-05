import { useState, useRef, useEffect } from "react";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Navbar } from "@/components/Navbar";
import { useLeaveFlow } from "@/hooks/useLeaveFlow";
import { Footer } from "@/components/Footer";
import { Check, Phone, MapPin, ChevronLeft, Building2, Home, Waves } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { PhoneField, isValidPhoneNumber } from "@/components/booking/PhoneField";
import { IdDocumentField } from "@/components/payments/IdDocumentField";
import { useAccountDetails } from "@/hooks/useAccountDetails";
import {
  EMPTY_ID_DOCUMENT, holisCouponProblem, idDocumentOk, localApplies, localDiscountAmount,
  quoteHolisPrice, useStudioLocalPct, type IdDocument,
} from "@/lib/localDiscount";
import { PrivateClassPicker } from "@/components/booking/PrivateClassPicker";
import { useSiteContent } from "@/hooks/useSiteContent";
import { content as contentDefaults } from "@/data/content";
import { formatCRCWithUsd, formatPrice, USD_RATE } from "@/lib/currency";
import {
  clampPeople, parsePrivateKind, privateClassIntake,
} from "@/lib/privateClassRequest";
import { offeringPrice, type PrivateChoice } from "@/lib/privateOfferings";
import { privatePricing } from "@/lib/otherOfferings";
import { LOCATION_LABEL, locationLine, locationsFor, type PrivateLocation } from "@/lib/privateLocation";
import { Users } from "lucide-react";
import { useHoneypot } from "@/components/Honeypot";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ConsultationForm = () => {
  const { t } = useTranslation();
  // A `topic` param means this is a specific request (e.g. a private class), not
  // the generic free holistic consultation — the form adapts its copy + notes.
  const [searchParams] = useSearchParams();
  const topic = searchParams.get("topic")?.trim() || "";
  const isRequest = topic.length > 0;
  // kind=info → an information request (e.g. a course), not an appointment.
  const isInfo = (searchParams.get("kind")?.trim() || "") === "info";
  // A one-on-one, couple's or group private class: the guest can pick a class
  // and teacher, and the request is emailed to that teacher too.
  const privateKind = isRequest ? parsePrivateKind(searchParams.get("private")) : null;
  // A private class — a teacher's, or GYROTONIC at the studio price — is titled as one.
  const isPrivateRequest = !!privateKind || /^private\b/i.test(topic);
  // A special event offered on request (Classes page → Request): no therapist,
  // the team replies with the next dates (see classRequests.ts).
  const isEventRequest = !privateKind && /^special event:/i.test(topic);
  const people = privateKind ? clampPeople(searchParams.get("people"), privateKind) : 0;
  const [classChoice, setClassChoice] = useState<PrivateChoice | null>(null);
  // Where the private class happens. The beach only with the teachers who give it there.
  const [place, setPlace] = useState<PrivateLocation>("studio");
  const [address, setAddress] = useState("");
  const places = locationsFor(classChoice?.teacherName, classChoice?.title);
  // Picking another teacher can take the beach away: then it is the studio.
  const where: PrivateLocation = places.includes(place) ? place : "studio";
  // From a teacher's portfolio: her class and her name come along.
  const preselectOffering = privateKind ? searchParams.get("offering")?.trim() || "" : "";
  const preselectClass = privateKind ? searchParams.get("class")?.trim() || "" : "";
  const preselect = preselectOffering || preselectClass
    ? {
        offeringId: preselectOffering || null,
        classId: preselectClass || null,
        teacherName: searchParams.get("teacher")?.trim() || null,
      }
    : null;
  const { data: siteContent } = useSiteContent();
  const ps: any = (siteContent as any)?.privateSessions || contentDefaults.privateSessions;
  const kindTitle: string = privateKind ? (ps.classes?.[privateKind]?.title || topic) : "";
  // Holis' prices, the same whoever teaches (Admin → Services → Private
  // Classes) — so there is a price from the start, a class chosen or not.
  const studio = privatePricing(ps);
  const privatePrice = privateKind
    ? offeringPrice({ price_one: studio.onePerson, price_two: studio.twoPeople, price_group: studio.upToFour, price_extra: studio.extraPerson }, privateKind, people)
    : null;
  // Back: to the page the guest came from; else a private class request to
  // Private Sessions, anything else to the treatments.
  const leaveFlow = useLeaveFlow(/private class/i.test(topic) ? "/private-sessions" : "/treatments-therapies");
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  // A private class: the guest's ID (a Costa Rican cédula gets Holis' local
  // discount) and, optionally, a coupon code — the team checks and applies it
  // when it confirms the private class (it is a request: nothing is paid now).
  const [idDoc, setIdDoc] = useState<IdDocument>(EMPTY_ID_DOCUMENT);
  const [couponCode, setCouponCode] = useState("");
  const { data: studioPct = 0 } = useStudioLocalPct();
  const localPct = privateKind ? studioPct : 0;
  const isLocal = localApplies(idDoc, localPct);
  // A Holis coupon, checked on the server when "Apply" is pressed (holis_price):
  // it works when it has no restriction, or is set for the class chosen. Kept
  // as its rule, so the price follows the number of people. The local
  // discount wins: then the coupon does not count.
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; type: string; value: number } | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  // Another class: a coupon set for one class may not work for the next one.
  useEffect(() => { setAppliedCoupon(null); }, [classChoice?.key]);
  const couponAmount = (base: number) => {
    if (!appliedCoupon || !(base > 0)) return 0;
    const d = appliedCoupon.type === "percentage"
      ? Math.round(base * Math.min(Math.max(appliedCoupon.value, 0), 100)) / 100
      : Math.min(base, Math.max(appliedCoupon.value, 0));
    return Math.round(d * 100) / 100;
  };
  const couponOn = !!appliedCoupon && !isLocal;
  const privateDiscount = privatePrice == null ? 0
    : isLocal ? localDiscountAmount(privatePrice, localPct)
    : couponOn ? couponAmount(privatePrice) : 0;
  const applyPrivateCoupon = async () => {
    const code = couponCode.trim();
    if (!code || privatePrice == null || appliedCoupon || checkingCoupon) return;
    setCheckingCoupon(true);
    try {
      const q = await quoteHolisPrice(privatePrice, idDoc, code, { classId: classChoice?.classId ?? null });
      if (!q) { toast.error(t("idDocument.couponCheckFailed", { defaultValue: "Could not check the coupon — please try again." })); return; }
      if (q.coupon_status === "applied" && q.coupon) {
        setAppliedCoupon({ code: q.coupon, type: String(q.coupon_type ?? "fixed"), value: Number(q.coupon_value ?? q.discount) || 0 });
        return;
      }
      const why = q.coupon_status === "not_for_this"
        ? t("consultation.privateCouponNotHere", { defaultValue: "That coupon does not apply to this private class." })
        : holisCouponProblem(q.coupon_status, "class");
      if (q.coupon_status === "ignored_local") toast.info(why!);
      else toast.error(why ?? "That code isn't a valid coupon.");
    } finally {
      setCheckingCoupon(false);
    }
  };
  const privateTotal = privatePrice == null ? null : Math.max(0, Math.round((privatePrice - privateDiscount) * 100) / 100);

  // Signed in: fill in what the account knows, without overwriting anything typed.
  const account = useAccountDetails();
  useEffect(() => {
    if (!account) return;
    setForm((f) => ({
      name: f.name || account.name,
      email: f.email || account.email,
      phone: f.phone || account.phone,
    }));
    setIdDoc((d) => (d.type || d.number ? d : { type: account.idDocumentType, number: account.idDocument }));
  }, [account]);

  const [format, setFormat] = useState<"call" | "in-person">("call");
  // Preferred date/time the client would like for the appointment (optional).
  const [pref, setPref] = useState({ date: "", time: "" });
  const [submitting, setSubmitting] = useState(false);
  // ── Two quiet traps for the bots that have been filling this form ──
  // A field no person can see: a script fills every input it finds, so
  // anything in here means the sender was not human.
  const [website, setWebsite] = useState("");
  // And the clock: nobody types a name, an email and a phone in two seconds.
  const openedAt = useRef(Date.now());
  const [submitted, setSubmitted] = useState(false);

  // Human-friendly preferred date/time for notes + the staff email.
  const prettyPref = (() => {
    if (!isRequest || (!pref.date && !pref.time)) return "";
    let out = "";
    if (pref.date) {
      const d = new Date(`${pref.date}T00:00:00`);
      out += Number.isNaN(d.getTime())
        ? pref.date
        : d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    }
    if (pref.time) out += `${out ? " · " : ""}${pref.time}`;
    return out;
  })();

  const hp = useHoneypot();
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hp.isBot()) { setSubmitted(true); return; }
    if (!form.name.trim() || !form.email.trim()) {
      toast.error(t("consultation.errorMissingFields"));
      return;
    }
    if (!EMAIL_RE.test(form.email.trim())) {
      toast.error(t("consultation.errorInvalidEmail"));
      return;
    }

    // A private class: phone and ID are required too (the coupon is not).
    if (privateKind && (!form.phone || !isValidPhoneNumber(form.phone) || !idDocumentOk(idDoc))) {
      toast.error(t("idDocument.missingRequired", { defaultValue: "Please fill in your name, email, phone and ID." }));
      return;
    }

    if (privateKind && where === "client" && address.trim().length < 3) {
      toast.error(t("consultation.locationAddressMissing", { defaultValue: "Please tell us the address, hotel or villa for your class." }));
      return;
    }

    // Caught by the hidden field: pretend it worked and write nothing, so the
    // script has no signal to adapt to.
    if (website.trim()) { setSubmitted(true); return; }
    if (Date.now() - openedAt.current < 2000) {
      toast.error(t("consultation.errorTooFast", {
        defaultValue: "That was quick — please take a moment and send it again.",
      }));
      return;
    }

    setSubmitting(true);
    try {
      if (privateKind) {
        // The id is made here because a guest can't read the row back; the
        // email function loads the request by this id.
        const bookingId = crypto.randomUUID();
        const classPart = classChoice
          ? ` — Class: ${classChoice.title}${classChoice.teacherName ? ` with ${classChoice.teacherName}` : ""}`
          : " — No specific class";
        const { error } = await supabase.from("bookings").insert({
          id: bookingId,
          guest_name: form.name.trim(),
          guest_email: form.email.trim(),
          guest_phone: form.phone.trim() || null,
          booking_date: new Date().toISOString().split("T")[0],
          booking_time: "00:00",
          status: "pending",
          notes: `${topic}${classPart} — Location: ${locationLine(where, address)}${prettyPref ? ` — Preferred: ${prettyPref}` : ""}`
            + (idDoc.number.trim() ? ` — ID: ${idDoc.type === "cr_cedula" ? "Costa Rican cédula" : "passport / other"} ${idDoc.number.trim()}` : "")
            + (!isLocal && couponCode.trim() ? ` — Coupon: ${couponCode.trim().toUpperCase()}` : ""),
          intake_form: privateClassIntake({
            kind: privateKind, kindTitle, people, choice: classChoice, preferred: prettyPref,
            location: { place: where, label: LOCATION_LABEL[where], address: where === "client" ? address.trim().slice(0, 300) : null },
            idDocument: idDoc,
            // The local discount wins; then a coupon does not count.
            coupon: isLocal ? null : couponCode,
          }) as any,
        });
        if (error) throw error;
        try {
          await supabase.functions.invoke("send-private-class-request", { body: { bookingId } });
        } catch {
          // The request is saved; an email problem must not lose it.
        }
        setSubmitted(true);
        return;
      }

      const { error } = await supabase.from("bookings").insert({
        guest_name: form.name.trim(),
        guest_email: form.email.trim(),
        guest_phone: form.phone.trim() || null,
        booking_date: new Date().toISOString().split("T")[0],
        booking_time: "00:00",
        status: "pending",
        notes: isRequest
          ? `${topic}${prettyPref ? ` — Preferred: ${prettyPref}` : ""}`
          : `Free Holistic Consultation — Format: ${format}`,
      });
      if (error) throw error;

      // Send notification (admin email to info@ + backup) via the legacy path.
      try {
        await supabase.functions.invoke("send-booking-notification", {
          body: {
            request_kind: isRequest ? "appointment" : undefined,
            guest_name: form.name.trim(),
            guest_email: form.email.trim(),
            guest_phone: form.phone.trim(),
            service_name: isRequest ? topic : t("consultation.serviceName"),
            preferred_datetime: prettyPref || undefined,
            notes: isRequest
              ? undefined
              : `Formato preferido: ${format === "call" ? t("consultation.formatPhoneCall") : t("consultation.formatInPerson")}`,
            booking_date: new Date().toLocaleDateString(),
          },
        });
      } catch {
        // notification failure is non-critical
      }

      setSubmitted(true);
    } catch {
      toast.error(t("consultation.errorGeneric"));
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="spa-section flex items-center justify-center min-h-[60vh]">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="text-center max-w-md mx-auto"
          >
            <div className="w-16 h-16 rounded-full bg-spa-sage/20 flex items-center justify-center mx-auto mb-6">
              <Check className="h-8 w-8 text-spa-sage" />
            </div>
            <h2 className="spa-heading-lg text-foreground mb-4">{t("consultation.thankYou")}</h2>
            <p className="font-body text-muted-foreground leading-relaxed">
              {privateKind
                // Holis arranges every private class (the teacher chosen is a preference).
                ? t("consultation.privateThankYou", { defaultValue: "Your request was sent to the Holis team. We'll reply by email to arrange your private class — check your inbox for a copy." })
                : isEventRequest
                ? t("consultation.eventThankYou", { defaultValue: "Your request was sent to the Holis team. We'll reply by email with the next dates for this event — check your inbox." })
                : isInfo
                ? t("consultation.infoThankYou", { defaultValue: "Thank you! Our team will be in touch shortly with the course information — dates, pricing and how to register." })
                : isRequest
                ? t("consultation.appointmentThankYou", { defaultValue: "Holis Wellness Center will reach out to you shortly to confirm your appointment — or suggest another time based on our therapists' availability." })
                : t("consultation.thankYouMessage")}
            </p>
            <p className="font-body text-xs text-muted-foreground/60 mt-6">
              {t("consultation.confirmSoon")}
            </p>
          </motion.div>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="spa-section">
        <div className={privateKind ? "max-w-5xl mx-auto" : "max-w-md mx-auto"}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <h1 className="spa-heading-lg text-foreground mb-2 text-center">
              {isInfo
                ? t("consultation.infoTitle", { defaultValue: "Request Course Information" })
                : isPrivateRequest ? t("consultation.privateRequestTitle", { defaultValue: "Request a Private Class" })
                : isEventRequest ? t("consultation.eventRequestTitle", { defaultValue: "Request a Special Event" })
                : isRequest ? t("consultation.requestTitle", { defaultValue: "Request an Appointment" }) : t("consultation.title")}
            </h1>
            {isRequest && !privateKind ? (
              <p className="font-body text-sm text-foreground text-center mb-2 max-w-sm mx-auto">
                <span className="font-medium">{topic}</span>
              </p>
            ) : null}
            <p className={`font-body text-sm text-muted-foreground text-center leading-relaxed max-w-sm mx-auto ${privateKind ? "mb-8" : "mb-10"}`}>
              {isInfo
                ? t("consultation.infoSubtitle", { defaultValue: "Leave your details and we'll send you the course information — dates, pricing, requirements and how to register." })
                : isPrivateRequest ? t("consultation.privateRequestSubtitle", { defaultValue: "Leave your details and we'll contact you to arrange your private class." })
                : isEventRequest ? t("consultation.eventRequestSubtitle", { defaultValue: "Leave your details and we'll contact you with the next dates for this event." })
                : isRequest ? t("consultation.requestSubtitle", { defaultValue: "Leave your details and we'll contact you to arrange your appointment." }) : t("consultation.subtitle")}
            </p>

            {/* Private class: the class and teacher on the left, the details on
                the right, so the whole request fits on one screen. */}
            <div className={privateKind ? "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-10" : ""}>
            {privateKind && (
              <div className="space-y-4 lg:sticky lg:top-24">
                <div className="flex items-center justify-between gap-4 rounded-3xl bg-foreground px-5 py-4 text-background shadow-md">
                  <div className="min-w-0">
                    <p className="font-body text-[11px] font-semibold uppercase tracking-[0.2em] text-background/60">
                      {t("consultation.privateLabel", { defaultValue: "Private class" })}
                    </p>
                    <p className="font-heading text-lg leading-tight truncate">{kindTitle}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 font-body text-xs text-background/70">
                      <Users className="h-3.5 w-3.5" />
                      {people === 1
                        ? t("consultation.privateOnePerson", { defaultValue: "1 person" })
                        : t("consultation.privatePeople", { count: people, defaultValue: "{{count}} people" })}
                    </p>
                  </div>
                  {privatePrice != null && privateTotal != null ? (
                    <div className="shrink-0 text-right">
                      {privateDiscount > 0 && (
                        <p className="font-body text-xs text-background/60 line-through">{formatCRCWithUsd(privatePrice * USD_RATE)}</p>
                      )}
                      <p className="font-heading text-xl font-semibold">{formatPrice(privateTotal * USD_RATE)}</p>
                      {privateDiscount > 0 && (
                        <p className="font-body text-[11px] text-background/70">
                          {isLocal
                            ? t("idDocument.localLine", { pct: localPct, defaultValue: "Local discount ({{pct}}%)" })
                            : t("idDocument.couponLine", { code: appliedCoupon?.code, defaultValue: "Coupon ({{code}})" })}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="shrink-0 max-w-[9rem] text-right font-body text-xs text-background/70">
                      {t("consultation.privatePriceConfirmedHolis", { defaultValue: "Price confirmed by Holis Wellness Center" })}
                    </p>
                  )}
                </div>
                <PrivateClassPicker kind={privateKind} people={people} value={classChoice} onChange={setClassChoice} preselect={preselect} />
              </div>
            )}

            <div className={privateKind ? "rounded-3xl border border-border bg-card p-5 sm:p-7 shadow-sm" : ""}>
            <form onSubmit={handleSubmit} className={privateKind ? "space-y-5" : "space-y-6"}>
              {hp.field}
              {/* Left in the page on purpose and put out of sight rather than
                  display:none, which the better scripts know to skip. Never
                  reached by keyboard or screen reader. */}
              <div aria-hidden="true" className="absolute left-[-9999px] top-auto h-0 w-0 overflow-hidden">
                <label htmlFor="website">Website</label>
                <input
                  id="website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>

              <div className={privateKind ? "grid grid-cols-1 gap-5 sm:grid-cols-2" : "space-y-6"}>
              <div className="space-y-2">
                <Label htmlFor="name" className="font-body text-sm">{t("consultation.name")} *</Label>
                <Input
                  id="name"
                  placeholder={t("consultation.namePlaceholder")}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  maxLength={100}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="email" className="font-body text-sm">{t("consultation.email")} *</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder={t("consultation.emailPlaceholder")}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required
                  maxLength={255}
                />
              </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="phone" className="font-body text-sm">
                  {t("consultation.phone")}{" "}
                  {privateKind ? "*" : <span className="text-muted-foreground">{t("consultation.phoneRecommended")}</span>}
                </Label>
                <PhoneField
                  id="phone"
                  placeholder={t("consultation.phonePlaceholder")}
                  value={form.phone}
                  onChange={(v) => setForm({ ...form, phone: v })}
                  invalid={!!privateKind && !!form.phone && !isValidPhoneNumber(form.phone)}
                />
              </div>

              {privateKind && (
                <IdDocumentField
                  value={idDoc}
                  onChange={setIdDoc}
                  localPct={localPct}
                  teacherFirst="the studio"
                  idPrefix="private-id"
                />
              )}

              {/* A coupon code — optional, never on top of the local discount. Holis
                  checks it and applies it when confirming the private class. */}
              {privateKind && !isLocal && (
                <div className="space-y-1">
                  <Label htmlFor="private-coupon" className="font-body text-sm">
                    {t("idDocument.couponLabelGeneric", { defaultValue: "Have a coupon? (optional)" })}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="private-coupon"
                      placeholder={t("idDocument.couponPlaceholder", { defaultValue: "Coupon code" })}
                      value={couponCode}
                      maxLength={64}
                      disabled={!!appliedCoupon}
                      onChange={(e) => { setCouponCode(e.target.value.toUpperCase()); if (appliedCoupon) setAppliedCoupon(null); }}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyPrivateCoupon(); } }}
                      onBlur={() => { if (couponCode.trim() && !appliedCoupon) applyPrivateCoupon(); }}
                    />
                    {appliedCoupon ? (
                      <Button type="button" variant="ghost" onClick={() => { setAppliedCoupon(null); setCouponCode(""); }}>
                        {t("idDocument.remove", { defaultValue: "Remove" })}
                      </Button>
                    ) : (
                      <Button type="button" variant="outline" disabled={!couponCode.trim() || checkingCoupon || privatePrice == null}
                        onClick={applyPrivateCoupon}>
                        {checkingCoupon ? "…" : t("idDocument.apply", { defaultValue: "Apply" })}
                      </Button>
                    )}
                  </div>
                  {appliedCoupon ? (
                    <p className="font-body text-xs text-spa-sage">
                      {t("consultation.privateCouponWithPrice", { code: appliedCoupon.code, defaultValue: "Coupon {{code}} applied — your price is shown above. Holis confirms it with your private class." })}
                    </p>
                  ) : couponCode.trim() ? (
                    <p className="font-body text-xs text-muted-foreground">
                      {t("idDocument.couponHolisWillApply", { defaultValue: "Holis will check your coupon and apply it when confirming your private class." })}
                    </p>
                  ) : null}
                </div>
              )}

              {!isRequest && (
              <div className="space-y-3">
                <Label className="font-body text-sm">{t("consultation.preferredFormat")}</Label>
                <RadioGroup
                  value={format}
                  onValueChange={(v) => setFormat(v as "call" | "in-person")}
                  className="flex gap-4"
                >
                  <label
                    className={`flex-1 flex items-center gap-3 rounded-xl border p-4 cursor-pointer transition-colors ${
                      format === "call" ? "border-spa-sage bg-spa-sage/5" : "border-border"
                    }`}
                  >
                    <RadioGroupItem value="call" id="call" />
                    <div className="flex items-center gap-2">
                      <Phone className="h-4 w-4 text-muted-foreground" />
                      <span className="font-body text-sm">{t("consultation.formatCall")}</span>
                    </div>
                  </label>
                  <label
                    className={`flex-1 flex items-center gap-3 rounded-xl border p-4 cursor-pointer transition-colors ${
                      format === "in-person" ? "border-spa-sage bg-spa-sage/5" : "border-border"
                    }`}
                  >
                    <RadioGroupItem value="in-person" id="in-person" />
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-muted-foreground" />
                      <span className="font-body text-sm">{t("consultation.formatInPerson")}</span>
                    </div>
                  </label>
                </RadioGroup>
              </div>
              )}

              {privateKind && (
                <div className="space-y-3">
                  <Label className="font-body text-sm">
                    {t("consultation.locationLabel", { defaultValue: "Where would you like your class?" })} *
                  </Label>
                  <RadioGroup
                    value={where}
                    onValueChange={(v) => setPlace(v as PrivateLocation)}
                    className={`grid gap-3 ${places.length === 3 ? "sm:grid-cols-3" : places.length === 2 ? "sm:grid-cols-2" : ""}`}
                  >
                    {places.map((p) => {
                      const Icon = p === "studio" ? Building2 : p === "client" ? Home : Waves;
                      const label = p === "studio"
                        ? t("consultation.locationStudio", { defaultValue: "Holis Wellness Studio" })
                        : p === "client"
                          ? t("consultation.locationClient", { defaultValue: "Your location" })
                          : t("consultation.locationBeach", { defaultValue: "Beach" });
                      return (
                        <label
                          key={p}
                          className={`flex items-center gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                            where === p ? "border-spa-sage bg-spa-sage/5" : "border-border"
                          }`}
                        >
                          <RadioGroupItem value={p} id={`place-${p}`} />
                          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="font-body text-sm">{label}</span>
                        </label>
                      );
                    })}
                  </RadioGroup>
                  {where === "client" && (
                    <div className="space-y-2">
                      <Label htmlFor="place-address" className="font-body text-sm">
                        {t("consultation.locationAddress", { defaultValue: "Address, hotel or villa" })} *
                      </Label>
                      <Input
                        id="place-address"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder={t("consultation.locationAddressPlaceholder", { defaultValue: "e.g. Villa Sol, Manuel Antonio" })}
                        maxLength={300}
                        required
                      />
                    </div>
                  )}
                  {places.length === 1 && (
                    <p className="font-body text-xs text-muted-foreground">
                      {t("consultation.locationStudioOnly", { defaultValue: "This class is taught on the studio's equipment." })}
                    </p>
                  )}
                  {places.includes("beach") && (
                    <p className="font-body text-xs text-muted-foreground">
                      {t("consultation.locationBeachNote", { name: classChoice?.teacherName?.split(" ")[0], defaultValue: "{{name}} also gives private classes on the beach." })}
                    </p>
                  )}
                </div>
              )}

              {isRequest && !isInfo && (
                <div className="space-y-3">
                  <Label className="font-body text-sm">
                    {t("consultation.preferredDateTime", { defaultValue: "Preferred date & time" })}{" "}
                    <span className="text-muted-foreground">{t("consultation.optional", { defaultValue: "(optional)" })}</span>
                  </Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      type="date"
                      aria-label={t("consultation.preferredDate", { defaultValue: "Preferred date" })}
                      value={pref.date}
                      min={new Date().toISOString().split("T")[0]}
                      onChange={(e) => setPref({ ...pref, date: e.target.value })}
                    />
                    <Input
                      type="time"
                      aria-label={t("consultation.preferredTime", { defaultValue: "Preferred time" })}
                      value={pref.time}
                      onChange={(e) => setPref({ ...pref, time: e.target.value })}
                    />
                  </div>
                  <p className="font-body text-xs text-muted-foreground">
                    {isEventRequest
                      ? t("consultation.eventPreferredNote", { defaultValue: "Tell us when suits you; we'll reply with the dates we can offer." })
                      : t("consultation.preferredNote", { defaultValue: "We'll confirm the final time based on therapist availability." })}
                  </p>
                </div>
              )}

              <Button
                type="submit"
                variant="spa"
                size="xl"
                className="w-full"
                disabled={submitting}
              >
                {submitting ? t("consultation.submitting") : (isInfo ? t("consultation.infoSubmit", { defaultValue: "Request Information" }) : isEventRequest ? t("consultation.eventSubmit", { defaultValue: "Send Request" }) : t("consultation.submit"))}
              </Button>

              <p className="font-body text-xs text-center text-muted-foreground/60">
                {t("consultation.confirmSoon")}
              </p>

              {/* Back — below the form, like every other form on the site */}
              <div className="flex justify-center">
                <Button type="button" variant="ghost" onClick={leaveFlow} disabled={submitting}>
                  <ChevronLeft className="h-4 w-4 mr-1" /> {t("common.back", { defaultValue: "Back" })}
                </Button>
              </div>
            </form>
            </div>
            </div>
          </motion.div>
        </div>
      </div>
      <Footer />
    </div>
  );
};
