// Felles skjema-mal: ett ark for all innfylling av data. På telefon glir arket opp nedenfra, på store skjermer
// står det midt på siden. Alle skjemaer ser og oppfører seg likt: tittel, felt, én hovedknapp (Lagre) og Avbryt.
// Forslag fra systemet fylles inn på forhånd og kan endres, og feltet sier hvor forslaget kommer fra (`Forslag`).
import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { Ikon } from "./ikoner";
import { ErrorText, PrimaryButton, SecondaryButton } from "./ui";

export function Skjemaark({
  apen,
  onLukk,
  tittel,
  beskrivelse,
  lagreTekst = "Lagre",
  ventetekst = "Lagrer …",
  onLagre,
  kanLagre = true,
  pending = false,
  feil,
  utenKnapper = false,
  children,
}: {
  apen: boolean;
  onLukk: () => void;
  tittel: string;
  /** Én linje under tittelen, for eksempel hva som forhåndsutfylles. */
  beskrivelse?: ReactNode;
  lagreTekst?: string;
  /** Teksten på knappen mens det jobbes. */
  ventetekst?: string;
  onLagre: () => void;
  kanLagre?: boolean;
  pending?: boolean;
  feil?: string | null;
  /** Skjuler Lagre og Avbryt, for et steg der et trykk på en rad går rett videre. */
  utenKnapper?: boolean;
  children: ReactNode;
}) {
  const ark = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!apen) return;
    const tast = (e: KeyboardEvent) => e.key === "Escape" && onLukk();
    window.addEventListener("keydown", tast);
    // Markøren står i første felt som ikke er forhåndsutfylt, ellers i det første.
    const felt = [...(ark.current?.querySelectorAll<HTMLInputElement>("input:not([type=hidden]),textarea,select") ?? [])];
    (felt.find((f) => !f.value) ?? felt[0])?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", tast);
      document.body.style.overflow = overflow;
    };
  }, [apen, onLukk]);
  if (!apen) return null;

  function send(e: FormEvent) {
    e.preventDefault();
    if (kanLagre && !pending) onLagre();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onLukk}>
      <div
        ref={ark}
        role="dialog"
        aria-modal="true"
        aria-labelledby="skjemaark-tittel"
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-card bg-bg sm:rounded-card"
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={send} className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-3 px-5 pt-5">
            <div className="min-w-0">
              <h2 id="skjemaark-tittel" className="text-xl font-semibold break-words">
                {tittel}
              </h2>
              {beskrivelse && <p className="mt-1 text-sm text-muted">{beskrivelse}</p>}
            </div>
            <button type="button" aria-label="Lukk" onClick={onLukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
              <Ikon navn="fjern" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
          {!utenKnapper && (
            <div className="space-y-3 border-t border-line px-5 pt-4 pb-[max(env(safe-area-inset-bottom),20px)]">
              <ErrorText>{feil}</ErrorText>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <SecondaryButton className="h-14" onClick={onLukk}>
                  Avbryt
                </SecondaryButton>
                <PrimaryButton type="submit" className="sm:w-auto sm:px-8" disabled={!kanLagre || pending}>
                  {pending ? ventetekst : lagreTekst}
                </PrimaryButton>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

/** Liten merkelapp under et felt som er fylt ut på forhånd: «Foreslått: sist avlest». Feltet kan alltid endres. */
export function Forslag({ children }: { children: ReactNode }) {
  return <p className="-mt-3 text-xs text-muted">Foreslått: {children}</p>;
}
