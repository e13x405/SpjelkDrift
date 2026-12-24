// Søk etter stedsnavn og adresser rett på kartet (Kartverkets åpne API-er, gratis, ingen nøkkel).
import { useEffect, useRef, useState } from "react";
import { Ikon } from "../ikoner";
import { useKart } from "./Kart";
import { Markor } from "./Markor";

export interface Treff {
  tekst: string;
  detalj: string;
  lon: number;
  lat: number;
  zoom: number;
}

type Rad = Record<string, unknown>;
const tall = (v: unknown) => (typeof v === "number" ? v : Number(v));

export async function sokStedsnavn(sok: string, signal: AbortSignal): Promise<Treff[]> {
  const url = new URL("https://ws.geonorge.no/stedsnavn/v1/sok");
  url.searchParams.set("sok", sok);
  url.searchParams.set("fuzzy", "true");
  url.searchParams.set("treffPerSide", "6");
  url.searchParams.set("utkoordsys", "4258");
  const svar = await fetch(url, { signal });
  if (!svar.ok) return [];
  const data = (await svar.json()) as { navn?: Rad[] };
  return (data.navn ?? []).flatMap((n) => {
    const punkt = (n.representasjonspunkt ?? {}) as Rad;
    const lon = tall(punkt["øst"] ?? punkt.lon);
    const lat = tall(punkt["nord"] ?? punkt.lat);
    const navn = (n["skrivemåte"] ?? (n.stedsnavn as Rad[] | undefined)?.[0]?.["skrivemåte"]) as string | undefined;
    if (!navn || !Number.isFinite(lon) || !Number.isFinite(lat)) return [];
    const kommune = ((n.kommuner as Rad[] | undefined)?.[0]?.kommunenavn as string | undefined) ?? "";
    const type = (n.navneobjekttype as string | undefined) ?? "Sted";
    return [{ tekst: navn, detalj: [type, kommune].filter(Boolean).join(" · "), lon, lat, zoom: 15 }];
  });
}

export async function sokAdresser(sok: string, signal: AbortSignal): Promise<Treff[]> {
  const url = new URL("https://ws.geonorge.no/adresser/v1/sok");
  url.searchParams.set("sok", sok);
  url.searchParams.set("fuzzy", "true");
  url.searchParams.set("treffPerSide", "4");
  url.searchParams.set("utkoordsys", "4258");
  const svar = await fetch(url, { signal });
  if (!svar.ok) return [];
  const data = (await svar.json()) as {
    adresser?: { adressetekst: string; postnummer: string; poststed: string; representasjonspunkt: { lat: number; lon: number } }[];
  };
  return (data.adresser ?? []).map((a) => ({
    tekst: a.adressetekst,
    detalj: `Adresse · ${a.postnummer} ${a.poststed}`,
    lon: a.representasjonspunkt.lon,
    lat: a.representasjonspunkt.lat,
    zoom: 18,
  }));
}

export function Kartsok() {
  const kart = useKart();
  const [tekst, setTekst] = useState("");
  const [treff, setTreff] = useState<Treff[]>([]);
  const [apen, setApen] = useState(false);
  const [valgt, setValgt] = useState<Treff | null>(null);
  const [aktiv, setAktiv] = useState(0);
  const felt = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const s = tekst.trim();
    if (s.length < 2) return setTreff([]);
    const avbryt = new AbortController();
    const t = setTimeout(async () => {
      const [steder, adresser] = await Promise.all([
        sokStedsnavn(s, avbryt.signal).catch(() => []),
        sokAdresser(s, avbryt.signal).catch(() => []),
      ]);
      if (!avbryt.signal.aborted) {
        setTreff([...steder, ...adresser]);
        setAktiv(0);
      }
    }, 200);
    return () => {
      clearTimeout(t);
      avbryt.abort();
    };
  }, [tekst]);

  function velg(t: Treff) {
    setValgt(t);
    setTekst(t.tekst);
    setApen(false);
    kart?.flyTo({ center: [t.lon, t.lat], zoom: t.zoom, duration: 800 });
    felt.current?.blur();
  }

  return (
    <>
      <div className="absolute top-3 left-3 z-10 w-[min(360px,calc(100%-24px))]">
        <label className="relative block">
          <span className="sr-only">Søk etter sted eller adresse</span>
          <Ikon navn="sok" className="pointer-events-none absolute top-3.5 left-3 text-muted" />
          <input
            ref={felt}
            value={tekst}
            onChange={(e) => {
              setTekst(e.target.value);
              setApen(true);
            }}
            onFocus={() => setApen(true)}
            onBlur={() => setTimeout(() => setApen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setAktiv((a) => Math.min(a + 1, treff.length - 1));
              else if (e.key === "ArrowUp") setAktiv((a) => Math.max(a - 1, 0));
              else if (e.key === "Enter" && treff[aktiv]) {
                e.preventDefault();
                velg(treff[aktiv]);
              } else if (e.key === "Escape") setApen(false);
              else return;
              e.preventDefault();
            }}
            placeholder="Søk etter sted eller adresse"
            autoComplete="off"
            className="h-12 w-full rounded-control border border-line bg-bg pr-3 pl-10 text-text outline-none focus:border-link"
          />
        </label>
        {apen && treff.length > 0 && (
          <ul role="listbox" className="mt-1 max-h-80 overflow-y-auto rounded-control border border-line bg-bg">
            {treff.map((t, i) => (
              <li key={`${t.tekst}-${t.lon}-${t.lat}`} role="option" aria-selected={i === aktiv}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setAktiv(i)}
                  onClick={() => velg(t)}
                  className={"block min-h-12 w-full px-4 py-2 text-left " + (i === aktiv ? "bg-raised" : "")}
                >
                  <div className="font-semibold">{t.tekst}</div>
                  <div className="text-xs text-muted">{t.detalj}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {valgt && (
        <Markor lon={valgt.lon} lat={valgt.lat}>
          <span className="block size-4 rounded-full border-[3px] border-on-action bg-surface" title={valgt.tekst} />
        </Markor>
      )}
    </>
  );
}
