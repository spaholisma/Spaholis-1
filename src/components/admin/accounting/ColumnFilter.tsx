import { useMemo, useState } from "react";
import { ArrowDownAZ, ArrowUpAZ, ChevronDown, Filter, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { normName, parseNumber } from "@/lib/accounting";
import { type ColumnFilter, FILTER_COLUMNS, type FilterColumn, type FilterOption, isFilterActive } from "@/lib/accountingFilters";

// A column title of the Contabilidad sheet that opens its filter, like the
// little arrows of Excel's headers: sort, search, tick what to see.

export interface ColumnFilterProps {
  col: FilterColumn;
  title: string;
  align?: "left" | "right" | "center";
  filter: ColumnFilter | undefined;
  sort: "asc" | "desc" | null;
  /** The column's values in the rows the other filters leave (asked when opened). */
  getOptions: () => FilterOption[];
  onFilter: (f: ColumnFilter | null) => void;
  onSort: (dir: "asc" | "desc" | null) => void;
}

export function ColumnFilterHeader(props: ColumnFilterProps) {
  const { title, align = "left", filter, sort, col } = props;
  const [open, setOpen] = useState(false);
  const active = isFilterActive(filter);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Filtrar ${FILTER_COLUMNS[col].label}${active ? " (con filtro)" : ""}`}
          className={cn(
            "group flex w-full items-center gap-1 rounded px-2 py-2 uppercase tracking-wider font-semibold hover:bg-foreground/5 hover:text-foreground",
            align === "right" && "justify-end", align === "center" && "justify-center",
            (active || open) && "text-foreground",
          )}
        >
          {title}
          {sort && (sort === "asc" ? <ArrowDownAZ className="h-3 w-3 shrink-0 text-foreground" /> : <ArrowUpAZ className="h-3 w-3 shrink-0 text-foreground" />)}
          <span className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
            active ? "border-foreground bg-foreground text-background" : "border-border bg-background/70 group-hover:border-foreground/40",
          )}>
            {active ? <Filter className="h-2.5 w-2.5" /> : <ChevronDown className="h-3 w-3" />}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align === "right" ? "end" : "start"}
        collisionPadding={8}
        className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2 p-3 font-body text-sm"
        style={{ maxHeight: "min(26rem, var(--radix-popover-content-available-height))" }}
        // On a phone, don't open the keyboard over the list by itself.
        onOpenAutoFocus={(e) => { if (window.matchMedia?.("(pointer: coarse)").matches) e.preventDefault(); }}
      >
        <FilterPanel {...props} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function FilterPanel({ col, filter, sort, getOptions, onFilter, onSort, close }: ColumnFilterProps & { close: () => void }) {
  const { kind, label } = FILTER_COLUMNS[col];
  // As it was when opened: nothing moves under the finger while choosing.
  const [options] = useState(getOptions);
  const initial = () => new Set(filter?.values ?? options.map((o) => o.key));
  const [checked, setChecked] = useState<Set<string>>(initial);
  const [touched, setTouched] = useState(false);
  const [q, setQ] = useState("");
  const [min, setMin] = useState(filter?.min == null ? "" : String(filter.min));
  const [max, setMax] = useState(filter?.max == null ? "" : String(filter.max));

  const matches = (text: string) => {
    const n = normName(text);
    return n ? options.filter((o) => normName(o.label).includes(n)) : options;
  };
  const shown = useMemo(() => matches(q), [options, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = shown.filter((o) => checked.has(o.key));
  const all = shown.length > 0 && picked.length === shown.length;

  // Searching ticks what it finds, so "write + Aplicar" is enough (as in Excel).
  const search = (text: string) => {
    setQ(text);
    setChecked(text.trim() ? new Set(matches(text).map((o) => o.key)) : initial());
    setTouched(!!text.trim());
  };
  const toggle = (key: string) => {
    setTouched(true);
    setChecked((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  };
  const toggleAll = () => {
    setTouched(true);
    setChecked((prev) => { const n = new Set(prev); for (const o of shown) { if (all) n.delete(o.key); else n.add(o.key); } return n; });
  };

  const bound = (s: string) => (kind === "date" ? s || null : parseNumber(s));
  const lo = bound(min), hi = bound(max);
  const badRange = lo != null && hi != null && lo > hi;

  const apply = (only?: string) => {
    const f: ColumnFilter = {};
    if (only != null) f.values = [only];
    else if (!touched) { if (filter?.values) f.values = filter.values; }
    else if (q.trim() || !all) f.values = picked.map((o) => o.key);
    if (kind !== "text") {
      if (lo != null) f.min = lo;
      if (hi != null) f.max = hi;
    }
    onFilter(isFilterActive(f) ? f : null);
    close();
  };
  const cannot = badRange || (touched && picked.length === 0);

  const sortText = kind === "number" ? ["Menor a mayor", "Mayor a menor"] : kind === "date" ? ["Más antigua primero", "Más reciente primero"] : ["Ordenar A → Z", "Ordenar Z → A"];
  const sortBtn = (dir: "asc" | "desc", text: string, Icon: typeof ArrowDownAZ) => (
    <button
      type="button"
      aria-pressed={sort === dir}
      onClick={() => { onSort(sort === dir ? null : dir); close(); }}
      className={cn("flex flex-1 items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs", sort === dir ? "border-primary bg-primary/10 font-semibold" : "border-border hover:bg-muted")}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" /> {text}
    </button>
  );

  return (
    <form className="contents" onSubmit={(e) => { e.preventDefault(); if (!cannot) apply(); }}>
      <p className="font-semibold text-foreground">{label}</p>
      <div className="flex gap-2">
        {sortBtn("asc", sortText[0], ArrowDownAZ)}
        {sortBtn("desc", sortText[1], ArrowUpAZ)}
      </div>

      {kind !== "text" && (
        <div className="grid grid-cols-2 gap-2">
          {([["Desde", min, setMin], ["Hasta", max, setMax]] as const).map(([name, v, setV]) => (
            <label key={name} className="min-w-0 text-xs text-muted-foreground">
              {name}
              <Input
                type={kind === "date" ? "date" : "text"} inputMode={kind === "date" ? undefined : "decimal"}
                value={v} onChange={(e) => setV(e.target.value)}
                className="mt-0.5 h-8 w-full min-w-0 px-2"
              />
            </label>
          ))}
          {badRange && <p className="col-span-2 text-xs text-amber-700">“Desde” no puede ser mayor que “Hasta”.</p>}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => search(e.target.value)} placeholder="Buscar…" aria-label={`Buscar en ${label}`} className="h-9 pl-8" />
      </div>

      <div className="min-h-[7rem] flex-1 overflow-y-auto overscroll-contain rounded-md border border-border">
        {shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">Nada con ese nombre.</p>
        ) : (
          <>
            <label className="sticky top-0 flex cursor-pointer items-center gap-2 border-b border-border bg-muted px-2 py-2 text-xs font-semibold">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={all} onChange={toggleAll}
                ref={(el) => { if (el) el.indeterminate = !all && picked.length > 0; }} />
              {q.trim() ? "Todo lo encontrado" : "Seleccionar todo"}
            </label>
            {shown.map((o) => (
              <div key={o.key} className="flex items-center gap-1 pr-1 hover:bg-muted/60">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 py-1.5">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={checked.has(o.key)} onChange={() => toggle(o.key)} />
                  <span className="min-w-0 break-words">{o.label}</span>
                  <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{o.count}</span>
                </label>
                <button type="button" onClick={() => apply(o.key)} disabled={badRange} aria-label={`Solo ${o.label}`} className="shrink-0 rounded px-1.5 py-1 text-xs font-medium text-foreground underline underline-offset-2 hover:bg-muted">
                  solo
                </button>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="flex justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={!isFilterActive(filter)} onClick={() => { onFilter(null); close(); }}>Quitar filtro</Button>
        <Button type="submit" size="sm" disabled={cannot}>Aplicar</Button>
      </div>
    </form>
  );
}
