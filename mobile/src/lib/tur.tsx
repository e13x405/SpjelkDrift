// Tilstanden for sjåførens tur: start, stopp, stedstatus og hvor mye som venter på å bli sendt.
// Alt skrives først til telefonen og sendes etterpå, så ingenting går tapt uten dekning.
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { erExpoGo, gjenopprettGps, startGps, stoppGps, type GpsModus } from "./gps";
import { dekningAv, kontaktNa, meldKontakt, vedKontakt, type Dekning } from "./kontakt";
import * as lager from "./lager";
import { meld } from "./melding";
import { sesongdrift, type Aktivitet, type Grunn, type Rute, type Sted, type Stopp } from "./sesongdrift";
import { hentStopp, synkNa } from "./synk";

/** Turen til kollegaen som har sagt ja til hjelp. */
export type Hjelper = { tripId: string; navn: string };

type TurTilstand = {
  klar: boolean;
  tur: lager.LokalTur | null;
  ruter: Rute[];
  steder: Sted[];
  /** Punkter og hendelser som ikke er sendt ennå. */
  ventende: number;
  /** Når telefonen fram til serveren, og hvis ikke: mangler den nett, eller kommer ingenting gjennom? */
  dekning: Dekning;
  /** Kommer det gjennom, raskt eller tregt? */
  tilkoblet: boolean;
  modus: GpsModus | null;
  /** Det sjåføren gjør nå. Huskes til neste tur. */
  aktivitet: Aktivitet;
  velgAktivitet: (a: Aktivitet) => Promise<void>;
  /** Når sjåføren byttet aktivitet på denne turen (ms), eller 0. */
  aktivitetFra: number;
  /** Starter turen. `maal` er et sted sjåføren vil kjøre til utenom ruta. */
  start: (rute: Rute | null, maal?: Sted, hjelper?: Hjelper) => Promise<string | null>;
  /** Kollegaen turen hjelper, eller null. */
  hjelper: Hjelper | null;
  /** Stedet sjåføren har valgt som neste, når hen ikke følger rekkefølgen. */
  valgtSted: string | null;
  velgSted: (siteId: string | null) => void;
  /** Gjør et hvilket som helst sted til neste på turen som pågår. */
  taSted: (sted: Sted) => Promise<void>;
  avslutt: () => Promise<void>;
  /** `at` er når det skjedde, hvis det ikke er nå. */
  settStatus: (siteId: string, status: "ferdig" | "hoppet_over" | null, at?: number, grunn?: Grunn) => Promise<void>;
  oppfrisk: () => Promise<void>;
  /** Lagrer et sted der sjåføren står, også uten dekning. */
  nyttSted: (sted: { name: string; address: string | null; lat: number; lon: number; add_to_route: boolean }) => Promise<void>;
};

/** Lengre enn dette uten punkter betyr at GPS-en har vært borte (det kommer ellers ett i minuttet). */
const HULL_MS = 3 * 60_000;

/** Sier ærlig fra hvis deler av turen mangler, f.eks. etter at appen har vært lukket. */
async function varsleOmHull(turId: string) {
  const sist = await lager.sistePunktTid(turId);
  if (sist == null || Date.now() - sist < HULL_MS) return;
  meld({
    tekst: `GPS var av i ${Math.round((Date.now() - sist) / 60_000)} min`,
    undertekst: erExpoGo ? "I Expo Go må appen være framme under turen" : "Turen registreres igjen nå",
    tone: "venter",
    plass: "topp",
  });
}

const TurContext = createContext<TurTilstand | null>(null);

const tilStopp = (s: Sted): Stopp => ({ site_id: s.id, name: s.name, kind: s.kind, address: s.address, lat: s.lat,
  lon: s.lon, status: "venter", arrived_at: null, left_at: null, activities: [] });

function stoppFraRute(rute: Rute | null, steder: Sted[]): Stopp[] {
  if (!rute) return [];
  const etterId = new Map(steder.map((s) => [s.id, s]));
  return rute.site_ids.flatMap((id) => {
    const s = etterId.get(id);
    if (!s) return [];
    return [tilStopp(s)];
  });
}

