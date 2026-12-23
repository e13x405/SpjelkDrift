// Turrapport: rapporten er det man ser. Kundene står ved siden av (øverst på telefon), og bytter man kunde, bytter
// rapporten. Forhåndsvisningen er den ekte PDF-en, så filen som lastes ned er akkurat den lederen har sett.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Ikon } from "../../ikoner";
import { api } from "../../lib/api";
import { stederQuery } from "../../lib/drift";
import { lagreFil } from "../../lib/nedlasting";
import { pdfSider } from "../../lib/pdf";
import { klokke } from "../../lib/tekst";
import type { Tur } from "../../lib/typer";
import { hovedKnappKlasse, SecondaryButton } from "../../ui";
import { bildeSted } from "./TurBilder";

const HELE = "hele";
/** Samme grense som serveren. */
const MAKS_BILDER = 20;
/** Så mange mottakere vises uten søkefelt. */
const UTEN_SOK = 9;
/** Bredden sidene tegnes i, skarpt også når man zoomer på telefon. */
const SIDE_PX = 1640;

/** Den rapporten er til: en kunde med stedene sine på turen, eller et sted uten kunde. */
interface Mottaker {
  id: string;
  navn: string;
  steder: { id: string; navn: string }[];
  /** Bilen var hos minst ett av stedene, eller sjåføren har meldt det ferdig. */
  besokt: boolean;
}

/** Hvor et bilde ligger, som andel av siden. Fra headeren `x-bilder`. */
interface Bildeplass {
  id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function hentRapport(turId: string, valgt: string, bilder: string[], signal: AbortSignal) {
  const [type, id] = valgt.split(":");
  const hvem = type === "kunde" ? { customer_id: id } : type === "sted" ? { site_id: id } : {};
  const query = { ...hvem, ...(bilder.length ? { photos: bilder.join(",") } : {}) };
  const { data, response } = await api.GET("/api/sesongdrift/turer/{id}/rapport", { params: { path: { id: turId }, query }, parseAs: "blob", signal });
  if (!response.ok || !data) throw new Error(`Turrapport: ${response.status}`);
  const fil = data as Blob;
  return { fil, sider: await pdfSider(fil, SIDE_PX), bilder: JSON.parse(response.headers.get("x-bilder") ?? "[]") as Bildeplass[] };
}

function finnMottakere(tur: Tur, steder: { id: string; customer_id?: string | null; customer_name?: string | null }[]): Mottaker[] {
  const alle = new Map(steder.map((s) => [s.id, s]));
  const ut = new Map<string, Mottaker>();
  for (const stopp of tur.stops) {
    const s = alle.get(stopp.site_id);
    const id = s?.customer_id ? `kunde:${s.customer_id}` : `sted:${stopp.site_id}`;
    const m = ut.get(id) ?? { id, navn: s?.customer_id ? (s.customer_name ?? "Kunde") : stopp.name, steder: [], besokt: false };
    m.steder.push({ id: stopp.site_id, navn: stopp.name });
    m.besokt ||= stopp.status === "ferdig" || stopp.status === "besokt";
    ut.set(id, m);
  }
  return [...ut.values()].sort((a, b) => a.navn.localeCompare(b.navn, "nb"));
}

/** `sted`: åpne rett på rapporten for dette stedet. */
export function Turrapport({ tur, sted, lukk }: { tur: Tur; sted?: string; lukk: () => void }) {
  const steder = useQuery(stederQuery);
  const mottakere = useMemo(() => finnMottakere(tur, steder.data ?? []), [tur, steder.data]);
  const vindu = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    vindu.current?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);
  // Dialogen setter ellers markøren i søkefeltet. Da ville ikke piltastene bla mellom kundene.
  useEffect(() => {
    if (!steder.isPending) vindu.current?.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true });
  }, [steder.isPending]);

  return (
    <dialog
      ref={vindu}
      aria-label="Turrapport"
      onClose={lukk}
      onClick={(e) => e.target === e.currentTarget && lukk()}
      className="m-auto h-dvh max-h-none w-screen max-w-none overflow-hidden bg-bg text-text backdrop:bg-black/40 md:h-[calc(100dvh-3rem)] md:w-[min(calc(100vw-3rem),80rem)] md:rounded-card"
    >
      {steder.isPending ? <div className="h-full bg-raised" /> : <Innhold tur={tur} mottakere={mottakere} sted={sted} lukk={lukk} />}
    </dialog>
  );
}

