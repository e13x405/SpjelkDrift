import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { klikkbareStedLag, stedLag } from "../../kart/lag";
import { useApper } from "../../lib/apper";
import { lagreRute, leggIListe, ruterQuery, stederQuery } from "../../lib/drift";
import { passer } from "../../Velger";
import { stedMal, stedTypeNavn, stedTyper } from "../../lib/tekst";
import type { StedType } from "../../lib/typer";
import { Empty, ErrorText, hovedKnappKlasse, Laster, PageHeader, SecondaryButton, Tom } from "../../ui";
import { stedGeometri, stederSomGeoJson } from "./felles";
import { useSnarvei } from "../../lib/snarvei";
import { StedImport } from "./StedImport";

export function Steder() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/steder/$id", params: { id: "ny" } }));
  const { bygg } = useApper();
  const steder = useQuery(stederQuery);
  const navigate = useNavigate();
  const [sok, setSok] = useState("");
  const [type, setType] = useState<StedType | "">("");
  const [utenRute, setUtenRute] = useState(false);
  const ruter = useQuery(ruterQuery);
  const qc = useQueryClient();
  const aktiveRuter = useMemo(() => (ruter.data ?? []).filter((r) => !r.archived), [ruter.data]);
  const ruterPerSted = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of aktiveRuter) for (const id of r.site_ids) m.set(id, [...(m.get(id) ?? []), r.name]);
    return m;
  }, [aktiveRuter]);
  // Legg stedet på en rute rett fra listen.
  const pekPaRute = useMutation({
    meta: { melding: "Stedet er lagt på ruta" },
    mutationFn: ({ ruteId, stedId }: { ruteId: string; stedId: string }) => {
      const r = aktiveRuter.find((x) => x.id === ruteId)!;
      return lagreRute(r.id, { name: r.name, site_ids: [...r.site_ids, stedId], steps: [...r.steps, { kind: "sted", index: r.site_ids.length }] });
    },
    onSuccess: (r) => leggIListe(qc, "ruter", r),
  });
  const [pekt, setPekt] = useState<string | null>(null);
  const [importerer, setImporterer] = useState(false);

  const synlige = useMemo(() => {
    const s = sok.trim();
    return (steder.data ?? [])
      .filter((x) => !x.archived)
      .filter((x) => !type || x.kind === type)
      .filter((x) => !utenRute || !ruterPerSted.has(x.id))
      .filter((x) =>
        passer(
          { id: x.id, navn: x.name, detalj: `${x.address ?? ""} ${x.customer_name ?? ""} ${x.note ?? ""} ${stedTypeNavn(x.kind)} ${(ruterPerSted.get(x.id) ?? []).join(" ")}` },
          s,
        ),
      );
  }, [steder.data, sok, type, utenRute, ruterPerSted]);
  const aktive = (steder.data ?? []).filter((x) => !x.archived);
  const antallUtenRute = ruter.isSuccess ? aktive.filter((x) => !ruterPerSted.has(x.id)).length : 0;

  const geojson = useMemo(() => stederSomGeoJson(synlige, pekt), [synlige, pekt]);
  const omfang = useMemo(() => avgrensning(synlige.map(stedGeometri)), [synlige]);

  if (steder.isSuccess && steder.data.filter((x) => !x.archived).length === 0)
    return (
      <div className="space-y-5">
        <PageHeader title="Steder" />
        <Tom
          ikon="punkt"
          tittel="Legg inn det første stedet"
          handling={
            <Link to="/steder/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
              <Ikon navn="pluss" />
              Tegn første sted
            </Link>
          }
          ekstra={
            <SecondaryButton onClick={() => setImporterer(true)}>
              <Ikon navn="dokument" />
              Importer fra regneark
            </SecondaryButton>
          }
        >
          {bygg
            ? "Et sted er en parkeringsplass, en vei, en bygning eller et område dere vedlikeholder. Trykk på kartet for å plassere det. Oppgaver, turer og kontroller knyttes til steder."
            : "Et sted er en innkjørsel, en vei eller en parkeringsplass dere brøyter. Søk opp adressen eller trykk i kartet. Etterpå kan stedet legges på en rute."}
        </Tom>
        {importerer && <StedImport ferdig={() => setImporterer(false)} />}
      </div>
    );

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
      <ErrorText>{steder.error?.message ?? pekPaRute.error?.message}</ErrorText>
      {importerer && <StedImport ferdig={() => setImporterer(false)} />}
      <div className="flex min-h-0 flex-1 flex-wrap gap-5">
        <section className="flex max-h-full min-w-0 flex-[1_1_320px] flex-col rounded-card bg-surface xl:flex-[0_0_480px]">
          <div className="space-y-2 border-b border-line p-3">
            <label className="relative block">
              <span className="sr-only">Søk</span>
              <Ikon navn="sok" className="absolute top-3.5 left-3 text-muted" />
              <input
                value={sok}
                onChange={(e) => setSok(e.target.value)}
                placeholder="Søk på navn, adresse, kunde eller rute"
                className="h-12 w-full rounded-control border border-line bg-bg pr-3 pl-10 text-text outline-none focus:border-link"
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
                    "h-12 rounded-full border px-3 text-sm " +
                    (type === t.verdi ? "border-text bg-bg font-medium" : "border-line hover:bg-raised")
                  }
                >
                  {t.navn}
                </button>
              ))}
              {antallUtenRute > 0 && (
                <button
                  type="button"
                  aria-pressed={utenRute}
                  onClick={() => setUtenRute(!utenRute)}
                  className={"h-12 rounded-full border px-3 text-sm " + (utenRute ? "border-text bg-bg font-medium" : "border-line text-warn hover:bg-raised")}
                >
                  Ikke på rute ({antallUtenRute})
                </button>
              )}
            </div>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {synlige.map((s) => (
              <li key={s.id} onMouseEnter={() => setPekt(s.id)} onMouseLeave={() => setPekt(null)} className="flex items-center border-b border-line hover:bg-raised">
                <Link to="/steder/$id" params={{ id: s.id }} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-3">
                  <Ikon navn={ikonFor(stedGeometri(s)?.type)} className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{s.name}</div>
                    <div className="truncate text-sm text-muted">
                      {[stedTypeNavn(s.kind), stedMal(s), s.customer_name].filter(Boolean).join(" · ")}
                    </div>
                    {ruter.isSuccess && (
                      <div className={"truncate text-sm " + (ruterPerSted.has(s.id) ? "text-muted" : "text-warn")}>
                        {ruterPerSted.has(s.id) ? `Rute: ${ruterPerSted.get(s.id)!.join(", ")}` : "Ikke på noen rute"}
                      </div>
                    )}
                  </div>
                </Link>
                {aktiveRuter.some((r) => !r.site_ids.includes(s.id)) && (
                    <select
                      aria-label={`Legg ${s.name} på rute`}
                      value=""
                      disabled={pekPaRute.isPending}
                      onChange={(e) => e.target.value && pekPaRute.mutate({ ruteId: e.target.value, stedId: s.id })}
                      className="hidden h-12 w-28 shrink-0 rounded-control border border-line bg-bg px-2 text-sm text-muted xl:block"
                    >
                      <option value="">+ Rute</option>
                      {aktiveRuter
                        .filter((r) => !r.site_ids.includes(s.id))
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                    </select>
                )}
                {bygg && (
                  <Link
                    to="/steder/$id/bygget"
                    params={{ id: s.id }}
                    aria-label={`Utstyr på ${s.name}`}
                    className="mr-2 inline-flex min-h-12 items-center gap-1.5 rounded-control px-3 text-sm font-medium text-link hover:bg-surface"
                  >
                    <Ikon navn="bygg" />
                    Utstyr
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {steder.isPending && <Laster ramme={false} />}
          {steder.isSuccess && synlige.length === 0 && (
            <Empty>Ingen treff.</Empty>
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
