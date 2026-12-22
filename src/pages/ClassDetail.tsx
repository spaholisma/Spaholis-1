import { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { motion } from "framer-motion";
import { supabase } from "@/integrations/supabase/client";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SEO } from "@/components/SEO";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RichText } from "@/components/ui/rich-text";
import { PassRequestDialog, type PassPick } from "@/components/PassRequestDialog";
import { PassChooser } from "@/components/PassChooser";
import { TeacherPrivateSection } from "@/components/TeacherPrivateSection";
import { offeringsOf, usePrivateOfferings } from "@/lib/privateOfferings";
import { properName } from "@/lib/teacherPortfolioNames";
import { findAboutMember, teacherPath, teacherPhoto, useAboutInstructors } from "@/components/TeacherPortfolios";
import { Loader2, ArrowLeft, ArrowRight, MapPin, Clock, CalendarDays, Ticket } from "lucide-react";
import { formatSpaDate, formatSpaTime, spaLocalParts } from "@/lib/businessHours";
import { localizeRow } from "@/lib/localizeRow";
import { useLanguage } from "@/i18n/LanguageProvider";
import { cn } from "@/lib/utils";
import { TEACHER_PANEL_ENABLED } from "@/lib/features";
import { framed } from "@/lib/imageFrame";

const sb = supabase as any;
const DAY_LABEL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CLASS_I18N = ["title", "description", "location", "instructor", "payment_instructions"];
const fallbackImg = "/class-placeholder.jpg";
const usd = (n: number) =>
  `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

interface Cls {
  id: string; title: string; description: string | null; image_url: string | null;
  location: string | null; duration_minutes: number | null; price: number | null;
  price_label: string | null; instructor: string | null;
}
interface Session {
  id: string; start_time: string; spots_remaining: number; instructor: string | null;
}
interface Teacher { id: string; display_name: string; photo_url: string | null; bio: string | null }
interface Pass {
  membership_id: string; teacher_name: string; membership_name: string; price: number | null;
  classes_included: number | null; valid_days: number | null; description: string | null;
  payment_link: string | null; payment_note: string | null;
  teacher_payment_instructions: string | null;
  teacher_accepts_paypal?: boolean | null;
  teacher_compraclick_url?: string | null;
}

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");

/**
 * One class, and the person who teaches it.
 *
 * Reserving used to jump straight from a card into the booking form. This sits
 * in between: what the class is, when it runs, who runs it and what she sells —
 * with the reserve button pinned to the bottom of the screen so it is never more
 * than a tap away, however far down the page you have read.
 */
export default function ClassDetail() {
  const { classId = "" } = useParams();
  const { language } = useLanguage();
  const [cls, setCls] = useState<Cls | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [passes, setPasses] = useState<Pass[]>([]);
  const [pick, setPick] = useState<PassPick | null>(null);
  const [loading, setLoading] = useState(true);
  const { data: allPrivate = [] } = usePrivateOfferings();

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const [{ data: c }, { data: s }] = await Promise.all([
        sb.from("classes").select("*").eq("id", classId).maybeSingle(),
        sb.from("class_schedule")
          .select("id, start_time, spots_remaining, instructor")
          .eq("class_id", classId).eq("is_cancelled", false)
          .gte("start_time", new Date().toISOString())
          .order("start_time").limit(12),
      ]);
      if (!alive) return;
      setCls(c ? (localizeRow(c, language, CLASS_I18N) as Cls) : null);
      setSessions(((s ?? []) as Session[]));
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [classId, language]);

  // Who teaches it: the name on the sessions wins over the class template's.
  const teacherName = useMemo(() => {
    const fromSession = sessions.find((x) => x.instructor?.trim())?.instructor?.trim();
    return properName(fromSession || cls?.instructor?.trim() || "");
  }, [sessions, cls]);
  const privateOfferings = useMemo(
    () => (teacherName ? offeringsOf(allPrivate, teacherName, cls?.id) : []),
    [allPrivate, teacherName, cls?.id],
  );
  // Her photo: from her panel, else her About Us card. Who she is lives on her
  // portfolio; this page links there and back.
  const aboutTeam = useAboutInstructors();

  useEffect(() => {
    if (!teacherName) { setTeacher(null); setPasses([]); return; }
    const key = teacherName.trim().toLowerCase();
    sb.rpc("public_teachers").then(({ data }: any) =>
      setTeacher(((data ?? []) as Teacher[])
        .find((t) => t.display_name.trim().toLowerCase() === key) ?? null));
    sb.rpc("public_teacher_portfolios").then(({ data }: any) =>
      setPasses(((data ?? []) as Pass[])
        .filter((p) => p.teacher_name.trim().toLowerCase() === key)));
  }, [teacherName]);

  const bookable = sessions.find((s) => s.spots_remaining > 0);
  const when = useMemo(() => {
    if (!sessions.length) return "";
    const days = [...new Set(sessions.map((s) => spaLocalParts(new Date(s.start_time)).weekday))]
      .sort((a, b) => a - b).map((d) => DAY_LABEL[d]);
    const times = [...new Set(sessions.map((s) => formatSpaTime(s.start_time)))];
    return [days.join(" · "), times.length === 1 ? times[0] : null].filter(Boolean).join("  |  ");
  }, [sessions]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="flex items-center justify-center py-32 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading…
        </div>
        <Footer />
      </div>
    );
  }

  if (!cls) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="max-w-md mx-auto text-center py-32 px-4">
          <h1 className="font-heading text-2xl text-foreground mb-2">Class not found</h1>
          <p className="font-body text-muted-foreground mb-6">
            It may have been taken off the schedule.
          </p>
          <Button asChild><Link to="/classes">See all classes</Link></Button>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <SEO
        title={`${cls.title} | Holis Wellness Center`}
        description={(cls.description ?? "").replace(/<[^>]*>/g, "").slice(0, 155)}
      />
      <Navbar />

      {/* Hero */}
      <div className="relative flex flex-col min-h-[max(300px,46vh)] w-full overflow-hidden">
        <img
          {...framed(cls.image_url || fallbackImg)}
          alt={cls.title}
          className="absolute inset-0 h-full w-full object-cover"
          onError={(e) => {
            const el = e.currentTarget as HTMLImageElement;
            if (!el.src.endsWith(fallbackImg)) el.src = fallbackImg;
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-black/20" />
        <div className="relative z-10 mt-auto w-full pt-24">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pb-8">
            {/* Back to her portfolio — where this class was found — else to all classes */}
            <Link
              to={teacherName ? teacherPath(teacherName, "classes") : "/classes"}
              className="inline-flex items-center gap-1 font-body text-xs font-semibold uppercase tracking-wider text-spa-cream/80 hover:text-spa-cream mb-3"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {teacherName ? `${teacherName.split(/\s+/)[0]}'s portfolio` : "All classes"}
            </Link>
            <h1 className="font-heading text-3xl sm:text-4xl font-medium text-spa-cream">{cls.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 font-body text-sm text-spa-cream/85">
              {when && <span><CalendarDays className="h-4 w-4 inline mr-1.5" />{when}</span>}
              {cls.duration_minutes && <span><Clock className="h-4 w-4 inline mr-1.5" />{cls.duration_minutes} min</span>}
              {cls.location && <span><MapPin className="h-4 w-4 inline mr-1.5" />{cls.location}</span>}
            </div>
          </div>
        </div>
      </div>

      {/* pb leaves room for the pinned bar so it never covers the last words */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 pb-36">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.6fr_1fr]">
          <div>
            {cls.description && (
              <div className="spa-body whitespace-pre-line">
                <RichText value={cls.description} />
              </div>
            )}

            {/* Next dates */}
            <h2 className="font-heading text-lg font-semibold text-foreground mt-10 mb-3">Next dates</h2>
            {sessions.length === 0 ? (
              <p className="spa-body-sm">
                Nothing scheduled right now.{" "}
                <Link to="/classes/schedule" className="text-primary hover:underline">See the full schedule</Link>.
              </p>
            ) : (
              <div className="space-y-2">
                {sessions.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                    <div>
                      <p className="font-body text-sm font-medium text-foreground">{formatSpaDate(s.start_time)}</p>
                      <p className="font-body text-xs text-muted-foreground">{formatSpaTime(s.start_time)}</p>
                    </div>
                    {s.spots_remaining > 0 ? (
                      <Button size="sm" variant="outline" className="rounded-full" asChild>
                        <Link to={`/class-booking?class=${s.id}`}>Reserve</Link>
                      </Button>
                    ) : (
                      <span className="font-body text-xs font-semibold text-destructive">Full</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* The teacher, and what she sells */}
          <aside className="space-y-4">
            {teacherName && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: "easeOut" }}
              >
                <Card className="overflow-hidden">
                  {/* Her photo and name only — who she is is on her portfolio */}
                  <Link to={teacherPath(teacherName)} className="group flex items-center gap-4 p-5 hover:bg-muted/30 transition-colors">
                    {(() => {
                      const photo = teacherPhoto(teacher?.photo_url, findAboutMember(aboutTeam, teacherName));
                      return photo ? (
                        <img
                          src={photo}
                          alt={teacherName}
                          className="h-20 w-20 rounded-2xl object-cover object-top"
                          loading="lazy"
                        />
                      ) : (
                        <span className="flex h-20 w-20 items-center justify-center rounded-2xl bg-spa-sage/20 font-heading text-xl font-semibold text-foreground">
                          {initials(teacherName)}
                        </span>
                      );
                    })()}
                    <div className="min-w-0">
                      <p className="font-body text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                        Your teacher
                      </p>
                      <p className="font-heading text-xl font-medium text-foreground truncate">{teacherName}</p>
                      <span className="mt-1 inline-flex items-center gap-1 font-body text-xs font-semibold text-primary">
                        See portfolio <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </Link>

                  {/* Her private classes — all of them, this one first. */}
                  {privateOfferings.length > 0 && (
                    <TeacherPrivateSection
                      teacherName={teacherName}
                      offerings={privateOfferings}
                      className="border-t border-border px-5 py-4"
                    />
                  )}

                  {TEACHER_PANEL_ENABLED && passes.length > 0 && (
                    <div className="border-t border-border bg-muted/30 px-5 py-4">
                      <p className="font-body text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                        <Ticket className="h-3.5 w-3.5" />
                        Passes with {teacherName.split(/\s+/)[0]}
                      </p>
                      {/* A card each, so the price and what you get are read at a
                          glance instead of hunted for on another page. The list
                          scrolls inside itself: a teacher with eight passes should
                          not push everything below her off the screen. */}
                      <div className="max-h-[22rem] overflow-y-auto space-y-2 pr-1 -mr-1">
                        {passes.map((p) => (
                          <div key={p.membership_id} className="rounded-xl border border-border bg-card p-3">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-heading text-sm font-medium text-foreground">{p.membership_name}</p>
                                <p className="font-body text-[11px] text-muted-foreground">
                                  {p.classes_included == null
                                    ? "Unlimited classes"
                                    : `${p.classes_included} class${p.classes_included === 1 ? "" : "es"}`}
                                  {p.valid_days != null && ` · ${p.valid_days} days`}
                                </p>
                              </div>
                              {p.price != null && (
                                <p className="font-heading text-lg font-semibold text-foreground leading-none whitespace-nowrap">
                                  {usd(p.price)}
                                </p>
                              )}
                            </div>
                            {p.description && (
                              <p className="font-body text-[11px] text-muted-foreground mt-1">{p.description}</p>
                            )}
                            {teacher?.id && (
                              <Button size="sm" variant="outline" className="w-full rounded-full mt-2"
                                onClick={() => setPick({
                                  teacherId: teacher.id,
                                  teacherName: teacherName,
                                  membershipId: p.membership_id,
                                  membershipName: p.membership_name,
                                  price: p.price,
                                  paymentNote: p.payment_note ?? p.teacher_payment_instructions,
                                  paymentLink: p.payment_link,
                                  acceptsPaypal: !!p.teacher_accepts_paypal,
                                  compraclickUrl: p.teacher_compraclick_url ?? null,
                                  classId: cls.id,
                                  classTitle: cls.title,
                                })}>
                                Get it
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                      {/* How she is paid: whatever she wrote on a pass wins, else her
                          general details. Holis never takes this money. */}
                      <p className="font-body text-[11px] text-muted-foreground mt-3 whitespace-pre-line">
                        Online: paid to Holis Wellness Center. Other ways to pay {teacherName.split(/\s+/)[0]}
                        {(() => {
                          const how = passes.find((p) => p.payment_note)?.payment_note
                            ?? passes[0]?.teacher_payment_instructions;
                          return how ? ` — ${how}` : " — ask her at the studio.";
                        })()}
                      </p>
                      {passes.find((p) => p.payment_link) && (
                        <Button size="sm" variant="outline" className="rounded-full mt-2" asChild>
                          <a href={passes.find((p) => p.payment_link)!.payment_link!}
                             target="_blank" rel="noopener noreferrer">
                            Pay {teacherName.split(/\s+/)[0]}
                          </a>
                        </Button>
                      )}
                    </div>
                  )}
                </Card>
              </motion.div>
            )}

            {/* The studio's passes and memberships — Holis', whoever teaches the
                class (while the teachers sold their own, only an unassigned class
                showed them). */}
            {(!TEACHER_PANEL_ENABLED || !teacherName) && (
              <div>
                <p className="font-body text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                  <Ticket className="h-3.5 w-3.5" /> Passes & memberships
                </p>
                <p className="spa-body-sm mb-3">
                  Coming more than once? A pass works out cheaper than paying per class,
                  and it can be used in any class.
                </p>
                <div className="max-h-[26rem] overflow-y-auto pr-1 -mr-1">
                  <PassChooser
                    compact
                    forClass={{ class_id: cls.id, title: cls.title, teacher: teacherName, when }}
                  />
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Pinned reserve bar — stays with you as you scroll */}
      <div className="fixed inset-x-0 bottom-0 z-40 pointer-events-none pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex justify-center px-4">
          <div className={cn(
            "pointer-events-auto flex items-center gap-4 rounded-full border border-border",
            "bg-card/95 px-5 py-2.5 shadow-lg backdrop-blur",
          )}>
            <div className="hidden sm:block">
              <p className="font-body text-xs text-muted-foreground leading-tight">
                {bookable ? formatSpaDate(bookable.start_time) : "Next class"}
              </p>
              <p className="font-heading text-sm font-semibold text-foreground leading-tight">
                {(cls.price_label || (cls.price ? usd(cls.price) : "")) || cls.title}
              </p>
            </div>
            {bookable ? (
              <Button className="rounded-full px-7" asChild>
                <Link to={`/class-booking?class=${bookable.id}`}>Reserve</Link>
              </Button>
            ) : (
              <Button className="rounded-full px-7" variant="outline" asChild>
                <Link to="/classes/schedule">See other dates</Link>
              </Button>
            )}
          </div>
        </div>
      </div>

      <PassRequestDialog pick={pick} onOpenChange={(o) => !o && setPick(null)} />
      <Footer />
    </div>
  );
}
