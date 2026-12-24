// Ett bilde i stor visning, i et vindu over siden: hva det gjelder øverst, bildet, og småbildene nederst.
// Flere bilder blas med pilene (på skjermen eller tastaturet) eller småbildene.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Ikon } from "./ikoner";
import { bildeQuery } from "./lib/kjerne";

export type Visning = {
  id: string;
  /** Hva bildet gjelder. */
  tittel?: string;
  /** Én linje under: sted, tid og hvem. */
  detalj?: string;
};

const knapp = "grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised";
const pil = "absolute top-1/2 grid size-14 -translate-y-1/2 place-items-center rounded-full bg-action text-on-action";

export function Bildevindu({ bilder, start, lukk }: { bilder: Visning[]; start: string; lukk: () => void }) {
  const vindu = useRef<HTMLDialogElement>(null);
  const [valgt, setValgt] = useState(() => Math.max(0, bilder.findIndex((b) => b.id === start)));
  // Listen kan bli kortere mens vinduet står åpent.
  const i = Math.min(valgt, bilder.length - 1);
  const bilde = bilder[i];
  const flere = bilder.length > 1;
  const bla = (steg: number) => setValgt((i + steg + bilder.length) % bilder.length);

  useEffect(() => {
    vindu.current?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={vindu}
      aria-label={bilde.tittel ?? "Bilde"}
      onClose={lukk}
      // Trykk og taster skal ikke nå raden eller skjemaet bildet ligger i.
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) lukk();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (!flere) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          bla(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
      className="m-auto max-h-[calc(100dvh-1.5rem)] w-[min(calc(100vw-1.5rem),60rem)] max-w-none overflow-y-auto rounded-card bg-bg p-0 text-left text-base font-normal text-text backdrop:bg-black/70"
    >
      <div className="flex items-center gap-3 py-3 pr-2 pl-4">
        <img src="/favicon.svg" alt="" className="size-10 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold">{bilde.tittel ?? "Bilde"}</h2>
          {bilde.detalj && <p className="text-sm text-muted">{bilde.detalj}</p>}
        </div>
        {flere && (
          <span className="tall shrink-0 rounded-full bg-accent-bg px-3 py-1 text-sm font-semibold text-link" aria-live="polite">
            {i + 1} av {bilder.length}
          </span>
        )}
        <button type="button" aria-label="Lukk" onClick={lukk} className={knapp}>
          <Ikon navn="fjern" />
        </button>
      </div>
      <div className="relative mx-3 h-[min(68dvh,42rem)] overflow-hidden rounded-card bg-raised">
        <Stort key={bilde.id} id={bilde.id} alt={bilde.tittel ?? ""} />
        {flere && (
          <>
            <button type="button" aria-label="Forrige bilde" onClick={() => bla(-1)} className={pil + " left-3"}>
              <Ikon navn="forrige" />
            </button>
            <button type="button" aria-label="Neste bilde" onClick={() => bla(1)} className={pil + " right-3"}>
              <Ikon navn="neste" />
            </button>
          </>
        )}
      </div>
      {flere ? (
        <ul className="flex justify-center-safe gap-2 overflow-x-auto p-3">
          {bilder.map((b, n) => (
            <li key={b.id} className="shrink-0">
              <Smaabilde id={b.id} valgt={n === i} navn={`Bilde ${n + 1}${b.tittel ? `: ${b.tittel}` : ""}`} velg={() => setValgt(n)} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="h-3" />
      )}
    </dialog>
  );
}

function Stort({ id, alt }: { id: string; alt: string }) {
  const url = useQuery(bildeQuery(id));
  return url.data ? (
    <img src={url.data} alt={alt} className="size-full object-contain" />
  ) : (
    <p className="grid size-full place-items-center text-sm text-muted">{url.error ? url.error.message : "Henter bildet …"}</p>
  );
}

function Smaabilde({ id, valgt, navn, velg }: { id: string; valgt: boolean; navn: string; velg: () => void }) {
  const url = useQuery(bildeQuery(id));
  const meg = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (valgt) meg.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [valgt]);
  return (
    <button
      ref={meg}
      type="button"
      aria-label={navn}
      aria-current={valgt || undefined}
      onClick={velg}
      className={"block h-16 w-24 overflow-hidden rounded-control border-[3px] bg-raised " + (valgt ? "border-action" : "border-transparent opacity-60 hover:opacity-100")}
    >
      {url.data && <img src={url.data} alt="" className="size-full object-cover" />}
    </button>
  );
}
