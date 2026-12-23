// Kartet på Ruter-siden. Uten valg vises alle rutene med navn. Med en rute valgt står den i blått med nummer på
// stedene, og resten er dempet. Trykk på en strek, et sted eller et navn åpner ruta.
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { useEffect, useMemo, useState } from "react";
import { avgrensning, GeoJsonLag, Kart, useKart, useKartKlikk } from "../../kart/Kart";
import { klikkbareStedLag, ruteStedLag, ruteStrekLag, veirodeLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { stedPunkt, strekk, type Stedkart } from "../../lib/rute";
import type { LiveTur, Rute, Sted } from "../../lib/typer";
import { stedGeometri } from "../steder/felles";
import { useKjorevei } from "./kjorevei";

const samling = (features: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features });
/** «Rute Nord» blir «Nord» i kartet, der plassen er liten. */
const kortNavn = (n: string) => n.replace(/^rut[ea]\s+(?=\S)/i, "");

export function Ruteoversikt({
  className,
  klar,
  ruter,
  steder,
  utenRute,
  valgt,
  visUten,
  tur,
  pekt,
  onPek,
  apentSted,
  onRute,
  onUten,
}: {
  className: string;
  klar: boolean;
  ruter: Rute[];
  steder: Stedkart;
  utenRute: Sted[];
  valgt: Rute | null;
  visUten: boolean;
  /** Turen som pågår på den valgte ruta, så det som er kjørt blir grønt. */
  tur?: { stops: (Pick<LiveTur["stops"][number], "site_id" | "status"> & { here?: boolean })[] };
  pekt: string | null;
  onPek: (id: string | null) => void;
  apentSted: string | null;
  onRute: (id: string, sted: string | null) => void;
  onUten: (sted: string) => void;
}) {
  const framme = valgt?.id ?? pekt;
  const stille = !!valgt || visUten;
  const tilstand = (id: string) => (id === framme ? "med" : stille ? "andre" : "oversikt");

  const par = useMemo(() => (valgt ? strekk(valgt, steder) : []), [valgt, steder]);
  const { linjer } = useKjorevei(par);
  const streker = useMemo(
    () =>
      samling(
        ruter.map((r) => ({
          type: "Feature",
          properties: { rute: r.id, tilstand: tilstand(r.id) },
          geometry: {
            type: "MultiLineString",
            coordinates: r.id === valgt?.id ? par.map((p, i): Position[] => linjer[i] ?? p) : strekk(r, steder),
          },
        })),
      ),
    // Linjene er en ny liste hver gang, så vi ser på hvor mange som er kommet.
    [ruter, steder, valgt, framme, stille, par, linjer.filter(Boolean).length],
  );

  const kjort = useMemo(() => new Set((tur?.stops ?? []).filter((s) => !s.here && (s.status === "ferdig" || s.status === "besokt")).map((s) => s.site_id)), [tur]);
  const stedGeo = useMemo(() => {
    const ruteTil = new Map<string, string>();
    // Står stedet på flere ruter, hører det til den man ser på.
    for (const r of ruter) for (const id of r.site_ids) if (r.id === framme || !ruteTil.has(id)) ruteTil.set(id, r.id);
    return samling(
      [...steder.values()].flatMap((s): Feature[] => {
        const geometry = stedGeometri(s);
        const rute = ruteTil.get(s.id);
        if (!geometry || s.archived) return [];
        const t = !rute ? "uten" : rute === valgt?.id && kjort.has(s.id) ? "ferdig" : tilstand(rute);
        return [{ type: "Feature", properties: { id: s.id, rute: rute ?? null, tilstand: t }, geometry }];
      }),
    );
  }, [steder, ruter, valgt, framme, stille, kjort]);

  const veier = useMemo(
    () => samling((valgt ? [valgt] : []).flatMap((r) => r.roads.map((v): Feature => ({ type: "Feature", properties: { kind: v.kind }, geometry: v.geometry as unknown as Geometry })))),
    [valgt],
  );

  const geometrier = (r: Rute) => [...r.site_ids.flatMap((id) => steder.get(id) ?? []).map(stedGeometri), ...r.roads.map((v) => v.geometry as unknown as Geometry)];
  const alt = useMemo(() => (klar ? avgrensning([...ruter.flatMap(geometrier), ...utenRute.map(stedGeometri)]) : null), [klar, ruter, steder, utenRute]);
  const zoomTil = useMemo(() => {
    const punkt = apentSted && !valgt ? stedPunkt(steder.get(apentSted)) : null;
    if (punkt) {
      // Nok rundt stedet til at man ser hvilke ruter som går i nærheten.
      const [lon, lat] = punkt;
      return { nokkel: `sted-${apentSted}`, avgrens: [lon - 0.02, lat - 0.01, lon + 0.02, lat + 0.01] as [number, number, number, number] };
    }
    const b = valgt ? (avgrensning(geometrier(valgt)) ?? alt) : visUten ? (avgrensning(utenRute.map(stedGeometri)) ?? alt) : alt;
    return b && { nokkel: valgt?.id ?? (visUten ? "uten" : "alle"), avgrens: b };
  }, [valgt, visUten, apentSted, alt]);

  // Navnet står over det nordligste stedet på ruta.
  const navn = useMemo(
    () =>
      ruter.flatMap((r) => {
        const topp = r.site_ids.map((id) => stedPunkt(steder.get(id))).reduce<Position | null>((t, p) => (p && (!t || p[1] > t[1]) ? p : t), null);
        return topp ? [{ r, topp }] : [];
      }),
    [ruter, steder],
  );

  const nummer = (valgt?.site_ids ?? []).flatMap((id, i) => {
    const p = stedPunkt(steder.get(id));
    return p ? [{ id, i, p }] : [];
  });
  const merket = apentSted && !valgt ? stedPunkt(steder.get(apentSted)) : null;

  return (
    <Kart className={className} sok={false} avgrens={alt} zoomTil={zoomTil}>
      <GeoJsonLag id="ruter" data={streker} lag={ruteStrekLag("ruter")} />
      <GeoJsonLag id="veiroder" data={veier} lag={veirodeLag("veiroder")} />
      <GeoJsonLag id="steder" data={stedGeo} lag={ruteStedLag("steder")} />
      <Klikk onRute={onRute} onUten={onUten} />
      {!stille && <Navnene navn={navn} pekt={pekt} onPek={onPek} onRute={(id) => onRute(id, null)} />}
      {nummer.map(({ id, i, p }) => (
        <Markor key={id} lon={p[0]} lat={p[1]} onKlikk={() => onRute(valgt!.id, id)}>
          <span
            className={
              "tall grid place-items-center rounded-full border-2 font-semibold " +
              (id === apentSted ? "size-10 border-bg bg-text text-bg" : kjort.has(id) ? "size-7 border-bg bg-ok text-sm text-bg" : "size-7 border-on-action bg-action text-sm text-on-action")
            }
          >
            {i + 1}
          </span>
        </Markor>
      ))}
      {merket && (
        <Markor lon={merket[0]} lat={merket[1]}>
          <span className="pointer-events-none block size-8 rounded-full border-4 border-warn" />
        </Markor>
      )}
    </Kart>
  );
}

