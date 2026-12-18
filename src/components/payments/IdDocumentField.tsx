import { BadgeCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  idDocumentProblem, localApplies, missingId, normalizeCrCedula, type IdDocument, type IdDocumentType,
} from "@/lib/localDiscount";

/** Said plainly above the pay button: what is missing from the ID. */
export function MissingIdNotice({ doc, couponApplied = false }: { doc: IdDocument; couponApplied?: boolean }) {
  const missing = missingId(doc, couponApplied);
  if (!missing.length) return null;
  return (
    <div role="alert" className="mb-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 font-body text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
      To continue, please add: <strong>{missing.join(", ")}</strong>.
    </div>
  );
}

/**
 * The student's ID: a Costa Rican cédula or a passport / other ID. Required —
 * except with a coupon applied (`optional`): then it may be left empty.
 *
 * Which one it is, the student says — a US passport has 9 digits too, so the
 * number alone cannot tell. With a local discount on, a Quepos local's
 * cédula (it starts with 6) shows "Local discount applied" at once; any other
 * cédula says the discount is only for Quepos locals, and the price stays.
 */
export function IdDocumentField({
  value, onChange, localPct = 0, teacherFirst, idPrefix = "id-doc", className, showMissing = false, optional = false,
}: {
  value: IdDocument;
  onChange: (doc: IdDocument) => void;
  /** Her local discount (percent); 0 when she has none. */
  localPct?: number;
  teacherFirst?: string | null;
  idPrefix?: string;
  className?: string;
  /** The student tried to continue: an empty ID turns red and says what to do. */
  showMissing?: boolean;
  /** A coupon is applied: the ID is not needed (a cédula would give the local discount instead). */
  optional?: boolean;
}) {
  const { t } = useTranslation();
  const kinds: { value: IdDocumentType; label: string }[] = [
    { value: "cr_cedula", label: t("idDocument.crCedula", { defaultValue: "Costa Rican cédula" }) },
    { value: "other", label: t("idDocument.other", { defaultValue: "Passport or other ID" }) },
  ];
  const problem = idDocumentProblem(value);
  const local = localApplies(value, localPct);
  const cedula = value.type === "cr_cedula";
  // A whole cédula that is not a Quepos local's (it does not start with 6).
  const notLocal = cedula && localPct > 0 && !local && normalizeCrCedula(value.number) != null;
  const noType = showMissing && !optional && !value.type;
  const noNumber = showMissing && !optional && !!value.type && !value.number.trim();
  return (
    <div className={cn("space-y-2", className)}>
      <p id={`${idPrefix}-label`} className="font-body text-xs font-medium text-muted-foreground">
        {optional
          ? t("idDocument.labelOptional", { defaultValue: "Your ID (optional with your coupon)" })
          : t("idDocument.label", { defaultValue: "Your ID *" })}
      </p>
      {optional && localPct > 0 && (
        <p className="font-body text-[11px] text-muted-foreground">
          {t("idDocument.optionalWhy", {
            pct: localPct,
            defaultValue: "Not needed with your coupon. A Quepos local's cédula (starting with 6) gives the {{pct}}% local discount instead of the coupon — the two don't add up.",
          })}
        </p>
      )}
      <div role="radiogroup" aria-labelledby={`${idPrefix}-label`} className="grid grid-cols-2 gap-2">
        {kinds.map((k) => {
          const on = value.type === k.value;
          return (
            <button
              key={k.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange({ ...value, type: k.value })}
              className={cn(
                "min-h-10 rounded-full border px-3 py-2 font-body text-xs font-medium leading-tight transition-colors",
                on ? "border-primary bg-primary text-primary-foreground"
                  : noType ? "border-destructive bg-background text-foreground"
                  : "border-border bg-background text-foreground hover:border-primary/50",
              )}
            >
              {k.label}
            </button>
          );
        })}
      </div>
      {value.type && (
        <Input
          id={`${idPrefix}-number`}
          aria-label={cedula
            ? t("idDocument.cedulaNumber", { defaultValue: "Cédula number" })
            : t("idDocument.otherNumber", { defaultValue: "Passport or ID number" })}
          placeholder={cedula
            ? optional
              ? t("idDocument.cedulaPlaceholderOptional", { defaultValue: "Cédula number (e.g. 6-0234-0567)" })
              : t("idDocument.cedulaPlaceholder", { defaultValue: "Cédula number * (e.g. 6-0234-0567)" })
            : optional
              ? t("idDocument.otherPlaceholderOptional", { defaultValue: "Passport or ID number" })
              : t("idDocument.otherPlaceholder", { defaultValue: "Passport or ID number *" })}
          value={value.number}
          inputMode={cedula ? "numeric" : "text"}
          autoComplete="off"
          maxLength={30}
          onChange={(e) => onChange({ ...value, number: e.target.value })}
          aria-invalid={!!problem}
          className={cn((problem || noNumber) && "border-destructive")}
        />
      )}
      {(noType || noNumber) && (
        <p className="font-body text-[11px] text-destructive">
          {noType
            ? t("idDocument.chooseType", { defaultValue: "Choose Costa Rican cédula or Passport / other ID." })
            : t("idDocument.typeNumber", { defaultValue: "Please type the number." })}
        </p>
      )}
      {problem && (
        <p className="font-body text-[11px] text-destructive">
          {problem === "cedula"
            ? t("idDocument.cedulaProblem", { defaultValue: "A Costa Rican cédula has 9 digits, e.g. 6-0234-0567." })
            : t("idDocument.otherProblem", { defaultValue: "Please type the passport or ID number (letters and digits)." })}
        </p>
      )}
      {cedula && localPct > 0 && !local && (
        <p className="font-body text-[11px] text-muted-foreground" role={notLocal ? "status" : undefined}>
          {notLocal
            ? t("idDocument.notLocal", { pct: localPct, defaultValue: "The {{pct}}% local discount is only for Quepos locals (cédula starting with 6) — your price stays the same." })
            : t("idDocument.localRule", { pct: localPct, defaultValue: "{{pct}}% local discount for Quepos locals — cédula starting with 6." })}
        </p>
      )}
      {local && (
        <div className="flex items-start gap-2 rounded-xl bg-spa-sage/10 px-3 py-2" role="status">
          <BadgeCheck className="h-4 w-4 shrink-0 text-spa-sage mt-0.5" />
          <p className="font-body text-xs text-foreground">
            <strong>{t("idDocument.localApplied", { pct: localPct, defaultValue: "Local discount applied — {{pct}}% off" })}</strong>{" "}
            {t("idDocument.localAppliedWhy", { defaultValue: "for being a Quepos local (cédula starting with 6)." })}{" "}
            {t("idDocument.bringIt", {
              name: teacherFirst || t("idDocument.yourTeacher", { defaultValue: "your teacher" }),
              defaultValue: "Bring it with you: {{name}} may ask to see it in class.",
            })}
          </p>
        </div>
      )}
    </div>
  );
}
