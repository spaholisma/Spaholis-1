import { useState, useEffect, useRef } from "react";
import { useNewVersionReload } from "@/hooks/useNewVersionReload";
import { formatCRC, formatUsdRef } from "@/lib/currency";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, Calendar, Briefcase, UserCircle, Settings, Menu, X,
  TrendingUp, Gift, Tag, CalendarDays, GraduationCap, CreditCard, ShieldAlert, DoorOpen, FileEdit, Heart, Package, Sparkles, BookOpen, Image, HelpCircle, Clock, ArrowLeft, Mail, Trash2, Palmtree, Tent, Receipt, ClipboardList, Paintbrush,
  GripVertical, Eye, EyeOff, SlidersHorizontal, RotateCcw, ChevronDown, Search, Calculator, Flower2,
} from "lucide-react";
import { groupIdOf, groupLinks, matchesLink } from "@/components/admin/adminSidebarGroups";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { AdminServicesManager } from "@/components/admin/AdminServicesManager";
import { AdminEventsManager } from "@/components/admin/AdminEventsManager";
import { AdminWeeklySchedule } from "@/components/admin/AdminWeeklySchedule";
import { AdminCalendarView } from "@/components/admin/AdminCalendarView";
import { BookingEditModal } from "@/components/admin/calendar/BookingEditModal";
import { BookingsTrash } from "@/components/admin/BookingsTrash";
import type { CalendarBooking } from "@/components/admin/calendar/calendarUtils";
import { AdminGiftCardsManager } from "@/components/admin/AdminGiftCardsManager";
import { ClientsDirectory } from "@/components/admin/clients/ClientsDirectory";
import { AdminCouponsManager } from "@/components/admin/AdminCouponsManager";
import { AdminLoyaltyManager } from "@/components/admin/AdminLoyaltyManager";
import { AdminClassFinances } from "@/components/admin/AdminClassFinances";
import { AdminYogaFinance } from "@/components/admin/AdminYogaFinance";
import { AdminAccounting } from "@/components/admin/AdminAccounting";
import { AdminSettingsManager } from "@/components/admin/AdminSettingsManager";
import { AdminRoomsManager } from "@/components/admin/AdminRoomsManager";
import { AdminContentEditor } from "@/components/admin/AdminContentEditor";
import { AdminNavManager } from "@/components/admin/AdminNavManager";
import { AdminInternalCalendars } from "@/components/admin/AdminInternalCalendars";
import { AdminWellnessOrganizer } from "@/components/admin/AdminWellnessOrganizer";
import { AdminSpaPackagesManager } from "@/components/admin/AdminSpaPackagesManager";
import { AdminCustomRetreats } from "@/components/admin/AdminCustomRetreats";
import { AdminRetreatsManager } from "@/components/admin/AdminRetreatsManager";
import { AdminHomeLists } from "@/components/admin/AdminHomeLists";
import { AdminIntakeQuestions } from "@/components/admin/AdminIntakeQuestions";
import { AdminTheme } from "@/components/admin/AdminTheme";
import { AdminPractitioners } from "@/components/admin/AdminPractitioners";
import { AdminTeachersManager } from "@/components/admin/AdminTeachersManager";
import { AdminFeaturedEvent } from "@/components/admin/AdminFeaturedEvent";
import AdminExperiencesManager from "@/components/admin/AdminExperiencesManager";
import { AdminBlogManager } from "@/components/admin/AdminBlogManager";
import { AdminOfferingsManager } from "@/components/admin/AdminOfferingsManager";
import { AdminFaqsManager } from "@/components/admin/AdminFaqsManager";
import { MediaLibrary } from "@/components/admin/MediaLibrary";
import { AdminBusinessHours } from "@/components/admin/AdminBusinessHours";
import { AdminVacationMode } from "@/components/admin/AdminVacationMode";
import { AdminCourseReviews } from "@/components/admin/AdminCourseReviews";
import { AdminEmailTemplates } from "@/components/admin/AdminEmailTemplates";
import { AdminSendReceipt } from "@/components/admin/AdminSendReceipt";
import holisLogo from "@/assets/holis-logo-clean.png";
import { toast } from "sonner";
import { format } from "date-fns";

