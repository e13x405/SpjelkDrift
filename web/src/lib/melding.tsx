// Korte bekreftelser nederst på skjermen («Stedet er lagret»).
// Bruk `meta: { melding: "…" }` på en useMutation, eller kall `visMelding` direkte.
import { useSyncExternalStore } from "react";

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: { melding?: string | ((variabler: unknown) => string | null) };
  }
}

type Melding = { id: number; tekst: string };
let meldinger: Melding[] = [];
let neste = 1;
const lyttere = new Set<() => void>();
const varsle = () => lyttere.forEach((l) => l());

export function visMelding(tekst: string) {
  const id = neste++;
  meldinger = [...meldinger.filter((m) => m.tekst !== tekst), { id, tekst }].slice(-3);
  varsle();
  setTimeout(() => {
    meldinger = meldinger.filter((m) => m.id !== id);
    varsle();
  }, 2800);
}

const abonner = (l: () => void) => {
  lyttere.add(l);
  return () => lyttere.delete(l);
};

export function Meldinger() {
  const liste = useSyncExternalStore(abonner, () => meldinger);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
      {liste.map((m) => (
        <div key={m.id} role="status" className="rounded-control border border-line bg-raised px-4 py-3 font-semibold text-text">
          {m.tekst}
        </div>
      ))}
    </div>
  );
}
