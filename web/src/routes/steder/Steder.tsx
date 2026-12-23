// Stedene for dem som ikke er ledere: finn et sted, se hvor det ligger og hvem som har det på ruta. Kunder, avtaler og
// priser er bare for ledere, og de får i stedet listen i routes/kunder/Kunder.tsx.
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart } from "../../kart/Kart";
import { stedLag } from "../../kart/lag";
import { ruterQuery, stederQuery } from "../../lib/drift";
import { ruteTekst, stedTypeNavn } from "../../lib/tekst";
import { Empty, ErrorText, Laster, PageHeader } from "../../ui";
import { passer } from "../../Velger";
import { KlikkTilSted, Sist } from "../kunder/Kunder";
import { stedGeometri, stederSomGeoJson } from "./felles";

export function Steder() {
  const navigate = useNavigate();
  const steder = useQuery(stederQuery);
  const ruter = useQuery(ruterQuery);
  const [sok, setSok] = useState("");
  const [pekt, setPekt] = useState<string | null>(null);

  const ruterPerSted = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of ruter.data ?? []) if (!r.archived) for (const id of r.site_ids) m.set(id, [...(m.get(id) ?? []), r.name]);
    return m;
  }, [ruter.data]);
  const alle = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).sort((a, b) => a.name.localeCompare(b.name, "nb", { numeric: true })), [steder.data]);
  const synlige = useMemo(
    () => alle.filter((s) => passer({ id: s.id, navn: s.name, detalj: [s.customer_name, s.address, ...(ruterPerSted.get(s.id) ?? [])].filter(Boolean).join(" ") }, sok)),
    [alle, sok, ruterPerSted],
  );
  const geojson = useMemo(() => stederSomGeoJson(synlige, new Set(pekt ? [pekt] : [])), [synlige, pekt]);
  // Kartet flytter seg til treffene når man søker, men ikke når dataene hentes på nytt.
  const omfang = useMemo(() => avgrensning(synlige.map(stedGeometri)), [synlige]);
  const zoomTil = useMemo(() => (omfang ? { nokkel: sok.trim(), avgrens: omfang } : null), [omfang, sok]);

  return (
    <div className="flex flex-col gap-5 lg:h-full">
      <PageHeader title={steder.isSuccess ? `${alle.length} ${alle.length === 1 ? "sted" : "steder"}` : "Steder"} />
      <ErrorText>{steder.error?.message ?? ruter.error?.message}</ErrorText>
      <div className="flex min-h-0 flex-1 flex-col gap-5 lg:flex-row">
        <section className="flex min-w-0 flex-col gap-3 lg:max-w-[44rem] lg:flex-[3_1_0]">
          <label className="relative block">
            <span className="sr-only">Søk</span>
            <Ikon navn="sok" className="absolute top-4.5 left-4 text-muted" />
            <input
              type="search"
              value={sok}
              onChange={(e) => setSok(e.target.value)}
              placeholder="Søk etter sted, adresse eller rute"
              className="h-14 w-full rounded-control border border-line bg-bg pr-3 pl-12 text-text outline-none focus:border-text"
            />
          </label>
          {steder.isPending ? (
            <Laster rader={6} />
          ) : synlige.length === 0 ? (
            steder.isSuccess && <Empty>{sok.trim() ? `Fant ingen steder som passer «${sok.trim()}».` : "Det er ikke lagt inn noen steder ennå."}</Empty>
          ) : (
            <ul className="min-h-0 divide-y divide-line overflow-y-auto rounded-card bg-surface" onMouseLeave={() => setPekt(null)}>
              {synlige.map((s) => (
                <li key={s.id} onMouseEnter={() => setPekt(s.id)}>
                  <Link to="/steder/$id" params={{ id: s.id }} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-raised">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{s.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {[ruterPerSted.has(s.id) ? ruteTekst(ruterPerSted.get(s.id)!) : stedTypeNavn(s.kind), s.address].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <Sist sted={s.last_done_at ?? null} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <Kart className="min-h-[480px] flex-[4_1_0] max-lg:hidden" avgrens={omfang} zoomTil={zoomTil} sok={false}>
          <GeoJsonLag id="steder" data={geojson} lag={stedLag("steder")} />
          <KlikkTilSted onVelg={(id) => navigate({ to: "/steder/$id", params: { id } })} />
        </Kart>
      </div>
    </div>
  );
}
