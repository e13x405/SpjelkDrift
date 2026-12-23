// En liksom-telefon som kjører appens egen kode (lib/tur.tsx, gps.ts, lager.ts, synk.ts, kjerne.ts) i Node, mot en
// ekte server. Klokka er simulert, så en hel natt tar sekunder. Alt native er byttet ut i native.js.
//
// Det dette IKKE viser: om iPhone faktisk leverer posisjoner med låst skjerm, om appen blir lagt til å sove, og om
// knappene er lette å treffe. Det må prøves på en ekte telefon.
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const her = (f) => fileURLToPath(new URL(f, import.meta.url));

/** Bygger appen én gang til en streng som kjøres på nytt for hver telefon og hver omstart. */
export async function byggApp(apiUrl) {
  const { outputFiles } = await build({
    entryPoints: [her("./appen.jsx")],
    bundle: true,
    write: false,
    format: "iife",
    // push.ts følger med session.tsx, men brukes ikke her.
    logOverride: { "import-is-undefined": "silent" },
    globalName: "appen",
    define: { "process.env.NODE_ENV": '"production"', "process.env.EXPO_PUBLIC_API_URL": JSON.stringify(apiUrl) },
    plugins: [
      {
        name: "native",
        setup: (b) => b.onResolve({ filter: /^(expo-|react-native$)/ }, () => ({ path: her("./native.js") })),
      },
    ],
  });
  return outputFiles[0].text;
}

/** Felles simulert klokke for alle telefonene. Tidtakerne går av i riktig rekkefølge. */
export class Klokke {
  tidtakere = new Map();
  iArbeid = 0;
  venter = 0;
  nr = 0;
  constructor(start) {
    this.na = start;
  }
  /** `lett` er arbeid som ikke rører noen telefon, så ingen trenger å vente på det. */
  sett(eier, fn, ms, hvert = null, lett = false) {
    const id = ++this.nr;
    this.tidtakere.set(id, { eier, fn, naar: this.na + Math.max(0, ms || 0), hvert, lett });
    return id;
  }
  fjernAlle(eier) {
    for (const [id, t] of this.tidtakere) if (t.eier === eier) this.tidtakere.delete(id);
  }
  /** Venter til ingen telefon regner, leser databasen eller snakker med serveren. Tiden står imens. */
  async ro() {
    this.venter++;
    for (let stille = 0; stille < 6; stille = this.iArbeid ? 0 : stille + 1) await new Promise(setImmediate);
    this.venter--;
  }
  /** Som ro(), men lar også sjåførene som venter i ro(), få gjøre seg ferdige først. */
  async alleIRo() {
    for (let stille = 0; stille < 6; stille = this.iArbeid || this.venter ? 0 : stille + 1) await new Promise(setImmediate);
  }
  async til(tid) {
    await this.alleIRo();
    for (;;) {
      let neste = null;
      for (const [id, t] of this.tidtakere) if (t.naar <= tid && (!neste || t.naar < neste.t.naar)) neste = { id, t };
      if (!neste) break;
      this.na = Math.max(this.na, neste.t.naar);
      if (neste.t.hvert != null) neste.t.naar = this.na + neste.t.hvert;
      else this.tidtakere.delete(neste.id);
      neste.t.fn();
      if (!neste.t.lett) await this.alleIRo();
    }
    this.na = tid;
  }
}

/**
 * Hva som skjer med kallene:
 * - god: kommer fram, etter `forsinkelse` ms
 * - ingen: telefonen vet at den ikke har nett
 * - hull: én strek. Ingenting kommer fram, og appen må gi opp selv
 * - tapt_svar: serveren gjør jobben, men svaret kommer aldri tilbake
 * - dobbel: hvert kall kommer fram to ganger samtidig
 * - portal: et åpent nett svarer med sin egen innloggingsside
 * - nede: serveren startes på nytt
 */
export const NETT = ["god", "ingen", "hull", "tapt_svar", "dobbel", "portal", "nede"];

export class Telefon {
  // Dette ligger på telefonen og overlever at appen lukkes.
  hemmelig = new Map();
  filer = new Map();
  sporsmal = [];
  varsler = new Map();
  gpsPaa = false;
  nett = "god";
  forsinkelse = 0;
  /** Så mange ms går klokka på telefonen feil. */
  klokkefeil = 0;
  /** Det GPS-en leverer med en gang den slås på: iPhone gir den siste posisjonen den kjenner. */
  sistKjent = null;
  // Det simuleringen skal kontrollere mot serveren.
  /** tur-id -> tidspunktene appen lagret et punkt for. */
  lagret = new Map();
  /** tur-id -> antall punkter serveren sa var nye. */
  mottatt = new Map();
  kall = [];
  feil = [];