const sidebarLinks = [
  { label: "Dashboard", icon: LayoutDashboard, id: "overview" },
  { label: "Contabilidad", icon: Calculator, id: "accounting" },
  { label: "Yoga Finance", icon: Flower2, id: "yoga-finance" },
  { label: "Menu / Navigation", icon: Menu, id: "navigation" },
  { label: "Appointments", icon: Calendar, id: "appointments" },
  { label: "Trash", icon: Trash2, id: "trash" },
  { label: "Services", icon: Briefcase, id: "services" },
  { label: "Classes", icon: CalendarDays, id: "events" },
  { label: "Featured Event", icon: Sparkles, id: "featured-event" },
  { label: "Weekly Schedule", icon: CalendarDays, id: "weekly-schedule" },
  { label: "Business Hours", icon: Clock, id: "business-hours" },
  { label: "Vacation Mode", icon: Palmtree, id: "vacation" },
  { label: "Educational", icon: GraduationCap, id: "educational" },
  { label: "Course Reviews", icon: GraduationCap, id: "course-reviews" },
  { label: "Clients", icon: UserCircle, id: "clients" },
  { label: "Gift Cards", icon: CreditCard, id: "giftcards" },
  { label: "Loyalty", icon: Gift, id: "loyalty" },
  { label: "Coupons", icon: Tag, id: "coupons" },
  { label: "Rooms", icon: DoorOpen, id: "rooms" },
  { label: "Calendars", icon: CalendarDays, id: "calendars" },
  { label: "Teachers", icon: GraduationCap, id: "teachers" },
  { label: "Wellness", icon: Heart, id: "wellness" },
  { label: "Spa Packages", icon: Package, id: "spa-packages" },
  { label: "Retreats", icon: Tent, id: "retreats" },
  { label: "Custom Retreats", icon: Sparkles, id: "custom-retreats" },
  { label: "Practitioners", icon: UserCircle, id: "practitioners" },
  { label: "Experiences", icon: CalendarDays, id: "experiences" },
  { label: "Blog", icon: BookOpen, id: "blog" },
  { label: "FAQs", icon: HelpCircle, id: "faqs" },
  { label: "Memberships", icon: CreditCard, id: "offerings" },
  { label: "Media Library", icon: Image, id: "media" },
  { label: "Home Lists", icon: FileEdit, id: "home-lists" },
  { label: "Intake Questions", icon: ClipboardList, id: "intake-questions" },
  { label: "Theme & Colors", icon: Paintbrush, id: "theme" },
  { label: "Content", icon: FileEdit, id: "content" },
  { label: "Client Emails", icon: Mail, id: "client-emails" },
  { label: "Receipts", icon: Receipt, id: "receipts" },
  { label: "Settings", icon: Settings, id: "settings" },
];

// Sections a coordinator (limited staff role) may open. Everything else in the
// sidebar is hidden for them, and the render below refuses to mount it even if
// the tab is forced — the database RLS is the real gate, this is just tidy UI.
const COORDINATOR_TABS = ["calendars", "appointments", "trash"];

