#!/usr/bin/env node
// Demobedrift til visning: «Mjøsvinter Drift», en hel brøytenatt i Gjøvik og sjåfører som kjører mens du viser.
//
// Alt ligger i en egen bedrift med egne brukere. Andre bedrifter i databasen, også rutene i «Demo Brøyting AS», leses
// og endres aldri. Dataene går gjennom det samme API-et som appen og web bruker, så besøk, avvik, turrapport og beløp
// regnes ut av serveren og ikke av dette skriptet. Se README.md i denne mappen.
//
//   node natt.mjs          legger bedriften inn på nytt (sletter den forrige med samme navn)
//   node natt.mjs kjor     tre sjåfører kjører nå, til du trykker Ctrl+C. Da tas turene deres bort igjen
//   node natt.mjs slett    fjerner bedriften igjen
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const BEDRIFT = "Mjøsvinter Drift";
const DOMENE = "mjosvinter.example";
const LEDER = { navn: "Marit Solli", epost: `marit@${DOMENE}` };
const PROFIL = { name: BEDRIFT, org_number: "999 999 999", address: "Eksempelvegen 1, 2815 Gjøvik", phone: null, email: null };
const SJAFORER = { "Ola Berg": "ola", "Kari Lund": "kari", "Nina Moen": "nina", "Per Haugen": "per", "Jonas Vik": "jonas" };
/** De som kjører under visningen. Ola er ledig, så han kan startes på telefonen. */
const UTE = { Strandsiden: 34, "Hunn og Nord": 47, Kallerud: 22 };

const her = (f) => new URL(f, import.meta.url);
const API = process.env.VISNING_API ?? "http://127.0.0.1:8081";
const PASSORD = process.env.VISNING_PASSORD;
const SERVER = process.env.VISNING_SERVER ?? new URL("../../../server/target/release/spjelkdrift", import.meta.url).pathname;
const { ruter: RUTER } = JSON.parse(readFileSync(her("gjovik.json")));

const MIN = 60_000;
const kr = (n) => n * 100;
/** Kundene. Tallet i gjovik.json er plassen her. */
const KUNDER = [
  { navn: "Torgkvartalet Drift", slag: "bedrift", linjer: [["per_tur", 890, "broyting"], ["per_tur", 540, "stroing"]] },
  { navn: "Elvebredden Borettslag", slag: "bedrift", linjer: [["per_tur", 750, "broyting"], ["per_tur", 420, "stroing"]], work: "begge" },
  { navn: "Solbakkhagen Sameie", slag: "bedrift", linjer: [["per_tur", 690, "broyting"], ["per_tur", 420, "stroing"]] },
  { navn: "Mjøsfronten Eiendom", slag: "bedrift", linjer: [["per_tur", 1450, "broyting"], ["per_tur", 790, "stroing"]] },
  { navn: "Parkbakken Borettslag", slag: "bedrift", linjer: [["per_tur", 780]] },
  { navn: "Strandheim Båtlag", slag: "bedrift", linjer: [["per_tur", 950]] },
  { navn: "Nordre Butikkdrift", slag: "bedrift", linjer: [["per_tur", 1250]] },
  { navn: "Skoleparken Eiendom", slag: "offentlig", linjer: [["fastpris", 48_000]] },
  { navn: "Lia Dekk og Verksted", slag: "bedrift", linjer: [["per_tur", 820]] },
  { navn: "Hunndalen Industripark", slag: "bedrift", linjer: [["per_time", 1350]] },
  { navn: "Sørsiden Logistikk", slag: "bedrift", linjer: [["per_tur", 1190]] },
];
/** Det som gikk annerledes siste natt. */
const HENDELSER = {
  "Brennerigata gårdsplass": { bilde: "ferdig-broytet.jpg" },
  "Strandvegen båtplass": { hopp: "bil_i_veien", bilde: "bil-i-veien.jpg", slag: "bil_i_veien" },
  "Hunnsvegen gårdsplass": { bilde: "skadet-gjerde.jpg", slag: "skade" },
  "Raufossvegen industriplass": { hopp: "last_port" },
  // Sjåføren glemte å trykke «Ferdig». Lederen svarer på det under «Bør sjekkes».
  "Kyrre Grepps gate": { glemt: true },
};

function stopp(tekst) {
  console.error(tekst);
  process.exit(1);
}

