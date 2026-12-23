// Verden rundt telefonene: serveren, bedriften med ruter og folk, og bilene som kjører.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../../server/target/debug/spjelkdrift", import.meta.url));

/** Starter serveren på en ledig port mot DATABASE_URL. Bruker aldri en server som kjører fra før. */
export async function startServer() {
  if (!process.env.DATABASE_URL) throw new Error("Sett DATABASE_URL til en testdatabase");
  if (!existsSync(SERVER)) throw new Error("Bygg serveren først: cd server && cargo build");
  const port = 20_000 + (process.pid % 20_000);
  const env = { ...process.env, COOKIE_SECURE: "false", BIND: `127.0.0.1:${port}`, KART_FLIS_URL: "", NVDB_OBJEKT_URL: "", OSRM_URL: undefined, RUST_LOG: "warn" };
  const epost = `leder-${Date.now()}@sim.test`;
  const laget = spawnSync(SERVER, ["create-org", "--name", "Simulert Brøyting AS", "--admin-email", epost, "--admin-name", "Leder"], { env, encoding: "utf8" });
  const passord = /Engangspassord: (\S+)/.exec(laget.stdout)?.[1];
  if (!passord) throw new Error(`Fikk ikke laget bedriften: ${laget.stderr}`);
  const prosess = spawn(SERVER, ["serve"], { env, stdio: ["ignore", "inherit", "inherit"] });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error("Serveren startet ikke");
    await new Promise((ok) => setTimeout(ok, 100));
  }
  return { url, epost, passord, stopp: () => prosess.kill() };
}

/** Lederen på web: ekte kall, utenom telefonene. */
export class Leder {
  static async logginn(server) {
    const l = new Leder();
    l.url = server.url;
    l.token = (await l.kall("POST", "/api/auth/login", { email: server.epost, password: server.passord, client: "mobil" })).token;
    l.org = (await l.kall("GET", "/api/me")).organizations[0].organization_id;
    return l;
  }
  async raa(metode, sti, body) {
    return fetch(this.url + sti, {
      method: metode,
      headers: { ...(this.token && { authorization: `Bearer ${this.token}` }), ...(this.org && { "x-org-id": this.org }), ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
  }
  async kall(metode, sti, body) {
    const r = await this.raa(metode, sti, body);
    const tekst = await r.text();
    if (!r.ok) throw new Error(`${metode} ${sti}: ${r.status} ${tekst}`);
    return tekst ? JSON.parse(tekst) : null;
  }
  sted = (name, [lat, lon], customer_id, work) => this.kall("POST", "/api/steder", { name, kind: "parkering", lat, lon, customer_id, work });
  /** Kunde som betaler `amount_ore` hver gang et sted er kjørt. */
  async kunde(name, amount_ore) {
    const k = await this.kall("POST", "/api/kunder", { name, kind: "bedrift", email: `${name.replace(" ", "-").toLowerCase()}@sim.test`, notify_visits: true });
    await this.kall("POST", "/api/sesongdrift/avtaler", { customer_id: k.id, name: "Vinter", valid_from: "2020-01-01", lines: [{ kind: "per_tur", amount_ore }] });
    return k;
  }
  rute = (name, steder) => this.kall("POST", "/api/sesongdrift/ruter", { name, site_ids: steder.map((s) => s.id) });
  async sjafor(name) {
    const login = `${name.toLowerCase()}-${Date.now().toString(36)}`;
    const { temp_password } = await this.kall("POST", "/api/org/medlemmer", { login, name, role: "feltarbeider" });
    return { login, passord: temp_password };
  }
  tur = (id) => this.kall("GET", `/api/sesongdrift/turer/${id}`);
}

/** Tilfeldige tall som er like fra gang til gang, så en feil kan kjøres på nytt. */
export function tilfeldig(fro) {
  return () => {
    fro = (fro * 1664525 + 1013904223) >>> 0;
    return fro / 2 ** 32;
  };
}

const M = 111_320;
const FART = 9;
const MAAL_HVERT_MS = 2_000;
/** iPhone samler målingene i bunter når skjermen er av (deferredUpdatesInterval i gps.ts). */
const BUNT_MS = 10_000;

/** En bil med telefonen i holderen. Kjører i rett linje mellom stedene og i ring på plassen. */
export class Bil {
  /** GPS-en ser ikke himmelen: garasje, tett skog, eller telefonen ligger i lomma. */
  gpsBorte = false;
  bunt = [];
  constructor(klokke, telefon, pos, fro = 1) {
    this.klokke = klokke;
    this.r = tilfeldig(fro);
    this.staa(pos);
    this.bruk(telefon);
    klokke.sett(this, () => this.maal(), 0, MAAL_HVERT_MS, true);
    klokke.sett(this, () => this.lever(), 0, BUNT_MS);
  }
  bruk(telefon) {
    this.telefon = telefon;
    telefon.sistKjent = () => this.maaling();
  }
  stopp() {
    this.klokke.fjernAlle(this);
  }
  staa(pos) {
    this.pos = pos;
    this.bane = () => ({ pos, fart: 0 });
  }
  maaling() {
    const s = () => ((this.r() + this.r() - 1) * 4) / M;
    const { pos, fart } = this.bane(this.klokke.na);
    return { t: this.klokke.na, lat: pos[0] + s(), lon: pos[1] + s() * 2, noyaktighet: 5, fart };
  }
  maal() {
    if (!this.gpsBorte && this.telefon.gpsPaa) this.bunt.push(this.maaling());
  }
  lever() {
    this.telefon.gps(this.bunt.splice(0));
  }
  vent(ms) {
    return new Promise((ok) => this.klokke.sett(this, ok, ms));
  }
  minutter(n) {
    return this.vent(n * 60_000);
  }
  async kjor(til) {
    const fra = this.pos;
    const kx = M * Math.cos((til[0] * Math.PI) / 180);
    const ms = (Math.hypot((til[0] - fra[0]) * M, (til[1] - fra[1]) * kx) / FART) * 1000;
    const start = this.klokke.na;
    this.bane = (t) => {
      const k = Math.min(1, (t - start) / ms);
      return { pos: [fra[0] + (til[0] - fra[0]) * k, fra[1] + (til[1] - fra[1]) * k], fart: FART };
    };
    await this.vent(ms);
    this.staa(til);
  }
  /** Brøyter i ring rundt der bilen står. */
  async broyt(min) {
    const midt = this.pos;
    const start = this.klokke.na;
    this.bane = (t) => {
      const v = (t - start) / 6000;
      return { pos: [midt[0] + (12 * Math.sin(v)) / M, midt[1] + (24 * Math.cos(v)) / M], fart: 2 };
    };
    await this.minutter(min);
    this.staa(midt);
  }
}