const AdminDashboard = () => {
  // The Admin stays open all day: move onto a newly published version by itself.
  useNewVersionReload();
  const [activeTab, setActiveTab] = useState("calendars");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  // True for a coordinator who is NOT also a full admin.
  const [isCoordinator, setIsCoordinator] = useState(false);
  // True for a read-only viewer (treatments calendar only, no edits, no
  // sensitive data). Cannot also be a coordinator/admin.
  const [isViewer, setIsViewer] = useState(false);
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  // ── Customizable sidebar (shared across all admins & devices, stored in the DB) ──
  const [customize, setCustomize] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const dragId = useRef<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  // ── Sections of the sidebar: which are open (remembered on this device) ──
  const [menuQuery, setMenuQuery] = useState("");
  const [openGroups, setOpenGroups] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("holis.adminSidebar.open") ?? "null");
      if (Array.isArray(saved)) return saved.filter((x) => typeof x === "string");
    } catch { /* storage unavailable */ }
    return [];
  });
  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem("holis.adminSidebar.open", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  // The section of the page on screen is always open.
  useEffect(() => {
    const g = groupIdOf(activeTab);
    if (g) setOpenGroups((prev) => (prev.includes(g) ? prev : [...prev, g]));
  }, [activeTab]);

  // Load the shared sidebar layout once.
  useEffect(() => {
    (supabase as any).from("site_content").select("content").eq("section_key", "admin_sidebar").maybeSingle()
      .then(({ data }: any) => {
        const c = data?.content;
        if (c && typeof c === "object") {
          if (Array.isArray(c.order)) setOrder(c.order);
          if (Array.isArray(c.hidden)) setHidden(c.hidden);
        }
      });
  }, []);

  // Persist the shared layout (called on every reorder/hide/reset).
  const persistSidebar = async (nextOrder: string[], nextHidden: string[]) => {
    const sb = supabase as any;
    const payload = { order: nextOrder, hidden: nextHidden };
    const { data } = await sb.from("site_content").select("id").eq("section_key", "admin_sidebar").maybeSingle();
    if (data?.id) await sb.from("site_content").update({ content: payload }).eq("id", data.id);
    else await sb.from("site_content").insert({ section_key: "admin_sidebar", content: payload });
  };

  useEffect(() => {
    if (!loading && !user) {
      navigate("/auth");
      return;
    }
    if (user) {
      supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id)
        .then(({ data }) => {
          const roles = (data ?? []).map((r) => r.role);
          const fullAdmin = roles.includes("super_admin") || roles.includes("manager");
          const coordinatorOnly = !fullAdmin && roles.includes("coordinator");
          const viewerOnly = !fullAdmin && !coordinatorOnly && roles.includes("viewer");
          setIsAdmin(fullAdmin || coordinatorOnly || viewerOnly);
          setIsCoordinator(coordinatorOnly);
          setIsViewer(viewerOnly);
          // Land a coordinator/viewer on the treatments calendar, not the
          // overview (which they can't see anyway).
          if (coordinatorOnly || viewerOnly) setActiveTab("calendars");
        });
    }
  }, [user, loading, navigate]);

  // Allow child panels (e.g. the classes calendar) to jump to another tab via
  // a decoupled window event, without threading setActiveTab through props.
  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent).detail;
      if (typeof id === "string") { setActiveTab(id); window.scrollTo({ top: 0 }); }
    };
    window.addEventListener("admin-tab", handler);
    return () => window.removeEventListener("admin-tab", handler);
  }, []);

  const visibleLinks = isViewer
    ? sidebarLinks.filter((l) => l.id === "calendars")
    : isCoordinator
    ? sidebarLinks.filter((l) => COORDINATOR_TABS.includes(l.id))
    : sidebarLinks;
  // Belt and suspenders: a coordinator/viewer can never render a restricted
  // section (a viewer only ever gets the treatments calendar).
  const canRender = (id: string) =>
    isViewer ? id === "calendars" : (!isCoordinator || COORDINATOR_TABS.includes(id));

  // Only full admins may reorder/hide (coordinator/viewer have fixed sets).
  const canCustomize = !isCoordinator && !isViewer;
  const orderIndex = (id: string) => { const i = order.indexOf(id); return i === -1 ? 1e6 : i; };
  const orderedLinks = canCustomize
    ? [...visibleLinks].sort((a, b) => orderIndex(a.id) - orderIndex(b.id))
    : visibleLinks;
  const shownLinks = customize ? orderedLinks : orderedLinks.filter((l) => !hidden.includes(l.id));

  const grouped = groupLinks(shownLinks);
  const foundLinks = shownLinks.filter((l) => matchesLink(l.label, menuQuery));
  const renderLink = (link: (typeof sidebarLinks)[number]) => (
    <button
      key={link.id}
      onClick={() => { setActiveTab(link.id); setSidebarOpen(false); setMenuQuery(""); }}
      className={cn(
        "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-body font-medium transition-colors",
        activeTab === link.id ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
      )}
    >
      <link.icon className="h-4 w-4" />
      {link.label}
    </button>
  );

  const toggleHidden = (id: string) => {
    const next = hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id];
    setHidden(next);
    persistSidebar(order, next);
  };
  const dropOn = (targetId: string) => {
    const src = dragId.current;
    dragId.current = null;
    setDragOver(null);
    if (!src || src === targetId) return;
    const ids = orderedLinks.map((l) => l.id).filter((x) => x !== src);
    const at = ids.indexOf(targetId);
    ids.splice(at < 0 ? ids.length : at, 0, src);
    setOrder(ids);
    persistSidebar(ids, hidden);
  };
  const resetSidebar = () => { setOrder([]); setHidden([]); persistSidebar([], []); };

  if (loading || isAdmin === null) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="font-body text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 px-4">
        <ShieldAlert className="h-16 w-16 text-destructive/60" />
        <h1 className="font-heading text-2xl text-foreground">Access Denied</h1>
        <p className="font-body text-muted-foreground text-center max-w-md">
          You don't have admin privileges. If you believe this is an error, please contact the business owner.
        </p>
        <Button variant="default" onClick={() => navigate("/")}>
          Go Home
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex">
      {/* The sidebar stays in place and scrolls on its own; the page scrolls separately. */}
      <aside className={cn(
        "fixed inset-y-0 left-0 z-50 w-64 bg-card border-r border-border transform transition-transform lg:translate-x-0 lg:sticky lg:top-0 lg:h-screen lg:self-start lg:shrink-0 flex flex-col",
        sidebarOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        <div className="p-6 flex items-center justify-between">
          <img src={holisLogo} alt="Holis" className="h-10 w-auto" />
          <button className="lg:hidden" onClick={() => setSidebarOpen(false)}><X className="h-5 w-5" /></button>
        </div>
        <div className="px-6 mb-3 flex items-center justify-between">
          <p className="text-xs font-body font-semibold uppercase tracking-wider text-muted-foreground">Admin Panel</p>
          {canCustomize && (
            <div className="flex items-center gap-1">
              {customize && (
                <button onClick={resetSidebar} title="Reset to default" className="text-muted-foreground hover:text-foreground"><RotateCcw className="h-3.5 w-3.5" /></button>
              )}
              <button
                onClick={() => setCustomize((v) => !v)}
                title={customize ? "Done customizing" : "Customize menu (reorder / hide)"}
                className={cn("text-xs flex items-center gap-1 px-1.5 py-0.5 rounded", customize ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> {customize ? "Done" : "Edit"}
              </button>
            </div>
          )}
        </div>
        {customize && (
          <p className="px-6 text-[11px] text-muted-foreground mb-2 -mt-1">Drag <GripVertical className="h-3 w-3 inline" /> to reorder · click the eye to hide/show.</p>
        )}
        <nav className="flex-1 min-h-0 px-3 pb-6 space-y-1 overflow-y-auto overscroll-contain">
          {/* A full admin's sidebar is in sections, with a search on top.
              Reception and view-only keep their short list; "Edit" shows the
              flat list to drag and hide. */}
          {!customize && canCustomize && (
            <div className="px-1 pb-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                <input
                  value={menuQuery}
                  onChange={(e) => setMenuQuery(e.target.value)}
                  placeholder="Search the menu…"
                  aria-label="Search the menu"
                  className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-sm font-body placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          )}
          {!customize && canCustomize && (menuQuery.trim()
            ? (foundLinks.length
                ? foundLinks.map(renderLink)
                : <p className="px-3 py-2 text-xs font-body text-muted-foreground">Nothing matches “{menuQuery.trim()}”.</p>)
            : (
              <>
                {grouped.top.map(renderLink)}
                {grouped.groups.map((g) => {
                  const isOpen = openGroups.includes(g.id);
                  const hasActive = g.links.some((l) => l.id === activeTab);
                  return (
                    <div key={g.id} className="pt-1">
                      <button
                        type="button"
                        onClick={() => toggleGroup(g.id)}
                        aria-expanded={isOpen}
                        className={cn(
                          "w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-body font-semibold uppercase tracking-wider transition-colors",
                          hasActive ? "text-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted/40",
                        )}
                      >
                        <g.icon className="h-4 w-4" />
                        <span className="flex-1 text-left">{g.label}</span>
                        {!isOpen && hasActive && <span className="h-1.5 w-1.5 rounded-full bg-spa-sage" aria-hidden="true" />}
                        <ChevronDown className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")} />
                      </button>
                      {isOpen && (
                        <div className="ml-5 mt-0.5 space-y-0.5 border-l border-border pl-2">
                          {g.links.map(renderLink)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            ))}
          {(customize || !canCustomize) && shownLinks.map((link) => {
            const isHidden = hidden.includes(link.id);
            if (customize) {
              return (
                <div
                  key={link.id}
                  draggable
                  onDragStart={() => { dragId.current = link.id; }}
                  onDragEnd={() => { dragId.current = null; setDragOver(null); }}
                  onDragOver={(e) => { if (dragId.current) { e.preventDefault(); setDragOver(link.id); } }}
                  onDrop={(e) => { e.preventDefault(); dropOn(link.id); }}
                  className={cn(
                    "w-full flex items-center gap-2 px-2 py-2 rounded-xl text-sm font-body font-medium border border-dashed",
                    dragOver === link.id ? "border-spa-sage bg-muted/60" : "border-transparent",
                    isHidden ? "text-muted-foreground/50" : "text-foreground",
                    dragId.current === link.id && "opacity-50"
                  )}
                >
                  <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab active:cursor-grabbing shrink-0" />
                  <link.icon className="h-4 w-4 shrink-0" />
                  <span className={cn("flex-1 truncate", isHidden && "line-through")}>{link.label}</span>
                  <button onClick={() => toggleHidden(link.id)} title={isHidden ? "Show" : "Hide"} className="text-muted-foreground hover:text-foreground shrink-0">
                    {isHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              );
            }
            return renderLink(link);
          })}
        </nav>
      </aside>

      {sidebarOpen && <div className="fixed inset-0 bg-foreground/20 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      <main className="flex-1 min-w-0">
        <header className="h-16 border-b border-border flex items-center px-4 sm:px-6 gap-4">
          <button className="lg:hidden" onClick={() => setSidebarOpen(true)}><Menu className="h-5 w-5" /></button>
          <h2 className="font-heading text-lg font-medium text-foreground capitalize">
            {sidebarLinks.find((l) => l.id === activeTab)?.label ?? activeTab}
          </h2>
          <Button variant="ghost" size="sm" className="ml-auto shrink-0" onClick={() => navigate("/")}>
            <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to site
          </Button>
        </header>
        <div className="p-4 sm:p-6 lg:p-8">
          {activeTab === "overview" && canRender("overview") && <OverviewView />}
          {activeTab === "appointments" && canRender("appointments") && <><AdminCalendarView /><div className="mt-6"><AppointmentsView /></div></>}
          {activeTab === "trash" && canRender("trash") && <BookingsTrash />}
          {activeTab === "services" && <AdminServicesManager />}
          {activeTab === "events" && <AdminEventsManager />}
          {activeTab === "featured-event" && <AdminFeaturedEvent />}
          {activeTab === "weekly-schedule" && <AdminWeeklySchedule />}
          {activeTab === "business-hours" && <AdminBusinessHours />}
          {activeTab === "vacation" && <AdminVacationMode />}
          {activeTab === "educational" && <EducationalAdminView />}
          {activeTab === "course-reviews" && <AdminCourseReviews />}
          {activeTab === "clients" && <ClientsDirectory />}
          {activeTab === "giftcards" && <AdminGiftCardsManager />}
          {activeTab === "loyalty" && <AdminLoyaltyManager />}
          {activeTab === "class-finances" && <AdminClassFinances />}
          {activeTab === "accounting" && canRender("accounting") && <AdminAccounting />}
          {activeTab === "yoga-finance" && canRender("yoga-finance") && <AdminYogaFinance />}
          {activeTab === "coupons" && <AdminCouponsManager />}
          {activeTab === "rooms" && <AdminRoomsManager />}
          {activeTab === "calendars" && canRender("calendars") && <AdminInternalCalendars restrictToTreatment={isCoordinator || isViewer} readOnly={isViewer} />}
          {activeTab === "wellness" && <AdminWellnessOrganizer />}
          {activeTab === "spa-packages" && <AdminSpaPackagesManager />}
          {activeTab === "retreats" && <AdminRetreatsManager />}
          {activeTab === "custom-retreats" && <AdminCustomRetreats />}
          {activeTab === "practitioners" && <AdminPractitioners />}
          {activeTab === "teachers" && <AdminTeachersManager />}
          {activeTab === "experiences" && <AdminExperiencesManager />}
          {activeTab === "blog" && <AdminBlogManager />}
          {activeTab === "faqs" && <AdminFaqsManager />}
          {activeTab === "offerings" && <AdminOfferingsManager />}
          {activeTab === "media" && <MediaLibrary />}
          {activeTab === "home-lists" && <AdminHomeLists />}
          {activeTab === "intake-questions" && <AdminIntakeQuestions />}
          {activeTab === "theme" && <AdminTheme />}
          {activeTab === "navigation" && <AdminNavManager />}
          {activeTab === "content" && <AdminContentEditor />}
          {activeTab === "client-emails" && <AdminEmailTemplates />}
          {activeTab === "receipts" && <AdminSendReceipt />}
          {activeTab === "settings" && <AdminSettingsManager />}
        </div>
      </main>
    </div>
  );
};

function OverviewView() {
  const [stats, setStats] = useState({ bookings: 0, clients: 0, revenue: 0, paidBookings: 0 });
  const [recentBookings, setRecentBookings] = useState<any[]>([]);
  
  useEffect(() => {
    const fetchData = async () => {
      const [b, c, r] = await Promise.all([
        supabase.from("bookings").select("id", { count: "exact", head: true }),
        supabase.from("profiles").select("id", { count: "exact", head: true }),
        supabase.from("bookings").select("total_price, status"),
      ]);
      const revenue = (r.data ?? []).filter((x) => x.status === "paid" || x.status === "completed").reduce((sum, x) => sum + (x.total_price || 0), 0);
      const paid = (r.data ?? []).filter((x) => x.status === "paid" || x.status === "completed").length;
      setStats({ bookings: b.count ?? 0, clients: c.count ?? 0, revenue, paidBookings: paid });

      const { data: recent } = await supabase
        .from("bookings")
        .select("*, services(title)")
        .order("created_at", { ascending: false })
        .limit(5);
      setRecentBookings(recent ?? []);
    };
    fetchData();
  }, []);

  const cards = [
    { label: "Total Bookings", value: String(stats.bookings), icon: Calendar },
    { label: "Total Clients", value: String(stats.clients), icon: TrendingUp },
    { label: "Revenue", value: formatCRC(stats.revenue), icon: CreditCard },
    { label: "Paid Bookings", value: String(stats.paidBookings), icon: Gift },
  ];

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((stat) => (
          <div key={stat.label} className="bg-card rounded-2xl border border-border p-5">
            <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center mb-3">
              <stat.icon className="h-5 w-5 text-muted-foreground" />
            </div>
            <p className="font-heading text-2xl font-semibold text-foreground">{stat.value}</p>
            <p className="font-body text-xs text-muted-foreground mt-1">{stat.label}</p>
          </div>
        ))}
      </div>

      {/* Recent bookings */}
      <div className="bg-card rounded-2xl border border-border">
        <div className="p-5 border-b border-border">
          <h3 className="font-heading text-lg font-medium text-foreground">Recent Bookings</h3>
        </div>
        <div className="divide-y divide-border">
          {recentBookings.map((b) => (
            <div key={b.id} className="flex items-center justify-between px-5 py-3">
              <div>
                <p className="font-body text-sm font-medium text-foreground">{b.guest_name || "Guest"}</p>
                <p className="font-body text-xs text-muted-foreground">{b.services?.title || "—"} · {b.booking_date}</p>
              </div>
              <span className={cn(
                "text-xs font-body font-semibold px-3 py-1 rounded-full",
                b.status === "paid" || b.status === "completed" ? "bg-spa-sage/15 text-spa-sage" :
                b.status === "cancelled" ? "bg-destructive/10 text-destructive" :
                b.status === "confirmed" ? "bg-accent/15 text-accent" :
                "bg-primary/15 text-primary"
              )}>{b.status}</span>
            </div>
          ))}
          {recentBookings.length === 0 && (
            <p className="p-5 text-center font-body text-sm text-muted-foreground">No bookings yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function AppointmentsView() {
  const [bookings, setBookings] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  // Full edit modal (incl. audited card-on-file reveal), so location-visit
  // bookings — which never land on the room calendar — are still reachable here.
  const [services, setServices] = useState<{ id: string; title: string; category: string; type: string | null; duration_minutes: number; price: number }[]>([]);
  const [editBooking, setEditBooking] = useState<CalendarBooking | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const load = () => {
    supabase.from("bookings").select("*, services(title)").order("booking_date", { ascending: false }).limit(100).then(({ data }) => setBookings(data ?? []));
  };

  useEffect(() => {
    load();
    supabase.from("services").select("id, title, category, type, duration_minutes, price").eq("is_active", true).order("sort_order").then(({ data }) => setServices(data ?? []));
  }, []);

  const openBooking = async (id: string) => {
    const { data } = await supabase
      .from("bookings")
      .select("*, services(title, duration_minutes, category, type)")
      .eq("id", id)
      .maybeSingle();
    if (!data) { toast.error("Booking not found"); return; }
    const b: any = data;
    setEditBooking({
      id: b.id, title: b.title ?? null, guest_name: b.guest_name, guest_email: b.guest_email, guest_phone: b.guest_phone,
      booking_date: b.booking_date, booking_time: b.booking_time, status: b.status,
      total_price: b.total_price, notes: b.notes, service_id: b.service_id,
      service_title: b.services?.title ?? null, service_category: b.services?.category ?? null,
      service_type: b.services?.type ?? null, duration_minutes: b.services?.duration_minutes ?? 60,
      intake_form: b.intake_form, card_authorization: b.card_authorization,
      staff_id: b.staff_id, room_id: b.room_id, payment_id: b.payment_id,
      offsite_location: b.offsite_location ?? null, blocks_availability: b.blocks_availability ?? false,
      group_id: b.group_id ?? null,
    });
    setEditOpen(true);
  };

  const filtered = statusFilter === "all" ? bookings : bookings.filter((b) => b.status === statusFilter);

  const updateStatus = async (id: string, newStatus: string) => {
    const { error } = await supabase.from("bookings").update({ status: newStatus }).eq("id", id);
    if (error) { toast.error(error.message); return; }
    toast.success(`Booking ${newStatus}`);
    load();
  };

  return (
    <div className="bg-card rounded-2xl border border-border">
      <div className="p-5 border-b border-border flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-heading text-lg font-medium text-foreground">All Appointments</h3>
        <div className="flex gap-2">
          {["all", "pending", "confirmed", "paid", "completed", "cancelled"].map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={cn(
                "px-3 py-1 rounded-full text-xs font-body font-medium transition-colors capitalize",
                statusFilter === s ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-muted/70"
              )}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              {["Date", "Time", "Guest", "Service", "Status", "Price", "Actions"].map((h) => (
                <th key={h} className="text-left px-5 py-3 font-body text-xs font-semibold uppercase tracking-wider text-muted-foreground">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.map((apt) => (
              <tr key={apt.id} className="hover:bg-muted/30 transition-colors">
                <td className="px-5 py-4 font-body text-sm text-foreground">{apt.booking_date}</td>
                <td className="px-5 py-4 font-body text-sm text-foreground">{apt.booking_time}</td>
                <td className="px-5 py-4 font-body text-sm font-medium text-foreground">
                  <div>{apt.guest_name || "—"}</div>
                  {apt.guest_email && <div className="text-xs text-muted-foreground">{apt.guest_email}</div>}
                </td>
                <td className="px-5 py-4 font-body text-sm text-muted-foreground">{apt.services?.title || "—"}</td>
                <td className="px-5 py-4">
                  <span className={cn(
                    "text-xs font-body font-semibold px-3 py-1 rounded-full",
                    apt.status === "paid" || apt.status === "completed" ? "bg-spa-sage/15 text-spa-sage" :
                    apt.status === "confirmed" ? "bg-accent/15 text-accent" :
                    apt.status === "cancelled" ? "bg-destructive/10 text-destructive" :
                    "bg-primary/15 text-primary"
                  )}>{apt.status}</span>
                </td>
                <td className="px-5 py-4 font-body text-sm text-foreground">{apt.total_price ? formatCRC(apt.total_price) : "—"}</td>
                <td className="px-5 py-4">
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" className="text-xs h-7 gap-1" onClick={() => openBooking(apt.id)} title="Open booking (view details / card on file)">
                      <CreditCard className="h-3.5 w-3.5" /> View
                    </Button>
                    {apt.status === "pending" && (
                      <>
                        <Button variant="ghost" size="sm" className="text-xs h-7" onClick={() => updateStatus(apt.id, "confirmed")}>Confirm</Button>
                        <Button variant="ghost" size="sm" className="text-xs h-7 text-destructive" onClick={() => updateStatus(apt.id, "cancelled")}>Cancel</Button>
                      </>
                    )}
                    {apt.status === "confirmed" && (
                      <>
                        <Button variant="ghost" size="sm" className="text-xs h-7" onClick={() => updateStatus(apt.id, "completed")}>Complete</Button>
                        <Button variant="ghost" size="sm" className="text-xs h-7 text-destructive" onClick={() => updateStatus(apt.id, "cancelled")}>Cancel</Button>
                      </>
                    )}
                    {apt.status === "paid" && (
                      <Button variant="ghost" size="sm" className="text-xs h-7" onClick={() => updateStatus(apt.id, "completed")}>Complete</Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={7} className="px-5 py-8 text-center font-body text-sm text-muted-foreground">No appointments found.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <BookingEditModal
        booking={editBooking}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={load}
        services={services}
      />
    </div>
  );
}

function EducationalAdminView() {
  const [progress, setProgress] = useState<any[]>([]);
  useEffect(() => {
    supabase.from("user_progress").select("*, services(title)").order("created_at", { ascending: false }).then(({ data }) => setProgress(data ?? []));
  }, []);

  return (
    <div className="space-y-6">
      <h3 className="font-heading text-lg font-medium text-foreground">Student Progress</h3>
      <div className="bg-card rounded-2xl border border-border overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              {["Student", "Program", "Sessions Completed", "Status"].map((h) => (
                <th key={h} className="text-left px-5 py-3 font-body text-xs font-semibold uppercase tracking-wider text-muted-foreground">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {progress.map((p) => (
              <tr key={p.id} className="hover:bg-muted/30">
                <td className="px-5 py-4 font-body text-sm text-foreground">{p.user_id?.slice(0, 8)}...</td>
                <td className="px-5 py-4 font-body text-sm text-foreground">{p.services?.title || "—"}</td>
                <td className="px-5 py-4 font-body text-sm text-foreground">{p.completed_sessions}</td>
                <td className="px-5 py-4">
                  <span className={cn(
                    "text-xs font-body font-semibold px-3 py-1 rounded-full",
                    p.completed ? "bg-spa-sage/15 text-spa-sage" : "bg-primary/15 text-primary"
                  )}>{p.completed ? "Completed" : "In Progress"}</span>
                </td>
              </tr>
            ))}
            {progress.length === 0 && (
              <tr><td colSpan={4} className="px-5 py-8 text-center font-body text-sm text-muted-foreground">No enrollments yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default AdminDashboard;