// ---------- API ----------
class Bruker {
  static async inn(epost, passord) {
    const b = new Bruker();
    b.token = (await b.kall("POST", "/api/auth/login", { email: epost, password: passord, client: "mobil" })).token;
    const meg = await b.kall("GET", "/api/me");
    b.org = meg.organizations.find((o) => o.organization_name === BEDRIFT)?.organization_id ?? meg.organizations[0].organization_id;
    return b;
  }
  /** Bytter det midlertidige passordet, slik man må første gang. */
  static async ny(epost, midlertidig) {
    const b = await Bruker.inn(epost, midlertidig);
    await b.kall("PUT", "/api/me/passord", { current: midlertidig, new: PASSORD });
    return Bruker.inn(epost, PASSORD);
  }
  async kall(metode, sti, kropp, type = "application/json") {
    const r = await fetch(API + sti, {
      method: metode,
      headers: { ...(this.token && { authorization: `Bearer ${this.token}` }), ...(this.org && { "x-org-id": this.org }), ...(kropp && { "content-type": type }) },
      body: kropp && (type === "application/json" ? JSON.stringify(kropp) : kropp),
    });
    const tekst = await r.text();
    if (!r.ok) throw new Error(`${metode} ${sti}: ${r.status} ${tekst}`);
    return tekst ? JSON.parse(tekst) : null;
  }
  async punkter(tur, punkter) {
    for (let i = 0; i < punkter.length; i += 900) await this.kall("POST", `/api/sesongdrift/turer/${tur}/punkter`, { points: punkter.slice(i, i + 900) });
  }
}

// ---------- Databasen (bare for å fjerne og datere vår egen bedrift) ----------
function sql(tekst) {
  const [cmd, ...arg] = (process.env.VISNING_PSQL ?? `psql ${process.env.DATABASE_URL ?? stopp("Sett DATABASE_URL (eier av databasen) eller VISNING_PSQL.")}`).split(" ");
  const r = spawnSync(cmd, [...arg, "-v", "ON_ERROR_STOP=1", "-qAt"], { input: tekst, encoding: "utf8" });
  if (r.error || r.status !== 0) stopp(`Databasen svarte ikke som ventet: ${r.error?.message ?? r.stderr}`);
  return r.stdout.trim();
}
/** Bedriften som skriptet selv har laget: riktig navn, og bare medlemmer med våre adresser. */
const VAR = `SELECT o.id FROM organizations o WHERE o.name = '${BEDRIFT}'
  AND EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.organization_id = o.id AND u.email = '${LEDER.epost}')
  AND NOT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.organization_id = o.id AND u.email::text NOT LIKE '%@${DOMENE}')`;

function slett() {
  const [alle, vare] = sql(`SELECT (SELECT count(*) FROM organizations WHERE name = '${BEDRIFT}') || ' ' || (SELECT count(*) FROM (${VAR}) v)`).split(" ").map(Number);
  if (alle !== vare) stopp(`Det finnes en bedrift som heter «${BEDRIFT}» med andre brukere enn våre. Rører den ikke.`);
  sql(`BEGIN;
    CREATE TEMP TABLE vaar AS ${VAR};
    -- Turene og stedene først: besøkene peker på stedene.
    DELETE FROM trips WHERE organization_id IN (SELECT id FROM vaar);
    DELETE FROM routes WHERE organization_id IN (SELECT id FROM vaar);
    DELETE FROM sites WHERE organization_id IN (SELECT id FROM vaar);
    DELETE FROM organizations WHERE id IN (SELECT id FROM vaar);
    DELETE FROM users u WHERE u.email::text LIKE '%@${DOMENE}' AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id);
    COMMIT;`);
  return vare;
}

/** Turene fra «kjor» begynner slik, så de kan tas bort igjen uten å røre noe annet. */
const KJOR_ID = "0de30000";
const ryddKjor = () => sql(`DELETE FROM trips WHERE id::text LIKE '${KJOR_ID}-%' AND organization_id IN (${VAR})`);

