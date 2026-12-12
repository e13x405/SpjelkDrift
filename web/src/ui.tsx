// Små byggeklosser. Holdt bevisst nakne til designet er ferdig: alt styres av tokens.
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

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
      <span className="mb-1 block text-sm text-muted">{label}</span>
      <input
        {...input}
        className="h-12 w-full rounded-control border border-line bg-surface px-4 text-text outline-none focus:border-link"
      />
    </label>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-card border border-line bg-surface p-5">{children}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p className="rounded-control bg-crit-bg px-4 py-3 text-sm text-crit">{children}</p> : null;
}
