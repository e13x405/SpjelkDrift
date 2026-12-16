import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { klikkbareStedLag, stedLag } from "../../kart/lag";
import { stederQuery } from "../../lib/drift";
import { passer } from "../../Velger";
import { stedMal, stedTypeNavn, stedTyper } from "../../lib/tekst";
import type { StedType } from "../../lib/typer";
import { Empty, ErrorText, Laster, PageHeader, SecondaryButton } from "../../ui";
import { stedGeometri, stederSomGeoJson } from "./felles";
import { useSnarvei } from "../../lib/snarvei";
import { StedImport } from "./StedImport";

export function Steder() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/steder/$id", params: { id: "ny" } }));
  const steder = useQuery(stederQuery);
  const navigate = useNavigate();
  const [sok, setSok] = useState("");
  const [type, setType] = useState<StedType | "">("");
  const [pekt, setPekt] = useState<string | null>(null);
  const [importerer, setImporterer] = useState(false);

  const synlige = useMemo(() => {
    const s = sok.trim();
    return (steder.data ?? [])
      .filter((x) => !x.archived)
      .filter((x) => !type || x.kind === type)
      .filter((x) => passer({ id: x.id, navn: x.name, detalj: `${x.address ?? ""} ${x.customer_name ?? ""}` }, s));
  }, [steder.data, sok, type]);

  const geojson = useMemo(() => stederSomGeoJson(synlige, pekt), [synlige, pekt]);
  const omfang = useMemo(() => avgrensning(synlige.map(stedGeometri)), [synlige]);

  return (
    <div className="flex h-full flex-col gap-5">
      <PageHeader title="Steder">
        <SecondaryButton className="h-14" onClick={() => setImporterer(true)}>
          <Ikon navn="dokument" />
          Importer
        </SecondaryButton>
        <Link
          to="/steder/$id"
          params={{ id: "ny" }}
          className="inline-flex h-14 items-center gap-2 rounded-control bg-action px-5 font-semibold text-on-action"
        >
          <Ikon navn="pluss" />
          Nytt sted
        </Link>
      </PageHeader>
      <ErrorText>{steder.error?.message}</ErrorText>
      {importerer && <StedImport ferdig={() => setImporterer(false)} />}
      <div className="flex min-h-0 flex-1 flex-wrap gap-5">
        <section className="flex max-h-full min-w-0 flex-[1_1_320px] flex-col rounded-card bg-surface shadow-card lg:max-w-sm">
          <div className="space-y-2 border-b border-line p-3">
            <label className="relative block">
              <span className="sr-only">Søk</span>
              <Ikon navn="sok" className="absolute top-3.5 left-3 text-muted" />
              <input
                value={sok}
                onChange={(e) => setSok(e.target.value)}
                placeholder="Søk på navn, adresse eller kunde"
                className="h-12 w-full rounded-control border border-line bg-surface pr-3 pl-10 text-text outline-none focus:border-link"
              />
            </label>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type">
              {[{ verdi: "" as const, navn: "Alle" }, ...stedTyper].map((t) => (
                <button
                  key={t.verdi}
                  type="button"
                  role="radio"
                  aria-checked={type === t.verdi}
                  onClick={() => setType(t.verdi)}
                  className={
                    "h-10 rounded-full border px-3 text-sm " +
                    (type === t.verdi ? "border-link bg-accent-bg font-medium text-link" : "border-line hover:bg-raised")
                  }
                >
                  {t.navn}
                </button>
              ))}
            </div>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {synlige.map((s) => (
              <li key={s.id} onMouseEnter={() => setPekt(s.id)} onMouseLeave={() => setPekt(null)}>
                <Link
                  to="/steder/$id"
                  params={{ id: s.id }}
                  className="flex min-h-14 items-center gap-3 border-b border-line px-4 py-3 hover:bg-raised"
                >
                  <Ikon navn={ikonFor(stedGeometri(s)?.type)} className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{s.name}</div>
                    <div className="truncate text-sm text-muted">
                      {[stedTypeNavn(s.kind), stedMal(s), s.customer_name].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {steder.isPending && <Laster ramme={false} />}
          {steder.isSuccess && synlige.length === 0 && (
            <Empty>{steder.data.length === 0 ? "Ingen steder ennå. Trykk «Nytt sted» for å tegne det første, eller «Importer» for å hente dem fra et regneark." : "Ingen treff."}</Empty>
          )}
        </section>
        <Kart className="min-h-[480px] flex-[999_1_520px]" avgrens={omfang}>
          <GeoJsonLag id="steder" data={geojson} lag={stedLag("steder")} />
          <KlikkTilSted onVelg={(id) => navigate({ to: "/steder/$id", params: { id } })} />
        </Kart>
      </div>
    </div>
  );
}

function ikonFor(type: string | undefined) {
  if (type === "LineString") return "vei" as const;
  if (type === "Polygon") return "omrade" as const;
  return "punkt" as const;
}

function KlikkTilSted({ onVelg }: { onVelg: (id: string) => void }) {
  useKartKlikk((e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") onVelg(id);
  }, klikkbareStedLag("steder"));
  return null;
}
