// Små byggeklosser. Rolig og nesten svart-hvitt: flater uten kanter, små etiketter, alt styres av tokens.
import { Ikon, type IkonNavn } from "./ikoner";
import { useLayoutEffect, useState } from "react";
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";

export function PrimaryButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={
        "h-14 w-full rounded-control bg-action px-5 font-semibold text-on-action disabled:opacity-50 " +
        (props.className ?? "")
      }
    />
  );
}

export function Field({ label, className = "", ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm text-muted">{label}</span>
      <input
        {...input}
        className={"h-12 w-full rounded-control border border-line bg-bg px-4 text-text outline-none placeholder:text-muted focus:border-text " + className}
      />
    </label>
  );
}

/** Passordfelt med «Vis», så man kan sjekke det man skrev. */
export function PassordFelt(props: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const [vis, setVis] = useState(false);
  return (
    <div className="relative">
      <Field {...props} type={vis ? "text" : "password"} className="pr-18" />
      <button
        type="button"
        onClick={() => setVis(!vis)}
        aria-pressed={vis}
        aria-label={vis ? "Skjul passordet" : "Vis passordet"}
        className="absolute right-1 bottom-1 h-10 rounded-control px-3 text-sm font-medium text-link hover:bg-raised"
      >
        {vis ? "Skjul" : "Vis"}
      </button>
    </div>
  );
}

/** Et telefonnummer man kan trykke på for å ringe. */
export function Telefon({ nr }: { nr: string }) {
  return (
    <a className="tall text-link hover:underline" href={`tel:${nr.replace(/[^\d+]/g, "")}`}>
      {nr}
    </a>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-card bg-surface p-6">{children}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p className="rounded-control bg-crit-bg px-4 py-3 text-sm text-crit">{children}</p> : null;
}

export function SecondaryButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={
        "inline-flex h-12 items-center justify-center gap-2 rounded-control border border-line bg-bg px-5 font-medium text-text hover:bg-raised disabled:opacity-50 " +
        (props.className ?? "")
      }
    />
  );
}

/** Lenkeaktig knapp i lenkeblått, for mindre handlinger. */
export function TextButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={
        "inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-medium text-link hover:bg-raised disabled:opacity-50 " +
        (props.className ?? "")
      }
    />
  );
}

export function TextArea({ label, ...area }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm text-muted">{label}</span>
      <textarea
        rows={3}
        {...area}
        className="w-full rounded-control border border-line bg-bg px-4 py-3 text-text outline-none placeholder:text-muted focus:border-text"
      />
    </label>
  );
}

export function PageHeader({ over, title, children }: { over?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        {over && <div className="text-sm text-muted">{over}</div>}
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
    </div>
  );
}

type Tone = "info" | "ok" | "warn" | "crit" | "neutral";
// Status vises som en liten prikk og tekst, ikke som fargede piller.
const prikker: Record<Tone, string> = {
  info: "bg-link",
  ok: "bg-ok",
  warn: "bg-warn",
  crit: "bg-crit",
  neutral: "bg-muted",
};
const tekster: Record<Tone, string> = {
  info: "text-text",
  ok: "text-text",
  warn: "text-text",
  crit: "text-crit",
  neutral: "text-muted",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={"inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium " + tekster[tone]}>
      <span aria-hidden className={"size-1.5 shrink-0 rounded-full " + prikker[tone]} />
      {children}
    </span>
  );
}

export function Progress({ verdi }: { verdi: number }) {
  return (
    <div className="h-1.5 w-30 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={Math.round(verdi * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-1.5 bg-text" style={{ width: `${Math.round(verdi * 100)}%` }} />
    </div>
  );
}

/** Grå plassholderrader mens en liste lastes. `ramme={false}` når lista alt står i et kort. */
let omrissVises = 0;

/**
 * Plassholderrader mens data hentes. De holder plassen med en gang, men synes først når det tar merkbar tid,
 * så en rask side ikke blinker.
 */