function Klikk({ onRute, onUten }: { onRute: (id: string, sted: string | null) => void; onUten: (sted: string) => void }) {
  useKartKlikk(
    (e) => {
      // Et sted er lettere å bomme på enn streken under, så det går foran.
      const f = e.features?.find((x) => x.properties.id) ?? e.features?.[0];
      if (!f) return;
      const { id, rute } = f.properties as { id?: string; rute?: string | null };
      if (rute) onRute(rute, id ?? null);
      else if (id) onUten(id);
    },
    [...klikkbareStedLag("steder"), "ruter-treff"],
  );
  return null;
}

/** Rutenavnene. De som ville dekket et annet navn, vises først når man zoomer inn eller peker på ruta. */
function Navnene({ navn, pekt, onPek, onRute }: { navn: { r: Rute; topp: Position }[]; pekt: string | null; onPek: (id: string | null) => void; onRute: (id: string) => void }) {
  const kart = useKart();
  const [skjult, setSkjult] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!kart) return;
    const plasser = () => {
      const tatt: { x: number; y: number; b: number }[] = [];
      const ut = new Set<string>();
      for (const { r, topp } of navn) {
        const { x, y } = kart.project([topp[0], topp[1]]);
        // Omtrentlig halv bredde på skiltet. Høyden er lik for alle.
        const b = kortNavn(r.name).length * 4.2 + 14;
        if (tatt.some((t) => Math.abs(t.x - x) < t.b + b && Math.abs(t.y - y) < 32)) ut.add(r.id);
        else tatt.push({ x, y, b });
      }
      setSkjult((f) => (f.size === ut.size && [...ut].every((id) => f.has(id)) ? f : ut));
    };
    plasser();
    kart.on("move", plasser);
    kart.on("resize", plasser);
    return () => {
      kart.off("move", plasser);
      kart.off("resize", plasser);
    };
  }, [kart, navn]);
  return navn
    .filter(({ r }) => r.id === pekt || !skjult.has(r.id))
    .map(({ r, topp }) => (
      <Markor key={r.id} lon={topp[0]} lat={topp[1]} onKlikk={() => onRute(r.id)}>
        <span
          onMouseEnter={() => onPek(r.id)}
          onMouseLeave={() => onPek(null)}
          className={
            "block -translate-y-6 rounded-full border px-2.5 py-1 text-sm font-semibold whitespace-nowrap " +
            (pekt === r.id ? "border-on-action bg-action text-on-action" : "border-line bg-bg text-text")
          }
        >
          {kortNavn(r.name)}
        </span>
      </Markor>
    ));
}
