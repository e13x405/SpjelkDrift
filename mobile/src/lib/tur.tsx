// Tilstanden for sjåførens tur: start, stopp, stedstatus og hvor mye som venter på å bli sendt.
// Alt skrives først til telefonen og sendes etterpå, så ingenting går tapt uten dekning.
import type { Adkomst } from "@spjelkdrift/api";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AppState } from "react-native";
import { ETTER_MIN } from "./glemt";
import { erExpoGo, gjenopprettGps, startGps, stoppGps, type GpsModus } from "./gps";
import { dekningAv, kontaktNa, meldKontakt, vedKontakt, type Dekning } from "./kontakt";
import * as lager from "./lager";
import { meld } from "./melding";
import { punkterPaa, type PunktType, type StedPunkt } from "./stedsinfo";
import { ApiFeil, sesongdrift, type Aktivitet, type Grunn, type Rute, type Sted, type Stopp } from "./sesongdrift";
import { hentStopp, holdTur, kanAngre, synkNa } from "./synk";
import { stederMedJobb } from "./jobb";
import { klokke } from "./klokke";

/** Turen til kollegaen som har sagt ja til hjelp. */
export type Hjelper = { tripId: string; navn: string };

/** Det som velges i samme trykk som starter turen. */
export type StartValg = { jobb?: Aktivitet; kanAngres?: boolean };

