// Warnings that stop a membership / pass from being used for the wrong person
// (Dec 7: a pass created with another customer's email was booked for him,
// and its real owner could no longer be added to that class).

export interface PassOwner {
  guest_name: string | null;
  guest_email: string | null;
  code: string | null;
  name_snapshot: string | null;
}

const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();

const passLabel = (p: Pick<PassOwner, "name_snapshot" | "code">) =>
  [p.name_snapshot || "Membresía", p.code].filter(Boolean).join(" · ");

/** Adding someone through a pass whose owner is another person → the question to ask, else null. */
export function passOwnerWarning(owner: PassOwner | null, attendee: { name: string; email: string }): string | null {
  if (!owner) return null;
  const ownerName = owner.guest_name?.trim() ?? "";
  const ownerEmail = owner.guest_email?.trim() ?? "";
  const nameDiffers = !!ownerName && !!attendee.name.trim() && norm(ownerName) !== norm(attendee.name);
  const emailDiffers = !!ownerEmail && !!attendee.email.trim() && norm(ownerEmail) !== norm(attendee.email);
  if (!nameDiffers && !emailDiffers) return null;
  const who = [ownerName, ownerEmail && `(${ownerEmail})`].filter(Boolean).join(" ");
  const them = [attendee.name.trim(), attendee.email.trim() && `(${attendee.email.trim()})`].filter(Boolean).join(" ");
  return (
    `⚠️ Esta membresía (${passLabel(owner)}) es de ${who}.\n\n` +
    `Vas a agregar a ${them} con ella. Si es otra persona, cancela y usa la membresía de esa persona.\n\n` +
    `¿Usar de todas formas la membresía de ${ownerName || ownerEmail}?`
  );
}

/** New Order for an email that already has a membership / pass in use → the question to ask, else null. */
export function duplicateOrderWarning(existing: PassOwner[], email: string): string | null {
  if (!existing.length) return null;
  const list = existing
    .map((p) => `• ${passLabel(p)}${p.guest_name ? ` — ${p.guest_name}` : ""}`)
    .join("\n");
  return (
    `⚠️ El correo ${email.trim()} ya tiene:\n${list}\n\n` +
    `Si esta orden es para otra persona, cancela y escribe el correo de ESA persona ` +
    `(cada membresía se busca por su correo).\n\n¿Crear otra de todas formas?`
  );
}

/** "Already booked into this class" → who used the pass, so the staff can fix it. */
export function passAlreadyUsedMessage(usedBy: string | null): string {
  return usedBy
    ? `Esta membresía ya se usó en esta clase para ${usedBy}. Si esa reserva era de otra persona, edítala o quítala y vuelve a intentar.`
    : "Esta membresía ya se usó en esta clase.";
}

/** Escapes % and _ so an email can be matched exactly with ilike. */
export const ilikeExact = (s: string) => s.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