function Innhold({ tur, mottakere, sted, lukk }: { tur: Tur; mottakere: Mottaker[]; sted?: string; lukk: () => void }) {
  // «kunde:id», «sted:id» eller hele turen. Et sted hos en kunde med ett sted er det samme som kunden.
  const [valgt, setValgt] = useState(() => {
    const m = mottakere.find((x) => x.steder.some((s) => s.id === sted));
    if (m) return m.steder.length > 1 ? `sted:${sted}` : m.id;
    return (mottakere.find((x) => x.besokt) ?? mottakere[0])?.id ?? HELE;
  });
  const [bort, setBort] = useState<string[]>([]);
  // Bare på telefon: listen over kunder ligger over rapporten.
  const [bytter, setBytter] = useState(false);
  const [stor, setStor] = useState(false);

  const mottaker = mottakere.find((m) => m.id === valgt || m.steder.some((s) => valgt === `sted:${s.id}`));
  const ettSted = mottaker?.id !== valgt ? mottaker?.steder.find((s) => valgt === `sted:${s.id}`) : undefined;
  const navn = mottaker?.navn ?? "Hele turen";

  // Bare bildene fra stedene i rapporten. Bilder tatt underveis hører ikke til noen kunde.
  const aktuelle = tur.photos.filter((b) => !mottaker || (ettSted ? [ettSted] : mottaker.steder).some((s) => s.id === b.site_id));
  const beholdt = aktuelle.filter((b) => !bort.includes(b.id));
  const med = beholdt.slice(0, MAKS_BILDER).map((b) => b.id);
  const borte = bort.filter((id) => aktuelle.some((b) => b.id === id));

  const rapport = useQuery({
    queryKey: ["turrapport", tur.id, valgt, med.join(",")],
    queryFn: ({ signal }) => hentRapport(tur.id, valgt, med, signal),
    // Siden blir stående mens et bilde tas bort, men aldri når mottakeren byttes: da skal ingen se feil kundes rapport.
    placeholderData: (forrige, sporring) => (sporring?.queryKey[2] === valgt ? forrige : undefined),
    staleTime: 60_000,
    retry: 1,
  });
  const r = rapport.data;
  const klar = !!r && !rapport.isPlaceholderData;

  function velg(id: string) {
    setValgt(id);
    setBytter(false);
    setStor(false);
  }

  const dag = new Date(tur.started_at).toLocaleDateString("sv-SE");
  const filnavn = `turrapport-${(ettSted?.navn ?? (mottaker ? navn : (tur.route_name ?? navn))).replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}-${dag}.pdf`;
  // På telefon er det å sende rapporten videre som er målet. På en datamaskin er det filen.
  const deling = useMemo(
    () => window.matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [new File([], "a.pdf", { type: "application/pdf" })] }),
    [],
  );
  async function send() {
    if (!klar) return;
    if (!deling) return lagreFil(r.fil, filnavn);
    try {
      await navigator.share({ files: [new File([r.fil], filnavn, { type: "application/pdf" })] });
    } catch (e) {
      // Avbrutt av brukeren er greit. Ellers får hen filen likevel.
      if ((e as Error).name !== "AbortError") lagreFil(r.fil, filnavn);
    }
  }
  const sendKnapp = (
    <button type="button" onClick={() => void send()} disabled={!klar} className={hovedKnappKlasse + " w-full disabled:opacity-50 md:w-auto"}>
      {deling ? "Send" : "Last ned"}
    </button>
  );
  const lukkKnapp = (
    <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
      <Ikon navn="fjern" />
    </button>
  );

  const antall = r && `${r.sider.length} ${r.sider.length === 1 ? "side" : "sider"}`;
  const under = [mottaker ? ettSted && `Bare ${ettSted.navn}` : "Bare til internt bruk", antall].filter(Boolean).join(" · ");

  return (
    <div className="flex h-full">
      <aside className="hidden w-72 shrink-0 flex-col bg-surface md:flex">
        <Liste mottakere={mottakere} valgt={valgt} apen={mottaker?.id} velg={velg} />
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-20 items-center gap-2 px-2 md:gap-3 md:px-6">
          <span className="md:hidden">{lukkKnapp}</span>
          <div className="min-w-0 flex-1">
            <h2 className="hidden truncate text-xl font-semibold md:block">{navn}</h2>
            <button
              type="button"
              aria-expanded={bytter}
              onClick={() => setBytter(!bytter)}
              className="flex min-h-12 w-full items-center justify-center gap-1 text-lg font-semibold md:hidden"
            >
              <span className="truncate">{navn}</span>
              <Ikon navn={bytter ? "opp" : "ned"} />
            </button>
            <p className="truncate text-center text-sm text-muted md:text-left">{under || "\u00a0"}</p>
          </div>
          <span className="hidden md:block">{sendKnapp}</span>
          <span className="hidden md:block">{lukkKnapp}</span>
          <span className="w-12 md:hidden" />
        </header>
        <div className="relative min-h-0 flex-1">
          <div key={valgt} className="h-full overflow-auto bg-raised p-3 md:p-8" aria-busy={!klar}>
            {rapport.error ? (
              <div className="grid h-full place-content-center justify-items-center gap-4 text-center">
                <p>Fikk ikke laget rapporten.</p>
                <SecondaryButton onClick={() => void rapport.refetch()}>Prøv igjen</SecondaryButton>
              </div>
            ) : (
              <div className={"mx-auto max-w-[820px] space-y-3 md:w-full md:space-y-8 " + (stor ? "w-[220%] max-w-none md:max-w-[820px]" : "")}>
                {!r && (
                  <div className="grid aspect-[595/842] w-full place-items-center bg-bg">
                    <p className="text-sm text-muted">Lager rapporten …</p>
                  </div>
                )}
                {r?.sider.map((s, i) => (
                  <div key={i} className="relative">
                    <img
                      src={s.bilde}
                      alt={`Side ${i + 1} av ${r.sider.length}. ${s.tekst}`}
                      onClick={() => setStor(!stor)}
                      className="block w-full"
                    />
                    {r.bilder
                      .filter((b) => b.page === i + 1)
                      .map((b) => (
                        <Bildevalg
                          key={b.id}
                          plass={b}
                          navn={bildenavn(tur, b.id)}
                          borte={bort.includes(b.id)}
                          fjern={() => setBort((x) => [...x, b.id])}
                        />
                      ))}
                  </div>
                ))}
              </div>
            )}
          </div>
          {(borte.length > 0 || beholdt.length > MAKS_BILDER) && !bytter && (
            <div role="status" className="absolute inset-x-0 bottom-4 mx-auto flex min-h-12 w-max max-w-[calc(100%-1.5rem)] items-center gap-4 rounded-full bg-text px-5 text-sm text-bg">
              {borte.length > 0 ? (
                <>
                  {borte.length === 1 ? "Ett bilde er tatt bort" : `${borte.length} bilder er tatt bort`}
                  <button type="button" onClick={() => setBort((x) => x.filter((id) => id !== borte.at(-1)))} className="min-h-12 font-semibold underline underline-offset-4">
                    Angre
                  </button>
                </>
              ) : (
                `Viser de ${MAKS_BILDER} første av ${beholdt.length} bilder`
              )}
            </div>
          )}
          {bytter && (
            <div className="absolute inset-0 flex flex-col bg-bg md:hidden">
              <Liste mottakere={mottakere} valgt={valgt} apen={mottaker?.id} velg={velg} />
            </div>
          )}
        </div>
        {!bytter && <footer className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)] md:hidden">{sendKnapp}</footer>}
      </section>
    </div>
  );
}