  constructor(navn, klokke, kode) {
    this.navn = navn;
    this.klokke = klokke;
    this.kode = kode;
    this.fil = join(tmpdir(), `spjelk-sim-${process.pid}-${navn.replace(/\W/g, "_")}.db`);
    this.slettFil();
  }

  slettFil() {
    for (const s of ["", "-wal", "-shm"]) rmSync(this.fil + s, { force: true });
  }

  // --- det sjåføren gjør med telefonen ---

  /** Åpner appen. `skjerm: false` er når iPhone vekker den i bakgrunnen for en posisjon. */
  async apne({ skjerm = true } = {}) {
    if (this.prosess) throw new Error(`${this.navn}: appen er alt åpen`);
    const p = (this.prosess = { lyttere: { app: new Set(), nett: new Set() }, henger: new Set() });
    this.oppgaver = new Map();
    this.framme = skjerm;
    const k = this.klokke;
    const { Dato, globalt } = this.omgivelser(p);
    const lag = new Function("telefonen", "globalThis", "Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "fetch", "console", `${this.kode}; return appen;`);
    const appen = lag(this.sett(p), globalt, Dato, globalt.setTimeout, globalt.clearTimeout, globalt.setInterval, globalt.clearInterval, globalt.fetch, globalt.console);
    this.app = appen.app;
    if (skjerm) appen.apne();
    await k.ro();
  }

  /** Appen forsvinner midt i det den holder på med: sveipet bort, stoppet av iPhone eller tomt batteri. */
  async drep() {
    const p = this.prosess;
    if (!p) return;
    this.prosess = null;
    this.app = null;
    this.gpsPaa = false;
    this.klokke.fjernAlle(p);
    p.dod = true;
    await this.klokke.ro();
    p.db?.close();
    p.db = null;
  }

  async settNett(nett, forsinkelse = 0) {
    const for_ = this.nett;
    this.nett = nett;
    this.forsinkelse = forsinkelse;
    if (this.prosess && (for_ === "ingen") !== (nett === "ingen")) this.prosess.lyttere.nett.forEach((f) => f(this.nettstatus()));
    await this.klokke.ro();
  }

  async laas(ned) {
    if (!this.prosess || this.framme === !ned) return;
    this.framme = !ned;
    this.prosess.lyttere.app.forEach((f) => f(this.framme ? "active" : "background"));
    await this.klokke.ro();
  }

  /** Målinger fra GPS-en, levert til appen slik iPhone gjør det. */
  gps(maalinger) {
    if (!this.prosess || !this.gpsPaa || maalinger.length === 0) return;
    const locations = maalinger.map((m) => ({
      timestamp: m.t + this.klokkefeil,
      coords: { latitude: m.lat, longitude: m.lon, accuracy: m.noyaktighet, speed: m.fart, heading: m.retning ?? -1, altitude: null, altitudeAccuracy: null },
    }));
    void this.oppgaver.get("spjelkdrift-gps")({ data: { locations }, error: null }).catch((e) => this.feil.push(e));
  }

  // --- det native.js bruker ---

  /** Telefonen sett fra denne kopien av appen. Er appen drept, kommer det aldri noe svar. */
  sett(p) {
    const tlf = this;
    return Object.create(tlf, {
      utfor: { value: (fn) => tlf.utfor(p, fn) },
      lytt: { value: (hva, fn) => (p.lyttere[hva].add(fn), { remove: () => p.lyttere[hva].delete(fn) }) },
      database: { value: () => tlf.database(p) },
      startGps: { value: () => tlf.utfor(p, () => ((tlf.gpsPaa = true), tlf.sistKjent && tlf.gps([tlf.sistKjent()]))) },
      gpsPaa: { get: () => tlf.gpsPaa, set: (v) => (tlf.gpsPaa = v) },
      framme: { get: () => tlf.framme },
    });
  }

  utfor(p, fn) {
    const k = this.klokke;
    k.iArbeid++;
    return new Promise((ok, feil) =>
      setImmediate(() => {
        k.iArbeid--;
        if (p.dod) return;
        try {
          ok(fn());
        } catch (e) {
          feil(e);
        }
      }),
    );
  }

  settVarsel(id, sekunder) {
    if (sekunder == null) this.varsler.delete(id);
    else this.varsler.set(id, this.klokke.na + sekunder * 1000);
  }

  nettstatus() {
    const oppe = this.nett !== "ingen";
    return { isConnected: oppe, isInternetReachable: oppe };
  }

  database(p) {
    p.db ??= new DatabaseSync(this.fil);
    const kjor = (fn) => this.utfor(p, fn);
    const v = (a) => a.map((x) => x ?? null);
    return {
      execAsync: (sql) => kjor(() => p.db.exec(sql)),
      runAsync: (sql, ...a) =>
        kjor(() => {
          p.db.prepare(sql).run(...v(a));
          if (sql.includes("INTO punkt")) this.noterPunkter(a[0], JSON.parse(a[1]));
        }),
      getFirstAsync: (sql, ...a) => kjor(() => p.db.prepare(sql).get(...v(a)) ?? null),
      getAllAsync: (sql, ...a) => kjor(() => p.db.prepare(sql).all(...v(a))),
    };
  }

  noterPunkter(tur, punkter) {
    const s = this.lagret.get(tur) ?? this.lagret.set(tur, new Set()).get(tur);
    for (const x of punkter) s.add(x.t);
  }

  omgivelser(p) {
    const k = this.klokke;
    const na = () => k.na + this.klokkefeil;
    class Dato extends Date {
      constructor(...a) {
        if (a.length) super(...a);
        else super(na());
      }
      static now() {
        return na();
      }
    }
    const globalt = Object.assign(Object.create(globalThis), {
      Date: Dato,
      setTimeout: (fn, ms) => k.sett(p, fn, ms),
      setInterval: (fn, ms) => k.sett(p, fn, ms, ms),
      clearTimeout: (id) => k.tidtakere.delete(id),
      clearInterval: (id) => k.tidtakere.delete(id),
      fetch: (inn, init) => this.hent(p, inn, init),
      console: { ...console, warn: (...a) => this.logg.push(a.map(String).join(" ")), error: (...a) => this.feil.push(a) },
    });
    return { Dato, globalt };
  }

  logg = [];

  /** Ett kall fra appen, gjennom nettet telefonen har akkurat nå. */
  async hent(p, inn, init) {
    const k = this.klokke;
    const signal = init?.signal ?? inn.signal;
    const kropp = init?.body?.innhold ?? init?.body;
    const req = inn instanceof Request ? inn : new Request(inn, { ...init, signal: undefined, body: kropp });
    const { nett, forsinkelse } = this;
    const avbrutt = new Promise((_, nei) => signal?.addEventListener("abort", () => nei(new DOMException("avbrutt", "AbortError"))));
    avbrutt.catch(() => {});
    // Uten en referanse rydder Node bort et kall som henger, og da når aldri tidsavbruddet i appen fram.
    p.henger.add(inn);
    if (nett === "ingen") return this.utfor(p, () => Promise.reject(new TypeError("Network request failed")));
    if (nett === "hull") return avbrutt;
    if (nett === "portal") return new Response("<html>Logg inn på gjestenettet</html>", { headers: { "content-type": "text/html" } });
    if (nett === "nede") return new Response("Bad Gateway", { status: 502 });
    const send = async (r) => {
      k.iArbeid++;
      try {
        const svar = await fetch(r, { headers: r.headers });
        const data = await svar.arrayBuffer();
        this.noterKall(r, svar.status, data);
        return new Response([204, 205, 304].includes(svar.status) ? null : data, { status: svar.status, headers: { "content-type": svar.headers.get("content-type") ?? "" } });
      } finally {
        k.iArbeid--;
      }
    };
    const kopi = nett === "dobbel" ? req.clone() : null;
    const [svar] = await Promise.all([send(req.clone()), kopi && send(kopi)]);
    if (nett === "tapt_svar") return avbrutt;
    if (forsinkelse) await Promise.race([new Promise((ok) => k.sett(p, ok, forsinkelse)), avbrutt]);
    return p.dod ? new Promise(() => {}) : svar;
  }

  noterKall(req, status, data) {
    const url = new URL(req.url);
    this.kall.push({ t: this.klokke.na, metode: req.method, sti: url.pathname, status });
    const tur = /\/turer\/([^/]+)\/punkter$/.exec(url.pathname)?.[1];
    if (tur && status === 200) this.mottatt.set(tur, (this.mottatt.get(tur) ?? 0) + JSON.parse(new TextDecoder().decode(data)).received);
  }
}