// ---------- Kjøringen ----------
/** Like tall hver gang, så demoen ser lik ut etter en ny innlegging. */
function tilfeldig(fro) {
  return () => (fro = (fro * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const M = 111_320;
const KX = M * Math.cos((60.79 * Math.PI) / 180);
const avstand = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * M);

/** En hel tur som punkter hvert 5. sekund, og når bilen kom til og dro fra hvert sted. */
function kjoretur(rute, start, fro, { stroing = false, hopp = () => false } = {}) {
  const r = tilfeldig(fro);
  const punkter = [];
  const steder = [];
  let t = start;
  let sist = rute.steder[0].vei[0];
  let nestePunkt = start;
  const maal = (p, fart, retning) =>
    punkter.push({ t: new Date(nestePunkt).toISOString(), lat: p[1] + ((r() - 0.5) * 2) / M, lon: p[0] + ((r() - 0.5) * 2) / KX, accuracy_m: 4 + r() * 3, speed_mps: fart, heading: retning });
  const kjor = (linje, fart) => {
    for (const til of linje) {
      const ms = (avstand(sist, til) / fart) * 1000;
      const retning = ((Math.atan2((til[0] - sist[0]) * KX, (til[1] - sist[1]) * M) * 180) / Math.PI + 360) % 360;
      while (ms > 0 && nestePunkt <= t + ms) {
        const k = (nestePunkt - t) / ms;
        maal([sist[0] + (til[0] - sist[0]) * k, sist[1] + (til[1] - sist[1]) * k], fart, retning);
        nestePunkt += 5000;
      }
      t += ms;
      sist = til;
    }
  };
  const staa = (ms) => {
    for (; nestePunkt <= t + ms; nestePunkt += 5000) maal(sist, 0, 0);
    t += ms;
  };
  staa(2 * MIN);
  for (const s of rute.steder) {
    kjor(s.vei, 7 + r() * 2);
    const inn = t;
    if (hopp(s)) {
      // Kommer ikke til: står i innkjørselen, ser og tar bilde.
      staa(100_000);
    } else {
      const lengde = Math.max(avstandLangs(s.broyt), 1);
      const mal = (stroing ? 2.5 : Math.min(19, 6 + lengde / 55)) * (0.92 + r() * 0.16) * MIN;
      const runder = Math.max(1, Math.round((mal / 1000) * 2.4 / lengde));
      for (let i = 0; i < runder; i++) kjor(i % 2 ? [...s.broyt].reverse() : s.broyt, (runder * lengde * 1000) / mal);
      staa(25_000);
    }
    steder.push({ sted: s, inn, ut: t });
  }
  kjor(rute.hjem, 9);
  staa(MIN);
  return { punkter, steder, start, slutt: t };
}
const avstandLangs = (l) => l.slice(1).reduce((s, p, i) => s + avstand(l[i], p), 0);

const iso = (ms) => new Date(ms).toISOString();
/** Klokkeslett i norsk tid, `dager` dager siden. */
function norsk(dager, time, minutt) {
  const dag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(Date.now() - dager * 24 * 60 * MIN);
  const utc = Date.parse(`${dag}T${String(time).padStart(2, "0")}:${String(minutt).padStart(2, "0")}:00Z`);
  const vist = Date.parse(`${new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo", dateStyle: "short", timeStyle: "medium" }).format(utc).replace(" ", "T")}Z`);
  return utc - (vist - utc);
}

async function leggInnTur(b, rute, tur, { aktivitet, hendelser = {} }) {
  const id = randomUUID();
  await b.kall("POST", "/api/sesongdrift/turer", { id, started_at: iso(tur.start), route_id: rute.id, activity: aktivitet });
  await b.punkter(id, tur.punkter);
  for (const { sted, ut } of tur.steder) {
    const h = hendelser[sted.navn] ?? {};
    if (!h.glemt) await b.kall("PUT", `/api/sesongdrift/turer/${id}/steder/${sted.id}`, { status: h.hopp ? "hoppet_over" : "ferdig", at: iso(ut), reason: h.hopp });
    const fil = h.bilde && her(`bilder/${h.bilde}`);
    if (fil && existsSync(fil)) {
      // Uten slag er bildet bare et bevis på jobben. Med nål i kartet ville det stått som et avvik under «Bør ordnes».
      const [lon, lat] = h.hopp ? sted.vei.at(-1) : sted.broyt.at(-1);
      const q = new URLSearchParams({ id: randomUUID(), site_id: sted.id, at: iso(ut - 20_000), ...(h.slag && { kind: h.slag, lat, lon }) });
      await b.kall("POST", `/api/sesongdrift/turer/${id}/bilder?${q}`, readFileSync(fil), "image/jpeg");
    }
  }
  await b.kall("POST", `/api/sesongdrift/turer/${id}/avslutt`, { ended_at: iso(tur.slutt) });
  return id;
}

async function leggInn() {
  if (!existsSync(SERVER)) stopp(`Fant ikke serverprogrammet (${SERVER}). Bygg det, eller sett VISNING_SERVER.`);
  if (await fetch(`${API}/api/health`).then((r) => !r.ok, () => true)) stopp(`Serveren svarer ikke på ${API}. Sett VISNING_API.`);
  if (slett()) console.log("Fjernet forrige utgave.");

  const laget = spawnSync(SERVER, ["create-org", "--name", BEDRIFT, "--admin-email", LEDER.epost, "--admin-name", LEDER.navn], { encoding: "utf8" });
  const engangs = /Engangspassord: (\S+)/.exec(laget.stdout)?.[1];
  if (!engangs) stopp(`Fikk ikke laget bedriften: ${laget.stderr}`);
  const leder = await Bruker.ny(LEDER.epost, engangs);
  await leder.kall("PUT", "/api/org/modules/sesongdrift", { enabled: true });
  await leder.kall("PUT", "/api/org/profil", PROFIL);
  await leder.kall("PUT", "/api/org/logo", readFileSync(her("bilder/logo.png")), "image/png");

  const folk = {};
  for (const [navn, kort] of Object.entries(SJAFORER)) {
    const { member, temp_password } = await leder.kall("POST", "/api/org/medlemmer", { login: `${kort}@${DOMENE}`, name: navn, role: "feltarbeider" });
    folk[navn] = Object.assign(await Bruker.ny(`${kort}@${DOMENE}`, temp_password), { id: member.id });
  }
  const sesong = `${new Date(norsk(0, 12, 0)).getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1}`;
  const kunder = [];
  for (const [i, k] of KUNDER.entries()) {
    const { id } = await leder.kall("POST", "/api/kunder", { name: k.navn, kind: k.slag, customer_number: String(10010 + i * 10), notify_visits: false });
    await leder.kall("POST", "/api/sesongdrift/avtaler", {
      customer_id: id,
      name: `Vinter ${sesong}/${String((+sesong + 1) % 100).padStart(2, "0")}`,
      valid_from: `${sesong}-11-01`,
      valid_to: `${+sesong + 1}-04-30`,
      lines: k.linjer.map(([kind, belop, activity]) => ({ kind, amount_ore: kr(belop), activity })),
    });
    kunder.push(id);
  }
  for (const rute of RUTER) {
    for (const s of rute.steder) {
      const sted = await leder.kall("POST", "/api/steder", { name: s.navn, kind: "parkering", geometry: { type: "Polygon", coordinates: [s.flate] }, radius_m: 15, customer_id: kunder[s.kunde] });
      s.id = sted.id;
    }
    rute.id = (await leder.kall("POST", "/api/sesongdrift/ruter", { name: rute.navn, site_ids: rute.steder.map((s) => s.id), assignment: { user_id: folk[rute.sjafor].id, equipment_id: null } })).id;
  }
  const finn = (navn) => RUTER.flatMap((r) => r.steder).find((s) => s.navn === navn);
  const punkt = (navn, kind, [lon, lat], note) => leder.kall("POST", `/api/steder/${finn(navn).id}/punkter`, { kind, lat, lon, note });
  await punkt("Brennerigata gårdsplass", "snoplass", finn("Brennerigata gårdsplass").flate[0], "Legg snøen her, ikke mot gjerdet");
  await punkt("Huntonstranda stor plass", "snoplass", finn("Huntonstranda stor plass").flate[2], "Innerst mot vannet");
  await punkt("Parkgata sør", "kant", finn("Parkgata sør").broyt.at(-1), "Høy kantstein");
  await leder.kall("PUT", `/api/steder/${finn("Raufossvegen industriplass").id}/portkode`, { code: "4471" });

  // Siste natt er i dag når den er over, ellers i går. Tre snøfall før det, så rutene har en vanlig tid.
  const siste = Date.now() > norsk(0, 8, 0) ? 0 : 1;
  for (const [n, dager] of [siste + 15, siste + 9, siste + 4, siste].entries()) {
    const natt = dager === siste;
    await Promise.all(
      RUTER.map(async (rute, i) => {
        const b = folk[rute.sjafor];
        const hendelser = natt ? HENDELSER : { [rute.steder[(i + n) % rute.steder.length].navn]: i === n ? { hopp: "allerede_ryddet" } : {} };
        const tur = kjoretur(rute, norsk(dager, 3, 5 + i * 9 + n * 4), 100 * n + i + 1, { hopp: (s) => !!hendelser[s.navn]?.hopp });
        const id = await leggInnTur(b, rute, tur, { aktivitet: "broyting", hendelser });
        // Tiden på de gamle snøfallene er godkjent. Bare siste natt venter på lederen.
        const perTime = tur.steder.filter(({ sted }) => KUNDER[sted.kunde].linjer[0][0] === "per_time" && !hendelser[sted.navn]?.hopp);
        if (!natt) await leder.kall("PUT", "/api/sesongdrift/a-fakturere/tid", { visits: perTime.map(({ sted, inn, ut }) => ({ trip_id: id, site_id: sted.id, minutes: Math.round((ut - inn) / MIN) })) });
        // Ola strør sentrum etterpå.
        if (rute.navn === "Sentrum" && n % 2) await leggInnTur(b, rute, kjoretur(rute, tur.slutt + 12 * MIN, 900 + n, { stroing: true }), { aktivitet: "stroing" });
      }),
    );
    console.log(`Lagt inn natt til ${new Intl.DateTimeFormat("nb-NO", { timeZone: "Europe/Oslo", weekday: "long", day: "numeric", month: "long" }).format(norsk(dager, 6, 0))}.`);
  }
  console.log(`\nKlar. Leder: ${LEDER.epost}. Sjåfør til telefonen: ola@${DOMENE}. Passordet er det du valgte.`);
  console.log("Start sjåførene rett før visningen: node natt.mjs kjor");
}

// ---------- Kjører mens du viser ----------
async function kjor() {
  const leder = await Bruker.inn(LEDER.epost, PASSORD).catch(() => stopp("Fikk ikke logget inn. Legg inn bedriften først: node natt.mjs"));
  ryddKjor();
  const ruter = await leder.kall("GET", "/api/sesongdrift/ruter");
  const steder = await leder.kall("GET", "/api/steder");
  const ute = [];
  for (const [navn, minutter] of Object.entries(UTE)) {
    const rute = RUTER.find((r) => r.navn === navn);
    rute.id = ruter.find((r) => r.name === navn).id;
    for (const s of rute.steder) s.id = steder.find((x) => x.name === s.navn).id;
    const b = await Bruker.inn(`${SJAFORER[rute.sjafor]}@${DOMENE}`, PASSORD);
    const start = Date.now() - minutter * MIN;
    const bil = { b, rute, tur: kjoretur(rute, start, 7 * minutter), id: KJOR_ID + randomUUID().slice(8), sendt: 0, ferdig: 0 };
    await b.kall("POST", "/api/sesongdrift/turer", { id: bil.id, started_at: iso(start), route_id: rute.id, activity: "broyting" });
    ute.push(bil);
  }
  const send = async (bil) => {
    if (bil.over) return;
    const na = Date.now();
    const til = bil.tur.punkter.findIndex((p) => Date.parse(p.t) > na);
    const nye = bil.tur.punkter.slice(bil.sendt, til < 0 ? undefined : til);
    if (nye.length) await bil.b.punkter(bil.id, nye);
    bil.sendt += nye.length;
    for (; bil.tur.steder[bil.ferdig]?.ut <= na; bil.ferdig++) {
      const { sted, ut } = bil.tur.steder[bil.ferdig];
      await bil.b.kall("PUT", `/api/sesongdrift/turer/${bil.id}/steder/${sted.id}`, { status: "ferdig", at: iso(ut) });
      console.log(`${bil.rute.sjafor}: ${sted.navn} ferdig`);
    }
    if (na > bil.tur.slutt) await avslutt(bil);
  };
  const avslutt = async (bil) => {
    if (bil.over) return;
    await bil.b.kall("POST", `/api/sesongdrift/turer/${bil.id}/avslutt`, { ended_at: iso(Math.min(Date.now(), bil.tur.slutt)) });
    bil.over = true;
  };
  let slutt = false;
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => (slutt = true));
  console.log("Tre sjåfører er ute. Trykk Ctrl+C når visningen er over.");
  while (!slutt && ute.some((b) => !b.over)) {
    // Et brudd i nettet skal ikke stoppe visningen. Punktene sendes i neste runde.
    await Promise.all(ute.map((b) => send(b).catch((e) => console.error(`${b.rute.sjafor}: ${e.message}`))));
    await new Promise((ok) => setTimeout(ok, 4000));
  }
  if (slutt) {
    // Halve turer ville stått som «Bør ordnes» og som siste brøyting neste gang.
    ryddKjor();
    console.log("\nTurene er tatt bort, og demoen er som før visningen.");
  }
}

const valg = process.argv[2] ?? "legg-inn";
if (valg === "slett") console.log(slett() ? "Fjernet." : "Fant ingenting å fjerne.");
else if (!["legg-inn", "kjor"].includes(valg)) stopp("Bruk: node natt.mjs [kjor|slett]");
else if ((PASSORD ?? "").length < 8) stopp("Sett VISNING_PASSORD (minst 8 tegn). Det blir passordet til alle brukerne i demobedriften.");
else await (valg === "kjor" ? kjor() : leggInn());