function bildenavn(tur: Tur, id: string): string {
  const b = tur.photos.find((x) => x.id === id);
  return b ? `${bildeSted(tur, b)} ${klokke(b.taken_at)}` : "";
}

/** Krysset på et bilde i rapporten. Bildet tones ut til siden er laget på nytt uten det. */
function Bildevalg({ plass, navn, borte, fjern }: { plass: Bildeplass; navn: string; borte: boolean; fjern: () => void }) {
  const p = (v: number) => `${v * 100}%`;
  return (
    <div className={"pointer-events-none absolute " + (borte ? "bg-bg/80" : "")} style={{ left: p(plass.x), top: p(plass.y), width: p(plass.w), height: p(plass.h) }}>
      {!borte && (
        <button type="button" aria-label={`Ta bort bildet ${navn}`} title="Ta bort bildet" onClick={fjern} className="group pointer-events-auto absolute top-0 right-0 grid size-12 place-items-center">
          <span className="grid size-8 place-items-center rounded-full bg-text text-bg group-hover:bg-crit">
            <Ikon navn="fjern" />
          </span>
        </button>
      )}
    </div>
  );
}

function Liste({ mottakere, valgt, apen, velg }: { mottakere: Mottaker[]; valgt: string; apen?: string; velg: (id: string) => void }) {
  const [sok, setSok] = useState("");
  const s = sok.trim().toLowerCase();
  // Et sted uten kunde kan hete det samme som en kunde på turen. Da må de kunne skilles.
  const detalj = (m: Mottaker) =>
    [m.id.startsWith("sted:") && mottakere.some((x) => x !== m && x.navn === m.navn) && "Sted uten kunde", !m.besokt && "Ikke besøkt"].filter(Boolean).join(" · ") || undefined;
  const treff = mottakere.filter((m) => !s || [m.navn, ...m.steder.map((x) => x.navn)].some((n) => n.toLowerCase().includes(s)));

  // Pil opp og ned blar mellom rapportene, som i en liste på Mac.
  function bla(e: React.KeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rader = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const na = rader.findIndex((x) => x === document.activeElement);
    const neste = rader[na < 0 ? 0 : na + (e.key === "ArrowDown" ? 1 : -1)];
    if (!neste) return;
    e.preventDefault();
    neste.focus();
    neste.click();
  }

  return (
    <nav aria-label="Hvem rapporten er til" onKeyDown={bla} className="flex min-h-0 flex-1 flex-col p-3">
      {mottakere.length > UTEN_SOK && (
        <input
          type="search"
          aria-label="Søk etter kunde eller sted"
          placeholder="Søk"
          value={sok}
          onChange={(e) => setSok(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && treff[0] && velg(treff[0].id)}
          className="mb-2 h-12 w-full shrink-0 rounded-control bg-raised px-3 text-text placeholder:text-muted"
        />
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {treff.map((m) => (
          <li key={m.id}>
            <Rad navn={m.navn} detalj={detalj(m)} valgt={m.id === valgt} onClick={() => velg(m.id)} />
            {m.id === apen && m.steder.length > 1 && (
              <ul className="pl-4">
                {m.steder.map((x) => (
                  <li key={x.id}>
                    <Rad navn={x.navn} liten valgt={valgt === `sted:${x.id}`} onClick={() => velg(`sted:${x.id}`)} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
        {treff.length === 0 && <li className="px-3 py-4 text-sm text-muted">Ingen på denne turen heter det.</li>}
      </ul>
      <div className="mt-2 border-t border-line pt-2">
        <Rad navn="Hele turen" detalj="Internt" valgt={valgt === HELE} onClick={() => velg(HELE)} />
      </div>
    </nav>
  );
}

function Rad({ navn, detalj, valgt, liten, onClick }: { navn: string; detalj?: string; valgt: boolean; liten?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={valgt || undefined}
      onClick={onClick}
      className={
        "flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-left " +
        (liten ? "text-sm " : "") +
        (valgt ? "bg-accent-bg font-semibold" : "hover:bg-raised")
      }
    >
      <span className="min-w-0 flex-1 truncate">{navn}</span>
      {detalj && <span className="shrink-0 text-sm font-normal text-muted">{detalj}</span>}
    </button>
  );
}
