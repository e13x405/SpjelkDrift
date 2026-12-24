// Ett bilde i stor visning, i et vindu over siden: bildet, hva vi vet om det, og hvor det er tatt.
// Flere bilder blas med pilene (på skjermen eller tastaturet) eller småbildene under.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ikon } from "./ikoner";
import { avgrensning, Kart } from "./kart/Kart";
import { Markor } from "./kart/Markor";
import { bildeQuery } from "./lib/kjerne";

export type Visning = {
  id: string;
  tittel?: string;
  /** Rader under «Sted», «Tatt» og så videre. Tomme verdier vises ikke. */
  fakta?: [string, string | null | undefined][];
  /** Hvor bildet er tatt. `forklaring` sier hvor sikkert punktet er. */
  punkt?: { lon: number; lat: number; forklaring: string };
  lenke?: ReactNode;
};

const knapp = "grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised";
const pil = "absolute top-1/2 grid size-14 -translate-y-1/2 place-items-center rounded-full bg-bg text-text hover:bg-raised";

export function Bildevindu({ bilder, start, lukk }: { bilder: Visning[]; start: string; lukk: () => void }) {
  const vindu = useRef<HTMLDialogElement>(null);
  const [valgt, setValgt] = useState(() => Math.max(0, bilder.findIndex((b) => b.id === start)));
  // Kartet kan ikke måle seg selv før vinduet er åpent.
  const [vist, setVist] = useState(false);
  // Listen kan bli kortere mens vinduet står åpent.
  const i = Math.min(valgt, bilder.length - 1);
  const bilde = bilder[i];
  const flere = bilder.length > 1;
  const bla = (steg: number) => setValgt((i + steg + bilder.length) % bilder.length);
  const harInfo = bilder.some((b) => b.fakta || b.punkt || b.lenke);

  useEffect(() => {
    vindu.current?.showModal();
    setVist(true);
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
        // I kartet flytter pilene kartet.
        if (!flere || (e.target as HTMLElement).closest(".maplibregl-map")) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          bla(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
      className={
        "m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-none overflow-y-auto rounded-card bg-bg p-0 text-left text-base font-normal text-text backdrop:bg-black/70 " +
        (harInfo ? "lg:w-[min(calc(100vw-3rem),76rem)]" : "lg:w-[min(calc(100vw-3rem),56rem)]")
      }
    >
      <div className="flex items-center gap-3 py-2 pr-2 pl-5">
        <h2 className="min-w-0 flex-1 truncate text-xl font-semibold">{bilde.tittel ?? "Bilde"}</h2>
        {flere && (
          <span className="tall text-sm text-muted" aria-live="polite">
            {i + 1} av {bilder.length}
          </span>
        )}
        <button type="button" aria-label="Lukk" onClick={lukk} className={knapp}>
          <Ikon navn="fjern" />
        </button>
      </div>
      <div className={harInfo ? "lg:grid lg:grid-cols-[minmax(0,1fr)_22rem]" : undefined}>
        <div className="min-w-0">
          <div className="relative h-[min(55dvh,40rem)] bg-raised lg:h-[min(68dvh,42rem)]">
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
          {flere && (
            <ul className="flex gap-2 overflow-x-auto p-3">
              {bilder.map((b, n) => (
                <li key={b.id} className="shrink-0">
                  <Smaabilde id={b.id} valgt={n === i} navn={`Bilde ${n + 1}${b.tittel ? `: ${b.tittel}` : ""}`} velg={() => setValgt(n)} />
                </li>
              ))}
            </ul>
          )}
        </div>
        {harInfo && (
          <div className="space-y-4 p-4 lg:pl-5">
            {bilde.fakta && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {bilde.fakta.map(
                  ([navn, verdi]) =>
                    verdi && (
                      <div key={navn} className="contents">
                        <dt className="text-muted">{navn}</dt>
                        <dd className="font-semibold break-words">{verdi}</dd>
                      </div>
                    ),
                )}
              </dl>
            )}
            {vist && bilder.some((b) => b.punkt) && (
              // Samme kart mens man blar, så det ikke lastes på nytt for hvert bilde.
              <div className={bilde.punkt ? "space-y-2" : "hidden"}>
                <Hvor punkt={bilde.punkt} />
              </div>
            )}
            {!bilde.punkt && <p className="text-sm text-muted">Vi vet ikke hvor bildet er tatt.</p>}
            {bilde.lenke}
          </div>
        )}
      </div>
    </dialog>
  );
}

function Hvor({ punkt }: { punkt: Visning["punkt"] }) {
  const mal = useMemo(() => {
    if (!punkt) return null;
    const avgrens = avgrensning([{ type: "Point", coordinates: [punkt.lon, punkt.lat] }])!;
    return { nokkel: `${punkt.lon},${punkt.lat}`, avgrens };
  }, [punkt?.lon, punkt?.lat]);
  return (
    <>
      <Kart className="h-72" zoomTil={mal} sok={false} husk={false}>
        {punkt && (
          <Markor lon={punkt.lon} lat={punkt.lat}>
            <span className="grid size-9 place-items-center rounded-full border-2 border-bg bg-crit text-bg [&_svg]:size-5">
              <Ikon navn="kamera" />
            </span>
          </Markor>
        )}
      </Kart>
      <p className="text-sm text-muted">{punkt?.forklaring}</p>
    </>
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
      className={"block h-14 w-20 overflow-hidden rounded-control border-2 bg-raised " + (valgt ? "border-link" : "border-transparent")}
    >
      {url.data && <img src={url.data} alt="" className="size-full object-cover" />}
    </button>
  );
}