export function TurProvider({ children }: { children: ReactNode }) {
  const [klar, setKlar] = useState(false);
  const [valgtSted, velgSted] = useState<string | null>(null);
  const [hjelping, setHjelping] = useState<(Hjelper & { egen: string }) | null>(null);
  const [tur, setTur] = useState<lager.LokalTur | null>(null);
  const [ruter, setRuter] = useState<Rute[]>([]);
  const [steder, setSteder] = useState<Sted[]>([]);
  const [ventende, setVentende] = useState(0);
  const [nettOppe, setNettOppe] = useState(true);
  const [kontakt, setKontakt] = useState(kontaktNa);
  const dekning = dekningAv(nettOppe, kontakt);
  const tilkoblet = dekning === "ok" || dekning === "svak";
  const [modus, setModus] = useState<GpsModus | null>(null);
  const [aktivitet, setAktivitet] = useState<Aktivitet>("broyting");
  const [byttet, setByttet] = useState<{ turId: string; t: number } | null>(null);

  const lesLokalt = useCallback(async () => {
    setTur(await lager.aktivTur());
    setVentende(await lager.antallVentende());
  }, []);

  const oppfrisk = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([sesongdrift.steder(), sesongdrift.ruter()]);
      setSteder(s);
      setRuter(r);
      await lager.skrivMellomlager("steder", s);
      await lager.skrivMellomlager("ruter", r);
    } catch {
      // Uten dekning brukes mellomlageret.
    }
    void synkNa();
  }, []);

  // Oppstart: les turen fra telefonen og fortsett GPS hvis en tur pågår.
  useEffect(() => {
    (async () => {
      const sist = await lager.lesNokkel<Aktivitet>("aktivitet");
      if (sist) setAktivitet(sist);
      setByttet(await lager.lesNokkel<{ turId: string; t: number }>("aktivitet_byttet"));
      setHjelping((await lager.lesNokkel<Hjelper & { egen: string }>("hjelper")) ?? null);
      const m = await lager.lesMellomlager();
      setSteder(m.steder);
      setRuter(m.ruter);
      await lesLokalt();
      const aktiv = await lager.aktivTur();
      if (aktiv) {
        await varsleOmHull(aktiv.id);
        setModus(await gjenopprettGps(aktiv.id).catch(() => null));
      }
      setKlar(true);
      void oppfrisk();
    })();
    return lager.vedEndring(() => void lesLokalt());
  }, [lesLokalt, oppfrisk]);

  // Send når nettet kommer tilbake, når appen kommer i forgrunnen, og jevnlig under tur.
  useEffect(() => {
    const erOppe = (s: Network.NetworkState) => s.isConnected !== false && s.isInternetReachable !== false;
    // Lytteren sier bare fra om endringer, så statusen leses også ved oppstart.
    void Network.getNetworkStateAsync().then((s) => setNettOppe(erOppe(s))).catch(() => {});
    const nett = Network.addNetworkStateListener((s) => {
      setNettOppe(erOppe(s));
      if (erOppe(s)) void synkNa();
    });
    const avKontakt = vedKontakt(setKontakt);
    const app = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      void synkNa();
      // iOS og Android kan stoppe GPS-en mens appen er borte, så den startes igjen her.
      void lager.aktivTur().then(async (aktiv) => {
        if (!aktiv) return;
        await varsleOmHull(aktiv.id);
        setModus(await gjenopprettGps(aktiv.id));
      }).catch(() => {});
    });
    return () => {
      nett.remove();
      avKontakt();
      app.remove();
    };
  }, []);

  // Er kontakten borte eller treg, prøver vi igjen selv, så skjermen ikke sier det lenger enn det er sant.
  useEffect(() => {
    if (kontakt === "god" || !nettOppe) return;
    const id = setInterval(() => {
      if (AppState.currentState !== "active") return;
      sesongdrift.aktivTur().then(synkNa).catch(() => {});
    }, 20_000);
    return () => clearInterval(id);
  }, [kontakt, nettOppe]);

  // Uten nett er de gamle feilene uten betydning når det kommer tilbake.
  useEffect(() => {
    if (nettOppe) meldKontakt(0);
  }, [nettOppe]);

  // Sier fra når dekningen er tilbake, men ikke etter korte blaff.
  const borteFra = useRef<number | null>(null);
  useEffect(() => {
    if (!tilkoblet) {
      borteFra.current ??= Date.now();
      return;
    }
    if (borteFra.current != null && Date.now() - borteFra.current > 15_000)
      meld({ tekst: "Dekningen er tilbake", undertekst: "Det som er lagret, sendes nå", plass: "topp" });
    borteFra.current = null;
  }, [tilkoblet]);

  useEffect(() => {
    if (!tur) return;
    const id = setInterval(() => void hentStopp(tur.id), 60_000);
    return () => clearInterval(id);
  }, [tur?.id]);

  const value = useMemo<TurTilstand>(
    () => ({
      klar, tur, ruter, steder, ventende, dekning, tilkoblet, modus, aktivitet, oppfrisk,
      async velgAktivitet(a) {
        if (a === aktivitet) return;
        setAktivitet(a);
        await lager.skrivMellomlager("aktivitet", a);
        if (!tur) return;
        const t = Date.now();
        setByttet({ turId: tur.id, t });
        await lager.skrivMellomlager("aktivitet_byttet", { turId: tur.id, t });
        await lager.leggIKo(tur.id, "aktivitet", { activity: a, at: new Date(t).toISOString() });
        void synkNa();
      },
      aktivitetFra: byttet && byttet.turId === tur?.id ? byttet.t : 0,
      valgtSted, velgSted,
      async taSted(sted) {
        if (!tur) return;
        if (!tur.stops.some((s) => s.site_id === sted.id))
          await lager.settStopp(tur.id, [...tur.stops, { ...tilStopp(sted), valgt: true }]);
        velgSted(sted.id);
      },
      hjelper: hjelping && hjelping.egen === tur?.id ? hjelping : null,
      async start(rute, maal, hjelper) {
        const ny: lager.LokalTur = {
          id: Crypto.randomUUID(),
          started_at: new Date().toISOString(),
          ended_at: null,
          route_id: rute?.id ?? null,
          route_name: rute?.name ?? null,
          stops: stoppFraRute(rute, steder),
        };
        if (maal && !ny.stops.some((s) => s.site_id === maal.id)) ny.stops.push({ ...tilStopp(maal), valgt: true });
        velgSted(maal?.id ?? null);
        const gps = await startGps(ny.id);
        if (!gps.ok) return gps.melding;
        setModus(gps.modus);
        await lager.lagreTur(ny);
        const kollega = hjelper ? { ...hjelper, egen: ny.id } : null;
        setHjelping(kollega);
        await lager.skrivMellomlager("hjelper", kollega);
        await lager.leggIKo(ny.id, "start", { id: ny.id, started_at: ny.started_at, route_id: ny.route_id, activity: aktivitet, helps: hjelper?.tripId });
        void synkNa();
        return null;
      },
      async avslutt() {
        if (!tur) return;
        await stoppGps();
        setModus(null);
        const ended_at = new Date().toISOString();
        // Leses på nytt, så det sjåføren markerte rett før, blir med.
        await lager.lagreTur({ ...((await lager.hentTur(tur.id)) ?? tur), ended_at });
        await lager.leggIKo(tur.id, "avslutt", { ended_at });
        void synkNa();
      },
      async nyttSted(sted) {
        if (!tur) return;
        const id = Crypto.randomUUID();
        const at = new Date().toISOString();
        const stopp: Stopp = { site_id: id, name: sted.name, kind: "annet", address: sted.address, lat: sted.lat,
          lon: sted.lon, status: "besokt", arrived_at: at, left_at: at, activities: [] };
        await lager.leggIKo(tur.id, "nytt_sted", { ...sted, id, at });
        await lager.settStopp(tur.id, [...tur.stops, stopp]);
        void synkNa();
      },
      async settStatus(siteId, status, at, grunn) {
        if (!tur) return;
        const naa = new Date(at ?? Date.now()).toISOString();
        // Leses på nytt, så to raske trykk etter hverandre ikke overskriver hverandre.
        const stops = ((await lager.hentTur(tur.id)) ?? tur).stops.map((s): Stopp =>
          s.site_id === siteId ? { ...s, status: status ?? "venter", skip_reason: grunn ?? null, left_at: status ? naa : s.left_at } : s,
        );
        await lager.settStopp(tur.id, stops);
        await lager.leggIKo(tur.id, "status", { site_id: siteId, status, at: naa, reason: grunn });
        void synkNa();
      },
    }),
    [klar, tur, ruter, steder, ventende, dekning, tilkoblet, modus, aktivitet, byttet, valgtSted, hjelping, oppfrisk],
  );

  return <TurContext.Provider value={value}>{children}</TurContext.Provider>;
}

export function useTur() {
  const t = useContext(TurContext);
  if (!t) throw new Error("useTur må brukes inni TurProvider");
  return t;
}
