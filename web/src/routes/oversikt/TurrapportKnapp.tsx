// Turrapport som PDF. Lederen velger hvem den er til, så en kunde aldri får se de andre kundenes steder.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { api } from "../../lib/api";
import { stederQuery } from "../../lib/drift";
import { lagreFil } from "../../lib/nedlasting";
import { klokke } from "../../lib/tekst";
import type { Tur } from "../../lib/typer";
import { Skjemaark } from "../../Skjemaark";
import { SecondaryButton, TextButton } from "../../ui";
import { Miniatyr } from "../kjerne/Bilder";
import { bildeSted } from "./TurBilder";

const HELE = "hele";
/** Samme grense som serveren. */
const MAKS_BILDER = 20;

/** Så mange mottakere vises uten søkefelt. */
const UTEN_SOK = 7;

/** Den rapporten er til: en kunde med stedene sine på turen, eller et sted uten kunde. */
interface Mottaker {
  id: string;
  navn: string;
  steder: { id: string; navn: string }[];
}

async function lastNed(tur: Tur, valg: string, navn: string, bilder: string[]) {
  const [type, id] = valg.split(":");
  const hvem = type === "kunde" ? { customer_id: id } : type === "sted" ? { site_id: id } : {};
  const query = { ...hvem, ...(bilder.length ? { photos: bilder.join(",") } : {}) };
  const { data, response } = await api.GET("/api/sesongdrift/turer/{id}/rapport", { params: { path: { id: tur.id }, query }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const dag = new Date(tur.started_at).toLocaleDateString("sv-SE");
  lagreFil(data as Blob, `turrapport-${navn.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}-${dag}.pdf`);
}

/** `sted`: stedet Turlogg er filtrert på, som forslag. */
export function TurrapportKnapp({ tur, sted }: { tur: Tur; sted?: string }) {
  const [apen, setApen] = useState(false);
  // Fast funksjon, ellers flytter arket markøren hver gang noe endres.
  const lukk = useCallback(() => setApen(false), []);
  // Tom: ikke valgt ennå. Da vises listen over mottakere.
  const [til, setTil] = useState("");
  // Ett av kundens steder, eller tom for alle.
  const [bareSted, setBareSted] = useState("");
  const [sok, setSok] = useState("");
  const [utelatt, setUtelatt] = useState<string[]>([]);
  const steder = useQuery(stederQuery);

  const mottakere = useMemo(() => {
    const alle = new Map((steder.data ?? []).map((s) => [s.id, s]));
    const ut = new Map<string, Mottaker>();
    for (const stopp of tur.stops) {
      const s = alle.get(stopp.site_id);
      const id = s?.customer_id ? `kunde:${s.customer_id}` : `sted:${stopp.site_id}`;
      const m = ut.get(id) ?? { id, navn: s?.customer_id ? (s.customer_name ?? "Kunde") : stopp.name, steder: [] };
      m.steder.push({ id: stopp.site_id, navn: stopp.name });
      ut.set(id, m);
    }
    return [...ut.values()].sort((a, b) => a.navn.localeCompare(b.navn, "nb"));
  }, [tur, steder.data]);

  const mottaker = mottakere.find((m) => m.id === til);
  const valgt = bareSted ? `sted:${bareSted}` : til;
  const s = sok.trim().toLowerCase();
  const treff = mottakere.filter((m) => !s || [m.navn, ...m.steder.map((x) => x.navn)].some((n) => n.toLowerCase().includes(s)));

  // Bare bildene fra stedene i rapporten. Bilder tatt underveis hører ikke til noen kunde.
  const aktuelle =
    til === HELE ? tur.photos : tur.photos.filter((b) => mottaker?.steder.some((x) => x.id === b.site_id && (!bareSted || x.id === bareSted)));
  const med = aktuelle.filter((b) => !utelatt.includes(b.id)).map((b) => b.id);

  const pdf = useMutation({
    mutationFn: () => {
      const navn = til === HELE ? (tur.route_name ?? "hele-turen") : (mottaker?.steder.find((x) => x.id === bareSted)?.navn ?? mottaker?.navn ?? "tur");
      return lastNed(tur, valgt, navn, med);
    },
    onSuccess: () => setApen(false),
  });

  function velg(id: string, stedId = "") {
    pdf.reset();
    setTil(id);
    setBareSted(stedId);
    setUtelatt([]);
    setSok("");
  }

  // Er det bare én det kan gjelde, er den valgt. Ellers gjetter vi ikke, for da kan feil kunde få rapporten.
  function apne() {
    const filtrert = mottakere.find((m) => m.steder.some((x) => x.id === sted));
    if (filtrert) velg(filtrert.id, filtrert.steder.length > 1 ? sted : "");
    else velg(mottakere.length === 1 ? mottakere[0]!.id : "");
    setApen(true);
  }

  return (
    <>
      <SecondaryButton type="button" onClick={apne} disabled={steder.isPending}>
        <Ikon navn="dokument" />
        Turrapport (PDF)
      </SecondaryButton>
      <Skjemaark
        key={til ? "rapport" : "mottaker"}
        apen={apen}
        onLukk={lukk}
        tittel={til ? "Turrapport" : "Hvem er rapporten til?"}
        beskrivelse={til ? undefined : "Kunden ser bare sine egne steder."}
        lagreTekst="Last ned PDF"
        ventetekst="Lager rapport …"
        onLagre={() => pdf.mutate()}
        kanLagre={!!til && med.length <= MAKS_BILDER}
        utenKnapper={!til}
        pending={pdf.isPending}
        feil={pdf.error?.message}
      >
        {!til ? (
          <>
            {mottakere.length > UTEN_SOK && (
              <input
                type="search"
                aria-label="Søk etter kunde eller sted"
                placeholder="Søk etter kunde eller sted"
                value={sok}
                onChange={(e) => setSok(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (treff.length === 1) velg(treff[0]!.id);
                }}
                className="h-12 w-full rounded-control bg-surface px-4 text-text placeholder:text-muted"
              />
            )}
            {/* Fast høyde ved søk, så vinduet ikke hopper mens man skriver. */}
            <ul className={"-mx-3 " + (mottakere.length > UTEN_SOK ? "h-[22.5rem] max-h-[45dvh] overflow-y-auto" : "")}>
              {treff.map((m) => (
                <li key={m.id}>
                  <Rad onClick={() => velg(m.id)} navn={m.navn} detalj={m.steder.length > 1 ? `${m.steder.length} steder` : undefined} />
                </li>
              ))}
              {treff.length === 0 && <li className="px-3 py-4 text-sm text-muted">Ingen på denne turen heter det.</li>}
            </ul>
            <div className="-mx-3 border-t border-line pt-2">
              <Rad onClick={() => velg(HELE)} navn="Hele turen" detalj="Internt bruk" />
            </div>
          </>
        ) : (
          <>
            <div className="flex min-h-14 items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-semibold">{til === HELE ? "Hele turen" : mottaker?.navn}</div>
                {til === HELE ? (
                  <p className="text-sm text-muted">Viser alle kundene. Bare til internt bruk.</p>
                ) : (
                  mottaker?.steder.length === 1 && mottaker.steder[0]!.navn !== mottaker.navn && <p className="truncate text-sm text-muted">{mottaker.steder[0]!.navn}</p>
                )}
              </div>
              <TextButton type="button" onClick={() => velg("")}>
                Bytt
              </TextButton>
            </div>
            {mottaker && mottaker.steder.length > 1 && (
              <label className="block">
                <span className="mb-1 block text-sm text-muted">Steder</span>
                <select value={bareSted} onChange={(e) => setBareSted(e.target.value)} className="h-12 w-full rounded-control border border-line bg-bg px-3 text-text">
                  <option value="">Alle {mottaker.steder.length} stedene</option>
                  {mottaker.steder.map((x) => (
                    <option key={x.id} value={x.id}>
                      Bare {x.navn}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {aktuelle.length > 0 && (
              <fieldset>
                <legend className="text-sm text-muted">
                  {med.length > MAKS_BILDER
                    ? `Velg høyst ${MAKS_BILDER} bilder. Du har valgt ${med.length}.`
                    : `Bilder: ${med.length} av ${aktuelle.length} er med. Ta bort de som viser personer eller bilskilt.`}
                </legend>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {aktuelle.map((b) => {
                    const er = !utelatt.includes(b.id);
                    return (
                      <label key={b.id} className="relative block cursor-pointer rounded-control has-focus-visible:outline-2 has-focus-visible:outline-link">
                        <input
                          type="checkbox"
                          aria-label={`${bildeSted(tur, b)} ${klokke(b.taken_at)}`}
                          checked={er}
                          onChange={() => setUtelatt((u) => (er ? [...u, b.id] : u.filter((x) => x !== b.id)))}
                          className="absolute top-2 right-2 z-10 size-6 accent-link"
                        />
                        <Miniatyr id={b.id} className={"aspect-square w-full rounded-control " + (er ? "" : "opacity-40")} />
                        <span className="mt-1 block truncate text-xs text-muted">
                          {klokke(b.taken_at)} {bildeSted(tur, b)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </>
        )}
      </Skjemaark>
    </>
  );
}

function Rad({ navn, detalj, onClick }: { navn: string; detalj?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-left hover:bg-surface">
      <span className="min-w-0 flex-1 truncate">{navn}</span>
      {detalj && <span className="shrink-0 text-sm text-muted">{detalj}</span>}
    </button>
  );
}