type TurTilstand = {
  klar: boolean;
  tur: lager.LokalTur | null;
  ruter: Rute[];
  steder: Sted[];
  /** Kode, kort og nummer per sted. Tom for dem som ikke skal se det. */
  adkomst: Record<string, Adkomst>;
  /** Merker noe på et sted, også uten dekning. Gir en funksjon som angrer. */
  merkPunkt: (stedId: string, kind: PunktType, pos: { lat: number; lon: number }) => Promise<() => Promise<void>>;
  /** Punkter og hendelser som ikke er sendt ennå. */
  ventende: number;
  /** Når telefonen fram til serveren, og hvis ikke: mangler den nett, eller kommer ingenting gjennom? */
  dekning: Dekning;
  /** Kommer det gjennom, raskt eller tregt? */
  tilkoblet: boolean;
  modus: GpsModus | null;
  /** Det turen gjelder. Velges før start, gjelder hele turen og huskes til neste. */
  aktivitet: Aktivitet;
  velgAktivitet: (a: Aktivitet) => Promise<void>;
  /** Starter turen. `maal` er et sted sjåføren vil kjøre til utenom ruta. */
  start: (rute: Rute | null, maal?: Sted, hjelper?: Hjelper, valg?: StartValg) => Promise<string | null>;
  /** Kollegaen turen hjelper, eller null. */
  hjelper: Hjelper | null;
  /** Stedet sjåføren har valgt som neste, når hen ikke følger rekkefølgen. */
  valgtSted: string | null;
  velgSted: (siteId: string | null) => void;
  /** Gjør et hvilket som helst sted til neste på turen som pågår. */
  taSted: (sted: Sted) => Promise<void>;
  /** Tar bort turen som om den aldri var startet. Gir false når det er for sent, og turen er sendt. */
  angreStart: () => Promise<boolean>;
  /** Avslutter turen. Har bilen stått lenge, spør den når sjåføren var ferdig. Gir sluttiden. */
  avslutt: () => Promise<string | null>;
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

/** Når sjåføren sist markerte et sted. Da var hen i hvert fall på jobb. */
const SISTE_TRYKK = "siste_trykk";
/**
 * Når turen er slutt (ms). Vanligvis nå, men en glemt tur kan ha stått siden i går, og da ville hele natta blitt timer.
 * Telefonen vet ikke om sjåføren har jobbet til fots der bilen står, så den spør.
 */
async function naarFerdig(turId: string): Promise<number> {
  const na = Date.now();
  const trykk = await lager.lesNokkel<{ tur: string; t: number }>(SISTE_TRYKK);
  const sist = Math.max((await lager.sistKjort(turId)) ?? na, trykk?.tur === turId ? trykk.t : 0);
  if (na - sist < ETTER_MIN * 60_000) return na;
  const d = new Date(sist);
  const kl = klokke(d);
  const dag = d.toDateString() === new Date(na).toDateString() ? "" : `${d.toLocaleDateString("nb-NO", { weekday: "long" })} `;
  return new Promise((svar) =>
    Alert.alert(
      "Når var du ferdig?",
      `Bilen har stått i ro siden ${dag}kl. ${kl}.`,
      [
        { text: `Kl. ${kl}`, isPreferred: true, onPress: () => svar(sist) },
        { text: "Nå", onPress: () => svar(na) },
      ],
      { cancelable: false },
    ),
  );
}

/** Legger det som er merket på telefonen og ikke sendt ennå, oppå stedene fra serveren. */
function medUsendte(steder: Sted[], ko: lager.KoRad[]): Sted[] {
  let ut = steder;
  for (const op of ko) {
    const { site_id, ...p } = JSON.parse(op.body) as StedPunkt & { site_id: string };
    ut = ut.map((s) => {
      if (s.id !== site_id) return s;
      const andre = punkterPaa(s).filter((x) => x.id !== p.id);
      return { ...s, points: op.kind === "punkt" ? [...andre, p] : andre };
    });
  }
  return ut;
}

const TurContext = createContext<TurTilstand | null>(null);

export const tilStopp = (s: Sted): Stopp => ({ site_id: s.id, name: s.name, kind: s.kind, address: s.address, lat: s.lat,
  lon: s.lon, status: "venter", arrived_at: null, left_at: null, activities: [] });

export function TurProvider({ children }: { children: ReactNode }) {
  const [klar, setKlar] = useState(false);
  const [valgtSted, velgSted] = useState<string | null>(null);
  const [hjelping, setHjelping] = useState<(Hjelper & { egen: string }) | null>(null);
  const [tur, setTur] = useState<lager.LokalTur | null>(null);
  const [ruter, setRuter] = useState<Rute[]>([]);
  const [steder, setSteder] = useState<Sted[]>([]);
  const [adkomst, setAdkomst] = useState<Record<string, Adkomst>>({});
  const [ventende, setVentende] = useState(0);
  const [nettOppe, setNettOppe] = useState(true);
  const [kontakt, setKontakt] = useState(kontaktNa);
  const dekning = dekningAv(nettOppe, kontakt);
  const tilkoblet = dekning === "ok" || dekning === "svak";
  const [modus, setModus] = useState<GpsModus | null>(null);
  const [aktivitet, setAktivitet] = useState<Aktivitet>("broyting");

  const lesLokalt = useCallback(async () => {
    setTur(await lager.aktivTur());
    setVentende(await lager.antallVentende());
  }, []);

  const oppfrisk = useCallback(async () => {
    // For seg, så en feil her ikke stopper steder og ruter.
    void sesongdrift
      .adkomst()
      .catch((e) => {
        // Uten tilgang lenger (ny rolle eller modul av) skal adkomsten bort fra telefonen. Uten dekning beholdes den.
        if (e instanceof ApiFeil && (e.status === 401 || e.status === 403)) return {};
        return null;
      })
      .then(async (k) => {
        if (!k) return;
        setAdkomst(k);
        await lager.skrivMellomlager("adkomst", k);
        // Her lå kodene før. De skal ikke bli liggende på telefonen.
        await lager.slettNokkel("portkoder");
      });
    try {
      // Leses før og etter, for et punkt kan bli sendt mens stedene hentes.
      const for_ = await lager.usendteStedPunkter();
      const [fraServer, r] = await Promise.all([sesongdrift.steder(), sesongdrift.ruter()]);
      const s = medUsendte(fraServer, [...for_, ...(await lager.usendteStedPunkter())]);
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
      setHjelping((await lager.lesNokkel<Hjelper & { egen: string }>("hjelper")) ?? null);
      const m = await lager.lesMellomlager();
      setSteder(m.steder);
      setRuter(m.ruter);
      setAdkomst((await lager.lesNokkel<Record<string, Adkomst>>("adkomst")) ?? {});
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
      klar, tur, ruter, steder, adkomst, ventende, dekning, tilkoblet, modus, aktivitet, oppfrisk,
      async velgAktivitet(a) {
        if (a === aktivitet) return;
        setAktivitet(a);
        await lager.skrivMellomlager("aktivitet", a);
      },
      valgtSted, velgSted,
      async taSted(sted) {
        if (!tur) return;
        if (!tur.stops.some((s) => s.site_id === sted.id))
          await lager.endreStopp(tur.id, (t) => [...t.stops, { ...tilStopp(sted), valgt: true }]);
        velgSted(sted.id);
      },
      hjelper: hjelping && hjelping.egen === tur?.id ? hjelping : null,
      async start(rute, maal, hjelper, { jobb = aktivitet, kanAngres = false } = {}) {
        const ny: lager.LokalTur = {
          id: Crypto.randomUUID(),
          started_at: new Date().toISOString(),
          ended_at: null,
          route_id: rute?.id ?? null,
          route_name: rute?.name ?? null,
          stops: rute ? stederMedJobb(rute, steder, jobb).map(tilStopp) : [],
        };
        if (maal && !ny.stops.some((s) => s.site_id === maal.id)) ny.stops.push({ ...tilStopp(maal), valgt: true });
        velgSted(maal?.id ?? null);
        const gps = await startGps(ny.id);
        if (!gps.ok) return gps.melding;
        setModus(gps.modus);
        if (kanAngres) holdTur(ny.id);
        // Starten i køen først. Finnes turen uten den, tror synken at serveren kjenner turen, og punktene blir avvist.
        await lager.leggIKo(ny.id, "start", { id: ny.id, started_at: ny.started_at, route_id: ny.route_id, activity: jobb, helps: hjelper?.tripId });
        await lager.lagreTur(ny);
        const kollega = hjelper ? { ...hjelper, egen: ny.id } : null;
        setHjelping(kollega);
        await lager.skrivMellomlager("hjelper", kollega);
        void synkNa();
        return null;
      },
      async angreStart() {
        // Leses fra telefonen: «Angre» ble laget før turen fantes her.
        const id = (await lager.aktivTur())?.id;
        if (!id || !kanAngre(id)) return false;
        await stoppGps();
        setModus(null);
        setHjelping(null);
        velgSted(null);
        await lager.skrivMellomlager("hjelper", null);
        await lager.forkastTur(id);
        return true;
      },
      async avslutt() {
        if (!tur) return null;
        const ended_at = new Date(await naarFerdig(tur.id)).toISOString();
        await stoppGps();
        setModus(null);
        await lager.leggIKo(tur.id, "avslutt", { ended_at });
        await lager.avsluttLokalt(tur.id, ended_at);
        void synkNa();
        return ended_at;
      },
      async nyttSted(sted) {
        if (!tur) return;
        const id = Crypto.randomUUID();
        const at = new Date().toISOString();
        const stopp: Stopp = { site_id: id, name: sted.name, kind: "annet", address: sted.address, lat: sted.lat,
          lon: sted.lon, status: "besokt", arrived_at: at, left_at: at, activities: [] };
        await lager.leggIKo(tur.id, "nytt_sted", { ...sted, id, at });
        await lager.endreStopp(tur.id, (t) => [...t.stops, stopp]);
        void synkNa();
      },
      async merkPunkt(stedId, kind, pos) {
        const turId = tur?.id;
        const punkt = { id: Crypto.randomUUID(), kind, lat: pos.lat, lon: pos.lon, note: null, created_by: null, created_by_name: null, nvdb_id: null, confirmed: true };
        const lagre = async (op: "punkt" | "slett_punkt") => {
          if (!turId) return;
          const body = op === "punkt" ? { site_id: stedId, id: punkt.id, kind, lat: pos.lat, lon: pos.lon } : { site_id: stedId, id: punkt.id };
          await lager.leggIKo(turId, op, body);
          const oppdatert = (l: Sted[]) => medUsendte(l, [{ seq: 0, trip_id: turId, kind: op, body: JSON.stringify({ ...punkt, site_id: stedId }) }]);
          setSteder(oppdatert);
          await lager.skrivMellomlager("steder", oppdatert((await lager.lesMellomlager()).steder));
          void synkNa();
        };
        await lagre("punkt");
        return () => lagre("slett_punkt");
      },
      async settStatus(siteId, status, at, grunn) {
        if (!tur) return;
        const naa = new Date(at ?? Date.now()).toISOString();
        // I køen først, så et svar fra serveren som tas inn samtidig, ikke setter stedet tilbake.
        await lager.leggIKo(tur.id, "status", { site_id: siteId, status, at: naa, reason: grunn });
        if (at == null) await lager.skrivMellomlager(SISTE_TRYKK, { tur: tur.id, t: Date.now() });
        await lager.endreStopp(tur.id, (t) =>
          t.stops.map((s): Stopp =>
            s.site_id === siteId ? { ...s, status: status ?? "venter", skip_reason: grunn ?? null, left_at: status ? naa : s.left_at } : s,
          ),
        );
        void synkNa();
      },
    }),
    [klar, tur, ruter, steder, adkomst, ventende, dekning, tilkoblet, modus, aktivitet, valgtSted, hjelping, oppfrisk],
  );

  return <TurContext.Provider value={value}>{children}</TurContext.Provider>;
}

export function useTur() {
  const t = useContext(TurContext);
  if (!t) throw new Error("useTur må brukes inni TurProvider");
  return t;
}
