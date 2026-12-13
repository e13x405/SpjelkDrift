// Egen bekreftelsesdialog i stedet for nettleserens confirm(), så den ser ut som resten av appen.
// Bruk: `if (await bekreft({ tekst: "Slette øvelsen?", ja: "Slett" })) slett.mutate()`.
import { useEffect, useSyncExternalStore } from "react";
import { SecondaryButton } from "../ui";

interface Sporsmal {
  tekst: string;
  detalj?: string;
  ja?: string;
  farlig?: boolean;
  svar: (ok: boolean) => void;
}

let aktiv: Sporsmal | null = null;
const lyttere = new Set<() => void>();
const varsle = () => lyttere.forEach((l) => l());

export function bekreft(s: Omit<Sporsmal, "svar">): Promise<boolean> {
  aktiv?.svar(false);
  return new Promise((svar) => {
    aktiv = { farlig: true, ...s, svar };
    varsle();
  });
}

function lukk(ok: boolean) {
  const s = aktiv;
  aktiv = null;
  varsle();
  s?.svar(ok);
}

const abonner = (l: () => void) => {
  lyttere.add(l);
  return () => lyttere.delete(l);
};

export function Bekreftelser() {
  const s = useSyncExternalStore(abonner, () => aktiv);
  useEffect(() => {
    if (!s) return;
    const tast = (e: KeyboardEvent) => e.key === "Escape" && lukk(false);
    window.addEventListener("keydown", tast);
    return () => window.removeEventListener("keydown", tast);
  }, [s]);
  if (!s) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => lukk(false)}>
      <div
        role="alertdialog"
        aria-labelledby="bekreft-tekst"
        className="w-full max-w-sm space-y-4 rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="bekreft-tekst" className="text-lg font-bold">
          {s.tekst}
        </h2>
        {s.detalj && <p className="text-muted">{s.detalj}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton autoFocus onClick={() => lukk(false)}>
            Avbryt
          </SecondaryButton>
          <button
            type="button"
            onClick={() => lukk(true)}
            className={
              "inline-flex min-h-12 items-center rounded-control px-4 font-semibold " +
              (s.farlig ? "text-crit hover:bg-crit-bg" : "text-link hover:bg-raised")
            }
          >
            {s.ja ?? "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
