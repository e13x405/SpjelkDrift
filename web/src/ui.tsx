// Små byggeklosser i en lys, myk stil: hvite kort med myk skygge, små etiketter, alt styres av tokens.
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

export function Field({ label, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm text-muted">{label}</span>
      <input
        {...input}
        className="h-12 w-full rounded-control border border-line bg-surface px-4 text-text outline-none placeholder:text-muted focus:border-link"
      />
    </label>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-card bg-surface shadow-card p-6">{children}</div>;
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
        "inline-flex h-12 items-center justify-center gap-2 rounded-control border border-line bg-surface px-5 font-medium text-text hover:bg-raised disabled:opacity-50 " +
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
        className="w-full rounded-control border border-line bg-surface px-4 py-3 text-text outline-none placeholder:text-muted focus:border-link"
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
      <div className="h-1.5 bg-link" style={{ width: `${Math.round(verdi * 100)}%` }} />
    </div>
  );
}

/** Grå plassholderrader mens en liste lastes. `ramme={false}` når lista alt står i et kort. */
export function Laster({ rader = 3, ramme = true }: { rader?: number; ramme?: boolean }) {
  return (
    <div role="status" aria-label="Laster" className={ramme ? "divide-y divide-line overflow-hidden rounded-card bg-surface shadow-card" : "divide-y divide-line"}>
      {Array.from({ length: rader }, (_, i) => (
        <div key={i} className="space-y-2 px-4 py-3.5 motion-safe:animate-pulse">
          <div className="h-4 rounded bg-raised" style={{ width: `${55 - i * 8}%` }} />
          <div className="h-3 rounded bg-raised" style={{ width: `${35 + i * 6}%` }} />
        </div>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-1 py-6 text-center text-muted">{children}</p>;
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
          "relative block h-7 w-12 rounded-full " + (checked ? "bg-link" : "bg-muted/40")
        }
      >
        <span
          className={
            "absolute top-[3px] left-[3px] block size-[22px] rounded-full bg-surface " + (checked ? "translate-x-5" : "")
          }
        />
      </span>
    </button>
  );
}