export function Laster({ rader = 3, ramme = true, utenPause = false }: { rader?: number; ramme?: boolean; utenPause?: boolean }) {
  // Sto omrisset av siden der allerede, fortsetter radene uten ny pause.
  const [straks] = useState(() => utenPause || omrissVises > 0);
  return (
    <div role="status" aria-label="Laster" className={(straks ? "" : "vis-sent ") + (ramme ? "divide-y divide-line overflow-hidden rounded-card bg-surface" : "divide-y divide-line")}>
      {Array.from({ length: rader }, (_, i) => (
        <div key={i} className="space-y-2 px-4 py-3.5 motion-safe:animate-pulse">
          <div className="h-4 rounded bg-raised" style={{ width: `${55 - i * 8}%` }} />
          <div className="h-3 rounded bg-raised" style={{ width: `${35 + i * 6}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Omriss av en side som ikke er lastet ennå. Ruteren viser det bare når det tar tid (se createAppRouter). */
export function SideOmriss() {
  useLayoutEffect(() => {
    omrissVises++;
    return () => {
      omrissVises--;
    };
  }, []);
  return (
    <div className="max-w-4xl space-y-5">
      <div aria-hidden className="flex h-14 items-center">
        <div className="h-7 w-48 rounded bg-raised motion-safe:animate-pulse" />
      </div>
      <Laster rader={5} utenPause />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-1 py-6 text-center text-muted">{children}</p>;
}

/**
 * Tom liste som forklarer hva siden er til og har én knapp for å komme i gang.
 * `handling` er den ene hovedhandlingen (vanligvis en lenke eller PrimaryButton); `ekstra` er en rolig sekundærhandling.
 */
export function Tom({ ikon, tittel, children, handling, ekstra }: { ikon: IkonNavn; tittel: string; children?: ReactNode; handling?: ReactNode; ekstra?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-card bg-surface px-6 py-10 text-center">
      <span aria-hidden className="grid size-14 place-items-center rounded-card bg-raised text-muted">
        <Ikon navn={ikon} className="size-7" />
      </span>
      <h2 className="text-lg font-semibold">{tittel}</h2>
      {children && <p className="max-w-md text-muted">{children}</p>}
      {handling && <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">{handling}</div>}
      {ekstra && <div className="flex flex-wrap items-center justify-center gap-2">{ekstra}</div>}
    </div>
  );
}

/** Hovedknapp som lenke (samme utseende som PrimaryButton, men ikke full bredde). */
export const hovedKnappKlasse = "inline-flex h-14 items-center justify-center gap-2 rounded-control bg-action px-6 font-semibold text-on-action";

/** Noe som er brettet sammen til man trenger det. Pila viser at raden kan åpnes. */
export function Utvid({ tittel, open, className = "", children }: { tittel: ReactNode; open?: boolean; className?: string; children: ReactNode }) {
  return (
    <details className={"group " + className} open={open}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 font-medium">{tittel}</span>
        <Ikon navn="ned" className="shrink-0 text-muted group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

/** Av/på-bryter. Trykkflaten er 48 px høy selv om selve bryteren er mindre. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (verdi: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="grid h-12 w-16 shrink-0 place-items-center disabled:opacity-50"
    >
      <span
        className={
          "relative block h-7 w-12 rounded-full " + (checked ? "bg-text" : "bg-muted/40")
        }
      >
        <span
          className={
            "absolute top-[3px] left-[3px] block size-[22px] rounded-full bg-bg " + (checked ? "translate-x-5" : "")
          }
        />
      </span>
    </button>
  );
}

/**
 * Felles grunnlag for bredde: kort som fyller raden og brytes etter skjermen. Ett kort på smal telefon, to på
 * nettbrett, tre til fem på store skjermer. Bruk den i stedet for faste maks-bredder på sidene.
 * `min` er smaleste kort (standard 20 rem).
 */
export function Rutenett({ children, min = "20rem", className = "" }: { children: ReactNode; min?: string; className?: string }) {
  return (
    <div className={"grid items-start gap-4 " + className} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${min}), 1fr))` }}>
      {children}
    </div>
  );
}

/** Hovedinnhold med en smal kolonne ved siden av (hjelp, status, siste hendelser). Under xl står kolonnen under. */
export function MedSidekolonne({ children, side }: { children: ReactNode; side: ReactNode }) {
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0 space-y-5">{children}</div>
      <aside className="min-w-0 space-y-5">{side}</aside>
    </div>
  );
}
