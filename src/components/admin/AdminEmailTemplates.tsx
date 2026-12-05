import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { RULE_LINES, CHANGES_LINE, CLASS_POLICY_LINES, CANCELLATION_EMAIL } from "@/lib/cancellationPolicy";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Mail, Pencil, Eye } from "lucide-react";
import { toast } from "sonner";
import { RichTextEditor } from "./RichTextEditor";
import { cn } from "@/lib/utils";
import type { Editor } from "@tiptap/react";

// Mirror of the row in public.email_templates. The generated Supabase types do
// not yet include this table, so we type it locally and cast `from(...)`.
interface EmailTemplate {
  id: string;
  template_key: string;
  label: string;
  category: string;
  description: string | null;
  subject: string;
  heading: string;
  body_html: string;
  enabled: boolean;
  updated_at: string;
}

const CATEGORY_LABEL: Record<string, string> = {
  treatment: "Treatment appointments",
  class: "Yoga classes",
  class_changes: "Class changes by teachers (cancellations & removals)",
  offering_purchase: "Membership purchases (online)",
  offering_order: "Membership orders (schedule link)",
  client_notify: "Appointment reminders & reviews",
  offering_expired: "Membership & pass expiry",
  receipts: "Receipts (purchase & refund)",
  appointment_request: "Appointment requests (staff + client)",
  loyalty: "Loyalty rewards (renewal progress & earned)",
  cancellation: "Treatment cancellations",
  account: "Website accounts",
  team: "Team notifications (sent to us)",
};

const CATEGORY_ORDER = ["offering_purchase", "offering_order", "loyalty", "class", "class_changes", "treatment", "cancellation", "client_notify", "offering_expired", "receipts", "appointment_request", "account", "team"];

// Variables available to each category. {{details}} and {{button}} expand to
// HTML blocks the server builds from the real booking/offering data.
const CATEGORY_VARS: Record<string, string[]> = {
  treatment: ["guest_name", "reservation_id", "service_name", "therapist", "date", "time", "service_price", "coupon_code", "discount", "total", "payment_status", "details", "policy"],
  class: ["guest_name", "reservation_id", "class_title", "instructor", "when", "location", "class_price", "coupon_code", "discount", "total", "payment_status", "details", "button", "policy"],
  offering_purchase: ["first_name", "guest_name", "offering_name", "entitlement", "code", "details", "button", "loyalty"],
  offering_order: ["first_name", "guest_name", "offering_name", "entitlement", "code", "schedule_link", "details", "button", "loyalty"],
  client_notify: ["guest_name", "date", "time", "location", "button"],
  offering_expired: ["guest_name", "first_name", "offering_name", "button"],
  receipts: ["guest_name", "amount", "paid_to", "concept", "date", "reference", "receipt_box"],
  appointment_request: ["therapy", "guest_name", "preferred_datetime", "preferred_line", "phone", "email", "notes", "details"],
  loyalty: ["guest_name", "offering_name", "purchases", "threshold", "remaining", "reward_label", "details", "button"],
  cancellation: ["guest_name", "reservation_id", "service_name", "date", "time", "total", "fee", "details", "cancel_note", "policy"],
  account: ["first_name", "guest_name", "button"],
  class_changes: ["first_name", "guest_name", "class_title", "when", "teacher_name", "reason", "payment_note", "details", "button"],
  team: ["details"],
};

// The team's emails each carry their own data, so their variables are listed
// per email rather than per section.
const TEMPLATE_VARS: Record<string, string[]> = {
  team_new_treatment: ["guest_name", "service_name", "reservation_id", "date", "time", "details", "intake"],
  team_new_class: ["class_title", "guest_label", "guest_name", "reservation_id", "when", "details"],
  team_treatment_cancelled: ["guest_name", "service_name", "reservation_id", "date", "time", "charge_label", "details", "charge_note", "override_note", "guest_notice"],
  team_request_notice: ["kind", "service_name", "guest_name", "details", "intake"],
  team_offering_order: ["guest_name", "customer_name", "email", "offering_name", "code", "order_details"],
  team_offering_purchase: ["guest_name", "customer_name", "email", "offering_name", "code", "code_suffix", "order_details"],
  team_retreat_inquiry: ["retreat_title", "guest_name", "details", "message"],
  team_custom_retreat: ["guest_name", "details", "message"],
  team_daily_agenda: ["date", "bookings_count", "entries_count", "agenda"],
  team_class_cancelled: ["class_title", "when", "teacher_name", "reason", "details", "students"],
  team_student_removed: ["guest_name", "class_title", "when", "teacher_name", "reason", "details", "student_notice"],
  team_private_class_cancelled: ["guest_name", "teacher_name", "class_title", "when", "reason", "details"],
  private_class_cancelled_guest: ["first_name", "guest_name", "class_title", "teacher_name", "when", "reason", "details"],
};

/** Blocks of HTML the server builds — shown in the preview as they are. */
const HTML_VARS = [
  "details", "button", "receipt_box", "preferred_line", "loyalty", "policy", "cancel_note",
  "intake", "charge_note", "override_note", "order_details", "message", "agenda", "students",
];

// ---- Preview rendering (mirrors the edge functions so the preview is honest) ----
const escHtml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function interpolate(str: string, vars: Record<string, string>): string {
  return String(str ?? "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => (k in vars ? String(vars[k] ?? "") : ""));
}

function renderShell(heading: string, inner: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
  <body style="font-family:Arial,sans-serif;background:#f5f1ec;padding:20px;margin:0;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
      <div style="background:#2F2F2F;padding:28px;text-align:center;">
        <h1 style="color:#F5F1EC;font-size:22px;margin:0;">${heading}</h1>
      </div>
      <div style="padding:28px;color:#2F2F2F;">${inner}</div>
      <div style="background:#f5f1ec;padding:16px;text-align:center;font-size:12px;color:#666;">
        Holis Wellness Center · spaholis.com
      </div>
    </div>
  </body></html>`;
}

function row(label: string, value: string) {
  return `<tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:600;width:40%;">${label}</td><td style="padding:6px 10px;border:1px solid #ddd;">${value}</td></tr>`;
}
const table = (rows: string[]) => `<table style="width:100%;border-collapse:collapse;font-size:14px;">${rows.join("")}</table>`;

// Sample data + rendered {{details}}/{{button}} blocks used only for the preview.
function sampleVars(category: string): Record<string, string> {
  if (category === "team") {
    const details = table([
      row("Reservation ID", "A1B2C3D4"), row("Service", "Relaxing Massage"), row("Client Name", "Ana López"),
      row("Email", "ana@email.com"), row("Phone", "+506 8888 8888"), row("Date", "Monday, July 20, 2026"),
      row("Time", "10:00"), row("Total Price", "$72.00"),
    ]);
    const agenda = `<h3 style="font-size:15px;margin:0 0 8px;">Website bookings (1)</h3>${table([row("10:00", "Ana López — Relaxing Massage")])}<h3 style="font-size:15px;margin:20px 0 8px;">Calendar entries (0)</h3><p style="font-size:13px;color:#666;margin:0;">None.</p>`;
    return {
      guest_name: "Ana López", customer_name: "Ana López", email: "ana@email.com", service_name: "Relaxing Massage",
      reservation_id: "A1B2C3D4", date: "Monday, July 20, 2026", time: "10:00", class_title: "Vinyasa Flow",
      guest_label: "Ana López", when: "Monday, July 20, 2026, 8:00 AM", kind: "Reservation",
      charge_label: " (charge $36.00)", guest_notice: "The guest has been emailed this cancellation.",
      charge_note: `<p style="margin:18px 0 0;padding:14px;background:#fdf0f0;border-radius:8px;font-size:14px;color:#7a2e2e;"><strong>Charge the card on file $36.00</strong> (50% cancellation fee).</p>`,
      override_note: "", intake: "",
      offering_name: "5-Class Pass", code: "AB1234", code_suffix: " (AB1234)",
      order_details: `<p><strong>Code:</strong> AB1234</p><p><strong>Scheduling link:</strong><br>https://www.spaholis.com/classes?m=sample</p>`,
      retreat_title: "Pura Vida Retreat",
      message: `<p style="margin:18px 0 6px;color:#7a7a72;font-size:13px">Message</p><div style="background:#f4f1ec;border-radius:12px;padding:14px 16px;font-size:14px;">We would love to come in March.</div>`,
      bookings_count: "1", entries_count: "0", agenda, details,
      teacher_name: "Evelina", reason: "I am unwell and cannot teach today.",
      students: table([
        row("Ana López", "ana@email.com<br>+506 8888 8888<br><strong>Paid online to Holis $23.00 — refund needed</strong><br>Emailed"),
        row("Bo Smith", "bo@email.com<br><strong>Pass — the class is already back on the pass</strong><br>Emailed"),
      ]),
      student_notice: "The student has been emailed.",
    };
  }
  if (category === "class_changes") {
    const details = table([
      row("Class", "Cardio Vascular Breathwork"), row("When", "Tuesday, October 13 at 5:00 PM"), row("Teacher", "Evelina"),
    ]);
    const button = `<p style="margin:18px 0;"><a href="#" style="display:inline-block;background:#2F2F2F;color:#ffffff;padding:12px 20px;border-radius:6px;font-size:15px;text-decoration:none;">See the class schedule</a></p>`;
    return {
      first_name: "Ana", guest_name: "Ana López", class_title: "Cardio Vascular Breathwork",
      when: "Tuesday, October 13 at 5:00 PM", teacher_name: "Evelina", reason: "I am unwell and cannot teach today.",
      payment_note: "You paid $23.00 online — Holis Wellness Center will contact you about your refund.",
      details, button,
    };
  }
  if (category === "treatment") {
    const details = table([
      row("Reservation ID", "A1B2C3D4"), row("Service", "Relaxing Massage"), row("Therapist", "Maria"),
      row("Date", "Monday, July 20, 2026"), row("Time", "10:00"), row("Payment Status", "Confirmed"),
      row("Service Price", "$80.00"), row("Coupon", "WELCOME10"), row("Discount", "-$8.00"), row("Total", "$72.00"),
    ]);
    return {
      guest_name: "Ana", reservation_id: "A1B2C3D4", service_name: "Relaxing Massage", therapist: "Maria",
      date: "Monday, July 20, 2026", time: "10:00", service_price: "$80.00", coupon_code: "WELCOME10",
      discount: "-$8.00", total: "$72.00", payment_status: "Confirmed", details, button: "",
    };
  }
  if (category === "class") {
    const details = table([
      row("Reservation ID", "A1B2C3D4"), row("Class", "Vinyasa Flow"), row("Instructor", "Luis"),
      row("When", "Monday, July 20, 2026, 8:00 AM"), row("Location", "Studio A"), row("Payment Status", "Paid"),
      row("Class Price", "$12.00"), row("Coupon", "None used"), row("Amount Paid", "$12.00"),
    ]);
    const button = `<p style="margin:0;"><a href="#" style="display:inline-block;background:#25D366;color:#ffffff;padding:10px 18px;border-radius:6px;font-size:14px;text-decoration:none;">Message us on WhatsApp</a></p>`;
    return {
      guest_name: "Ana", reservation_id: "A1B2C3D4", class_title: "Vinyasa Flow", instructor: "Luis",
      when: "Monday, July 20, 2026, 8:00 AM", location: "Studio A", class_price: "$12.00",
      coupon_code: "None used", discount: "", total: "$12.00",
      payment_status: "Paid", details, button, whatsapp_url: "#",
    };
  }
  if (category === "offering_expired") {
    const button = `<p style="text-align:center;margin:24px 0;"><a href="#" style="background:#1d5b6a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:9999px;font-weight:bold;font-size:16px;display:inline-block;">Renew now</a></p>`;
    return { guest_name: "Ana", first_name: "Ana", offering_name: "Monthly Unlimited", button };
  }
  if (category === "client_notify") {
    const button = `<p style="text-align:center;margin:24px 0;"><a href="#" style="background:#2F2F2F;color:#F5F1EC;text-decoration:none;padding:14px 28px;border-radius:9999px;font-size:15px;display:inline-block;">Leave a review</a></p>`;
    return {
      guest_name: "Ana", date: "Monday, July 20", time: "10:00", location: "Holis Wellness Center",
      button, review_link: "#",
    };
  }
  if (category === "receipts") {
    const receipt_box = `<div style="background:#f3f6f6;border-radius:12px;padding:20px;margin:20px 0;">
      <p style="margin:0 0 4px;color:#666;font-size:13px;text-transform:uppercase;letter-spacing:1px;">Amount paid</p>
      <p style="margin:0 0 12px;font-size:28px;font-weight:bold;color:#2F2F2F;">$250</p>
      <table style="width:100%;border-collapse:collapse;border-top:1px solid #e2e8e8;">
        <tr><td style="padding:8px 0;color:#666;font-size:14px;">Paid to</td><td style="padding:8px 0;text-align:right;font-size:14px;color:#2F2F2F;">Ana López</td></tr>
        <tr><td style="padding:8px 0;color:#666;font-size:14px;">Concept</td><td style="padding:8px 0;text-align:right;font-size:14px;color:#2F2F2F;">Monthly membership</td></tr>
        <tr><td style="padding:8px 0;color:#666;font-size:14px;">Date</td><td style="padding:8px 0;text-align:right;font-size:14px;color:#2F2F2F;">August 3, 2026</td></tr>
        <tr><td style="padding:8px 0;color:#666;font-size:14px;">Reference</td><td style="padding:8px 0;text-align:right;font-size:14px;color:#2F2F2F;">HOLIS-0042</td></tr>
      </table>
    </div>`;
    return {
      guest_name: "Ana", amount: "$250", paid_to: "Ana López", concept: "Monthly membership",
      date: "August 3, 2026", reference: "HOLIS-0042", receipt_box,
    };
  }
  if (category === "appointment_request") {
    const row = (l: string, v: string) => `<tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:600;width:40%;">${l}</td><td style="padding:6px 10px;border:1px solid #ddd;">${v}</td></tr>`;
    const details = `<table style="width:100%;border-collapse:collapse;font-size:14px;">${[
      row("Terapia solicitada", "CranioSacral Therapy (90min)"),
      row("Fecha y hora deseada", "Friday, August 8, 2026 · 14:30"),
      row("Nombre", "Ana López"),
      row("Correo", "ana@email.com"),
      row("Teléfono", "8888-8888"),
    ].join("")}</table>`;
    return {
      therapy: "CranioSacral Therapy (90min)", guest_name: "Ana",
      preferred_datetime: "Friday, August 8, 2026 · 14:30",
      preferred_line: " for <strong>Friday, August 8, 2026 · 14:30</strong>",
      phone: "8888-8888", email: "ana@email.com", notes: "", details,
    };
  }
  if (category === "cancellation") {
    const details = table([
      row("Reservation ID", "A1B2C3D4"), row("Service", "Relaxing Massage"),
      row("Was booked for", "Monday, July 20, 2026 at 10:00"), row("Booking total", "$72.00"),
      row("Cancellation fee", "50% — $36.00"),
    ]);
    const cancel_note = `<p style="font-size:14px;line-height:1.6;margin:18px 0 0;color:#2F2F2F;">Your cancellation request reached us on <strong>Friday, July 17, 2026 at 9:00 AM</strong> (Costa Rica time) — more than 48 hours before your appointment. 50% of the total ($36.00) will be charged to the card on file.</p>`;
    return {
      guest_name: "Ana", reservation_id: "A1B2C3D4", service_name: "Relaxing Massage",
      date: "Monday, July 20, 2026", time: "10:00", total: "$72.00", fee: "50% — $36.00",
      details, cancel_note,
    };
  }
  if (category === "account") {
    const button = `<a href="#" style="display:inline-block;background:#2F2F2F;border:1px solid #2F2F2F;color:#ffffff;padding:12px 20px;border-radius:6px;font-size:15px;line-height:1.2;text-decoration:none;">Choose my password</a>`;
    return { first_name: "Ana", guest_name: "Ana López", button };
  }
  if (category === "loyalty") {
    const details = table([
      row("Membership", "Monthly Unlimited"), row("Renewals so far", "2"),
      row("Reward every", "3 renewals"), row("Renewals to your reward", "1"),
    ]);
    const button = `<p style="text-align:center;margin:24px 0;"><a href="#" style="background:#2F2F2F;color:#F5F1EC;text-decoration:none;padding:14px 28px;border-radius:9999px;font-size:15px;display:inline-block;">Open Holis on your phone</a></p>`;
    return {
      guest_name: "Ana", offering_name: "Monthly Unlimited", purchases: "2", threshold: "3",
      remaining: "1", reward_label: "a free Pure Bliss 60-min massage", details, button,
    };
  }
  // offering_purchase / offering_order
  const isOrder = category === "offering_order";
  const details = `<div style="background:#f3f6f6;border-radius:12px;padding:16px;margin:16px 0;">
    <p style="margin:0 0 4px;font-weight:bold;">5-Class Pass</p>
    <p style="margin:4px 0;color:#334155;font-size:14px;">5 class credits</p>
    <p style="margin:4px 0;color:#666;font-size:14px;">Valid until 8/20/2026</p>
    ${isOrder ? `<p style="margin:8px 0 0;color:#666;font-size:13px;">Reference code: <strong style="letter-spacing:1px;">ABCD1234</strong></p>` : ""}
  </div>`;
  const button = `<p style="text-align:center;margin:24px 0;"><a href="#" style="background:#1d5b6a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:9999px;font-weight:bold;font-size:16px;display:inline-block;">${isOrder ? "Schedule your classes" : "Browse classes"}</a></p>`;
  const loyalty = `<div style="background:#eef5f0;border:1px solid #cfe3d6;border-radius:12px;padding:16px;margin:18px 0;"><p style="margin:0 0 4px;font-weight:bold;font-size:15px;">🎁 Loyalty reward</p><p style="margin:0;font-size:14px;line-height:1.6;color:#334155;">Renew your <strong>5-Class Pass</strong> <strong>5</strong> times and you'll earn <strong>a free Pure Bliss 60-min massage</strong>.</p></div>`;
  return {
    first_name: "Ana", guest_name: "Ana Lopez", offering_name: "5-Class Pass", entitlement: "5 class credits",
    code: "ABCD1234", schedule_link: "https://spaholis.com/classes?m=sample-token", details, button, loyalty,
  };
}

/** Same block the edge function appends — see policyBlock() there. */
function samplePolicy(category: string): string {
  const treatment = category === "treatment";
  // A cancellation email carries the treatment rule, without a deadline or a
  // Cancel button — the appointment is already cancelled.
  const lines = category === "class" ? CLASS_POLICY_LINES : [...RULE_LINES, CHANGES_LINE];
  const items = lines.map((l) => `<li style="margin:0 0 6px;">${escHtml(l)}</li>`).join("");
  // A treatment confirmation opens with the guest's own deadline (48 hours
  // before their appointment) and ends with how the Cancel button works.
  const deadline = treatment
    ? `<p style="margin:0 0 12px;padding:12px 14px;background:#ffffff;border-left:3px solid #7a2e2e;border-radius:6px;font-size:14px;line-height:1.6;color:#2F2F2F;">For this appointment: cancel before <strong>Saturday, July 18, 2026 at 10:00 AM</strong> (Costa Rica time) and <strong>50%</strong> of the total is charged. After that — within the 48 hours before your appointment — or if you do not come, <strong>100%</strong> is charged.</p>`
    : "";
  const howTo = treatment
    ? `<p style="margin:14px 0 0;font-size:13px;line-height:1.6;color:#555;"><strong style="color:#2F2F2F;">How to cancel:</strong> tap the button below. It opens an email to us that is already addressed and filled in with your appointment — just add a line if you like, and send it. The time your email reaches us is the time of your cancellation. If the button does not open your email app, write to ${CANCELLATION_EMAIL} and include your reservation number.</p><p style="margin:12px 0 0;"><a href="#" style="display:inline-block;border:1px solid #2F2F2F;color:#2F2F2F;padding:9px 16px;border-radius:6px;font-size:14px;text-decoration:none;">Cancel my appointment</a></p>`
    : "";
  return `<div style="margin:24px 0 0;padding:16px 18px;background:#f5f1ec;border-radius:10px;"><p style="margin:0 0 10px;font-size:13px;font-weight:bold;color:#2F2F2F;text-transform:uppercase;letter-spacing:0.5px;">Cancellation policy</p>${deadline}<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;color:#555;">${items}</ul>${howTo}</div>`;
}

function buildPreview(tpl: { heading: string; body_html: string }, category: string): string {
  const raw = sampleVars(category);
  const hasPolicy = category === "treatment" || category === "class" || category === "cancellation";
  if (hasPolicy) raw.policy = samplePolicy(category);
  const vars: Record<string, string> = {};
  // Escape scalar text vars; keep the pre-built HTML blocks raw.
  for (const [k, v] of Object.entries(raw)) vars[k] = HTML_VARS.includes(k) ? v : escHtml(v);
  const body = interpolate(tpl.body_html, vars);
  // Booking emails always carry the policy; a template that does not place
  // {{policy}} gets it at the end, exactly as the server sends it.
  const placesPolicy = /\{\{\s*policy\s*\}\}/.test(tpl.body_html || "");
  return renderShell(interpolate(tpl.heading, vars), hasPolicy && !placesPolicy ? body + vars.policy : body);
}

export function AdminEmailTemplates() {
  const { user } = useAuth();
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<EmailTemplate | null>(null);
  const [form, setForm] = useState<{ subject: string; heading: string; body_html: string; enabled: boolean }>({
    subject: "", heading: "", body_html: "", enabled: true,
  });
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // Visual (rich text) editing by default; HTML mode stays for advanced tweaks.
  const [bodyMode, setBodyMode] = useState<"visual" | "html">("visual");
  const editorRef = useRef<Editor | null>(null);

  const load = async () => {
    setLoading(true);
    const { data, error } = await (supabase.from("email_templates" as any) as any)
      .select("*")
      .order("label");
    if (error) toast.error(error.message);
    setTemplates((data as EmailTemplate[]) ?? []);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const grouped = useMemo(() => {
    const by: Record<string, EmailTemplate[]> = {};
    for (const t of templates) (by[t.category] ??= []).push(t);
    return CATEGORY_ORDER.filter((c) => by[c]?.length).map((c) => ({ category: c, items: by[c] }));
  }, [templates]);

  const openEdit = (t: EmailTemplate) => {
    setEditing(t);
    setBodyMode("visual");
    setForm({ subject: t.subject, heading: t.heading, body_html: t.body_html, enabled: t.enabled });
  };

  const insertVar = (v: string) => {
    const token = `{{${v}}}`;
    // Visual mode: drop the token at the caret inside the rich-text editor.
    if (bodyMode === "visual" && editorRef.current) {
      editorRef.current.chain().focus().insertContent(token).run();
      return;
    }
    const el = bodyRef.current;
    if (!el) { setForm((f) => ({ ...f, body_html: f.body_html + token })); return; }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = form.body_html.slice(0, start) + token + form.body_html.slice(end);
    setForm((f) => ({ ...f, body_html: next }));
    // Restore focus + caret after the inserted token.
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + token.length;
    });
  };

  const save = async () => {
    if (!editing) return;
    if (!form.subject.trim() || !form.heading.trim() || !form.body_html.trim()) {
      toast.error("Subject, heading and body are all required.");
      return;
    }
    setSaving(true);
    const { error } = await (supabase.from("email_templates" as any) as any)
      .update({
        subject: form.subject,
        heading: form.heading,
        body_html: form.body_html,
        enabled: form.enabled,
        updated_by: user?.id ?? null,
      })
      .eq("id", editing.id);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Email template saved");
    setEditing(null);
    load();
  };

  const previewHtml = editing ? buildPreview(form, editing.category) : "";

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center">
          <Mail className="h-5 w-5 text-muted-foreground" />
        </div>
        <div>
          <h3 className="font-heading text-lg font-medium text-foreground">Client Emails</h3>
          <p className="font-body text-sm text-muted-foreground">
            Edit the automatic confirmation emails sent to clients. Changes take effect immediately.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
      ) : (
        grouped.map(({ category, items }) => (
          <div key={category}>
            <h4 className="font-heading text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
              {CATEGORY_LABEL[category] ?? category}
            </h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {items.map((t) => (
                <div key={t.id} className="bg-card rounded-2xl border border-border p-4 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-body font-medium text-foreground">{t.label}</p>
                    {t.enabled ? (
                      <Badge variant="secondary" className="shrink-0">On</Badge>
                    ) : (
                      <Badge variant="outline" className="shrink-0 text-muted-foreground">Off</Badge>
                    )}
                  </div>
                  {t.description && <p className="font-body text-xs text-muted-foreground">{t.description}</p>}
                  <p className="font-body text-xs text-muted-foreground truncate">
                    <span className="font-semibold">Subject:</span> {t.subject}
                  </p>
                  <div className="mt-1">
                    <Button size="sm" variant="outline" onClick={() => openEdit(t)}>
                      <Pencil className="h-3.5 w-3.5 mr-1.5" /> Edit
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.label}</DialogTitle>
            <DialogDescription>
              {editing?.description} Use the variables below — they're filled in automatically when the email is sent.
            </DialogDescription>
          </DialogHeader>

          {editing && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Editor */}
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-lg border border-border p-3">
                  <div>
                    <Label className="font-body">Send this email</Label>
                    <p className="text-xs text-muted-foreground">Turn off to stop sending it entirely.</p>
                  </div>
                  <Switch checked={form.enabled} onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))} />
                </div>

                <div className="space-y-1.5">
                  <Label className="font-body">Subject line</Label>
                  <Input value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} />
                </div>

                <div className="space-y-1.5">
                  <Label className="font-body">Heading (top banner)</Label>
                  <Input value={form.heading} onChange={(e) => setForm((f) => ({ ...f, heading: e.target.value }))} />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="font-body">Body</Label>
                    <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
                      {(["visual", "html"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setBodyMode(m)}
                          className={cn(
                            "px-2.5 py-1 rounded text-xs font-body font-medium transition-colors",
                            bodyMode === m ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {m === "visual" ? "Visual" : "HTML"}
                        </button>
                      ))}
                    </div>
                  </div>
                  {bodyMode === "visual" ? (
                    <RichTextEditor
                      value={form.body_html}
                      onChange={(html) => setForm((f) => ({ ...f, body_html: html }))}
                      onEditorReady={(ed) => { editorRef.current = ed; }}
                      placeholder="Write the email text…"
                    />
                  ) : (
                    <Textarea
                      ref={bodyRef}
                      value={form.body_html}
                      onChange={(e) => setForm((f) => ({ ...f, body_html: e.target.value }))}
                      className="font-mono text-xs min-h-[220px]"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="font-body text-xs text-muted-foreground">Insert a variable</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {(TEMPLATE_VARS[editing.template_key] ?? CATEGORY_VARS[editing.category] ?? []).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => insertVar(v)}
                        className="px-2 py-1 rounded-md bg-muted text-xs font-mono text-foreground hover:bg-muted/70 transition-colors"
                        title={`Insert {{${v}}}`}
                      >
                        {`{{${v}}}`}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    <span className="font-mono">{`{{details}}`}</span> and <span className="font-mono">{`{{button}}`}</span> expand
                    to the booking details table and the action button automatically.
                    {(editing.category === "treatment" || editing.category === "class" || editing.category === "cancellation") && (
                      <> <span className="font-mono">{`{{policy}}`}</span> is the cancellation policy
                      {editing.category === "treatment" ? " with the Cancel my appointment link" : ""} — it is
                      added at the end of the email if you do not place it yourself.</>
                    )}
                  </p>
                </div>
              </div>

              {/* Live preview */}
              <div className="space-y-1.5">
                <Label className="font-body flex items-center gap-1.5"><Eye className="h-3.5 w-3.5" /> Live preview (sample data)</Label>
                <iframe
                  title="Email preview"
                  className="w-full h-[520px] rounded-lg border border-border bg-white"
                  srcDoc={previewHtml}
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
