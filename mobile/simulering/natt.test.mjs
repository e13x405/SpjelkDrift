// En hel brøytenatt på liksom: ti sjåfører samtidig, med alt som går galt i virkeligheten. Telefonene kjører appens
// egen kode mot en ekte server (se telefon.mjs). Etterpå skal serveren vise det som faktisk skjedde, hverken mer
// eller mindre. Kjøres med `pnpm --filter @spjelkdrift/mobil simuler`.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { byggApp, Klokke, Telefon } from "./telefon.mjs";
import { Bil, Leder, startServer } from "./verden.mjs";

const T = 3600_000;
const MIN = 60_000;
const HJEM = [60.795, 10.69];
/** Rutene ligger langt nok fra hverandre til at ingen kjører forbi en annens steder. */
const plass = (rute, nr) => [60.8 + rute * 0.02, 10.6 + nr * 0.012];
const PRIS = 50_000;
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xd9]);

let server, leder, klokke, kode;
const telefoner = [];
const turer = {};

async function telefon(navn, konto) {
  const t = new Telefon(navn, klokke, kode);
  telefoner.push(t);
  await t.apne();
  assert.equal(await t.app.okt.signIn(konto.login, konto.passord), null);
  await klokke.ro();
  await t.app.tur.oppfrisk();
  await klokke.ro();
  return t;
}

/** Starter ruta slik startskjermen gjør, og gir tur-id-en. */
async function startRute(t, rute, hjelper) {
  const r = rute && t.app.tur.ruter.find((x) => x.id === rute.id);
  assert.ok(!rute || r, `${t.navn} har ikke ruta på telefonen`);
  assert.equal(await t.app.tur.start(r ?? null, undefined, hjelper), null);
  await klokke.ro();
  return t.app.tur.tur.id;
}
const ferdig = async (t, sted) => {
  await t.app.tur.settStatus(sted.id, "ferdig");
  await klokke.ro();
};
async function tabilde(t, tur, sted) {
  const fil = `file:///dokumenter/bilder/${Math.random()}.jpg`;
  t.filer.set(fil, JPEG);
  const b = { site_id: sted?.id ?? null, at: new Date(klokke.na).toISOString(), kind: "skade", punkt: sted && { lat: sted.pos[0] + 0.0002, lon: sted.pos[1] } };
  return t.app.kjerne.lagreTurbilde(tur, b, fil);
}
const status = (tur, sted) => tur.stops.find((s) => s.site_id === sted.id);

before(async () => {
  server = await startServer();
  leder = await Leder.logginn(server);
  for (const m of ["sesongdrift"]) await leder.kall("PUT", `/api/org/modules/${m}`, { enabled: true });
  kode = await byggApp(server.url);
  await kjorNatta();
});
after(() => {
  telefoner.forEach((t) => t.slettFil());
  // Vil du se natta i nettleseren etterpå: start serveren og web mot samme database, og logg inn som lederen.
  if (process.env.SIM_VIS) console.log(`Leder: ${server.epost} ${server.passord}`);
  server?.stopp();
});

const ruter = [];
async function kjorNatta() {
  const slutt = Date.now() - MIN;
  klokke = new Klokke(slutt - 26 * T);
  for (let r = 0; r < 9; r++) {
    const kunde = await leder.kunde(`Kunde ${r}`, PRIS);
    const steder = [];
    for (let n = 0; n < 5; n++) steder.push({ ...(await leder.sted(`Sted ${r}.${n}`, plass(r, n), kunde.id)), pos: plass(r, n) });
    // Rute 0 har også et sted som bare skal strøs. Per brøyter, så det skal ikke være med på turen hans.
    const stros = r === 0 ? [await leder.sted("Bare strøing", plass(r, 5), kunde.id, "stroing")] : [];
    ruter.push({ ...(await leder.rute(`Rute ${r}`, [...steder, ...stros])), steder });
  }
  const konto = {};
  for (const n of ["Per", "Kari", "Ola", "Nils", "Eva", "Jon", "Liv", "Tor", "Anne", "Rolf"]) konto[n] = await leder.sjafor(n);

  const biler = [];
  const bil = (t, i) => {
    const b = new Bil(klokke, t, plass(i, -1), i + 1);
    biler.push(b);
    return b;
  };
  const jobber = [];
  const sjafor = (navn, start, fn) => jobber.push({ navn, start, fn });
  const natt = slutt - 5 * T;

  // Per: dekningen kommer og går på alle måter, og serveren er nede en stund.
  sjafor("Per", natt, async () => {
    const t = await telefon("Per", konto.Per);
    const b = bil(t, 0);
    const id = (turer.per = await startRute(t, ruter[0]));
    turer.perSer = t.app.tur.tur.stops.map((x) => x.name);
    const nett = [["dobbel"], ["hull"], ["tapt_svar"], ["nede"], ["god", 4000]];
    for (const [i, s] of ruter[0].steder.entries()) {
      await b.kjor(s.pos);
      await t.settNett(...nett[i]);
      await t.laas(i % 2 === 1);
      await b.broyt(6);
      await ferdig(t, s);
    }
    await t.settNett("tapt_svar");
    await b.minutter(3);
    await t.app.tur.avslutt();
    await b.minutter(2);
    await t.settNett("god");
    return [t, id];
  });

  // Kari: uten dekning hele turen. Bilder, feiltrykk, hoppet over, nytt sted og avsluttet før dekningen er tilbake.
  sjafor("Kari", natt + 5 * MIN, async () => {
    const t = await telefon("Kari", konto.Kari);
    const b = bil(t, 1);
    const [a, bb, c, d, e] = ruter[1].steder;
    await t.settNett("ingen");
    const id = (turer.kari = await startRute(t, ruter[1]));
    await b.kjor(a.pos);
    await b.broyt(5);
    turer.karisBilde = await tabilde(t, id, a);
    const angret = await tabilde(t, id, a);
    assert.equal((await t.app.kjerne.lesTuravvik(id)).length, 2);
    await t.app.kjerne.slettTurbilde(angret);
    assert.deepEqual((await t.app.kjerne.lesTuravvik(id)).map((x) => x.id), [turer.karisBilde]);
    await ferdig(t, a);
    // Feiltrykk på feil sted, angret med en gang.
    await ferdig(t, e);
    await t.app.tur.settStatus(e.id, null);
    await b.kjor(bb.pos);
    await t.app.tur.settStatus(bb.id, "hoppet_over");
    await t.app.tur.settStatus(bb.id, "hoppet_over", undefined, "bil_i_veien");
    await b.kjor(c.pos);
    await b.broyt(4);
    await ferdig(t, c);
    await b.kjor([c.pos[0] + 0.004, c.pos[1]]);
    await b.broyt(3);
    await t.app.tur.nyttSted({ name: "Ny gårdsplass", address: null, lat: b.pos[0], lon: b.pos[1], add_to_route: false });
    await b.kjor(d.pos);
    await b.broyt(4);
    await ferdig(t, d);
    await b.kjor(e.pos);
    await b.broyt(4);
    // Bilen sto her, men sted e blir aldri markert.
    await b.kjor([e.pos[0], e.pos[1] + 0.006]);
    await t.app.tur.avslutt();
    await b.minutter(20);
    await t.settNett("god");
  });

  // Ola: tomt batteri midt på en plass. Telefonen lades i 25 minutter mens han fortsetter.
  sjafor("Ola", natt + 10 * MIN, async () => {
    const t = await telefon("Ola", konto.Ola);
    const b = bil(t, 2);
    const s = ruter[2].steder;
    turer.ola = await startRute(t, ruter[2]);
    await b.kjor(s[0].pos);
    await b.broyt(5);
    await ferdig(t, s[0]);
    await b.kjor(s[1].pos);
    await t.settNett("ingen");
    await b.broyt(3);
    // Trykket rett før telefonen dør skal ikke bli borte.
    await ferdig(t, s[1]);
    await t.drep();
    await b.broyt(5);
    await b.kjor(s[2].pos);
    await b.broyt(10);
    await b.kjor(s[3].pos);
    await b.broyt(5);
    await t.apne();
    await t.settNett("god");
    await b.minutter(1);
    assert.equal(t.app.tur.tur?.id, turer.ola, "turen er borte etter omstart");
    await ferdig(t, s[2]);
    await ferdig(t, s[3]);
    await b.kjor(s[4].pos);
    await b.broyt(5);
    await ferdig(t, s[4]);
    await t.app.tur.avslutt();
  });

  // Nils: telefonen dør uten dekning. Han låner en annen og fortsetter. Den første lades og åpnes senere.
  sjafor("Nils", natt + 12 * MIN, async () => {
    const t1 = await telefon("Nils 1", konto.Nils);
    const b = bil(t1, 3);
    const s = ruter[3].steder;
    await t1.settNett("ingen");
    turer.nils1 = await startRute(t1, ruter[3]);
    for (const x of [s[0], s[1]]) {
      await b.kjor(x.pos);
      await b.broyt(5);
      await ferdig(t1, x);
    }
    await t1.drep();
    const t2 = await telefon("Nils 2", konto.Nils);
    b.bruk(t2);
    turer.nils2 = await startRute(t2, ruter[3]);
    await b.kjor(s[2].pos);
    await b.broyt(5);
    await ferdig(t2, s[2]);
    // Nå har den første fått strøm og dekning.
    await t1.apne();
    await t1.settNett("god");
    await b.minutter(2);
    for (const x of [s[3], s[4]]) {
      await b.kjor(x.pos);
      await b.broyt(5);
      await ferdig(t2, x);
    }
    await t1.app.tur.avslutt();
    await t2.app.tur.avslutt();
  });

  // Eva hjelper Liv på ruta hennes, og de markerer ett av de samme stedene.
  sjafor("Liv", natt + 20 * MIN, async () => {
    const t = await telefon("Liv", konto.Liv);
    const b = bil(t, 4);
    const s = ruter[4].steder;
    turer.liv = await startRute(t, ruter[4]);
    await b.kjor(s[0].pos);
    await b.broyt(8);
    await ferdig(t, s[0]);
    const { requests } = await t.app.sesongdrift.hjelp();
    assert.equal(requests.length, 1);
    await t.app.sesongdrift.svarPaHjelp(requests[0].id, true);
    await b.kjor(s[1].pos);
    await b.broyt(8);
    await ferdig(t, s[1]);
    await b.kjor(s[2].pos);
    await b.broyt(12);
    await ferdig(t, s[2]);
    await b.minutter(3);
    turer.livSer = t.app.tur.tur.stops.map((x) => x.status);
    await t.app.tur.avslutt();
  });
  sjafor("Eva", natt + 24 * MIN, async () => {
    const t = await telefon("Eva", konto.Eva);
    const b = bil(t, 4);
    const s = ruter[4].steder;
    await t.app.sesongdrift.sporOmAHjelpe(turer.liv);
    await b.minutter(10);
    await t.settNett("ingen");
    turer.eva = await startRute(t, ruter[4], { tripId: turer.liv, navn: "Liv" });
    for (const x of [s[4], s[3], s[2]]) {
      await b.kjor(x.pos);
      await b.broyt(5);
      await ferdig(t, x);
      await t.settNett("god");
    }
    // Hun avslutter mens et bilde er på vei, og tar appen bort et par minutter etterpå.
    await t.settNett("god", 8_000);
    await tabilde(t, turer.eva, s[2]);
    await ferdig(t, s[2]);
    await b.vent(20_000);
    await t.app.tur.avslutt();
    await b.minutter(2);
    await t.drep();
    turer.evaEtter = await leder.tur(turer.eva);
    await t.apne();
  });

  // Jon glemte å avslutte i går, og telefonen gikk tom. I natt starter han på nytt og avslutter aldri den heller.
  sjafor("Jon", slutt - 26 * T, async () => {
    const t = await telefon("Jon", konto.Jon);
    const b = bil(t, 5);
    const s = ruter[5].steder;
    turer.jonIgaar = await startRute(t, ruter[5]);
    for (const x of s) {
      await b.kjor(x.pos);
      await b.broyt(5);
      await ferdig(t, x);
    }
    turer.jonFerdigIgaar = klokke.na;
    await b.kjor(plass(5, 7));
    await b.minutter(50);
    await t.drep();
    await b.vent(slutt - 45 * MIN - klokke.na);
    await t.apne();
    await b.minutter(1);
    const slutter = t.app.tur.avslutt();
    await klokke.ro();
    turer.jonSporsmal = t.sporsmal.at(-1);
    turer.jonSporsmal?.valg[0].onPress();
    await slutter;
    await b.minutter(1);
    turer.jonINatt = await startRute(t, ruter[5]);
    await b.kjor(s[0].pos);
    await b.broyt(5);
    await ferdig(t, s[0]);
    await b.vent(slutt - klokke.na);
  });

  // Tor kjører uten rute, låser skjermen, og appen blir stoppet og vekket igjen av iPhone uten skjerm.
  sjafor("Tor", natt + 40 * MIN, async () => {
    const t = await telefon("Tor", konto.Tor);
    const b = bil(t, 6);
    const s = ruter[6].steder;
    turer.tor = await startRute(t, null);
    await b.kjor(s[0].pos);
    await t.laas(true);
    await b.broyt(5);
    await t.drep();
    await t.apne({ skjerm: false });
    t.gpsPaa = true;
    await b.kjor(s[1].pos);
    await b.broyt(5);
    // Portalen til et gjestenett svarer på alt en stund.
    await t.settNett("portal");
    await b.kjor(s[2].pos);
    await b.broyt(5);
    await t.settNett("god");
    await t.drep();
    await t.apne();
    await b.minutter(1);
    await t.app.tur.taSted({ ...t.app.tur.steder.find((x) => x.id === s[3].id) });
    await b.kjor(s[3].pos);
    await b.broyt(5);
    for (const x of s.slice(0, 4)) await ferdig(t, x);
    await b.minutter(1);
    await t.app.tur.avslutt();
  });

  // Anne er uten dekning da lederen avslutter turen hennes fra kontoret. Hun kjører videre uten å vite det.
  sjafor("Anne", natt + 50 * MIN, async () => {
    const t = await telefon("Anne", konto.Anne);
    const b = bil(t, 7);
    const s = ruter[7].steder;
    turer.anne = await startRute(t, ruter[7]);
    await b.kjor(s[0].pos);
    await b.broyt(5);
    await ferdig(t, s[0]);
    await b.minutter(1);
    await t.settNett("ingen");
    await leder.kall("POST", `/api/sesongdrift/turer/${turer.anne}/avslutt`, { ended_at: new Date(klokke.na).toISOString() });
    await b.kjor(s[1].pos);
    await b.broyt(5);
    await ferdig(t, s[1]);
    await t.settNett("god");
    await b.minutter(3);
    turer.anneSerTur = t.app.tur.tur?.id ?? null;
    turer.anneGps = t.gpsPaa;
    if (t.app.tur.tur) await t.app.tur.avslutt();
  });

  // Rolf har klokka 20 minutter for fort. Turen skal vente til serveren godtar den, ikke bli borte.
  sjafor("Rolf", slutt - 45 * MIN, async () => {
    const t = await telefon("Rolf", konto.Rolf);
    t.klokkefeil = 20 * MIN;
    const b = bil(t, 8);
    const s = ruter[8].steder;
    turer.rolf = await startRute(t, ruter[8]);
    await b.kjor(s[0].pos);
    await b.broyt(5);
    await ferdig(t, s[0]);
    await t.app.tur.avslutt();
    await b.minutter(30);
  });

  const lop = jobber.map(async ({ start, fn, navn }) => {
    await new Promise((ok) => klokke.sett("natta", ok, start - klokke.na));
    try {
      await fn();
    } catch (e) {
      e.message = `${navn}: ${e.message}`;
      throw e;
    }
  });
  let ferdige = false;
  const alle = Promise.all(lop).then(() => (ferdige = true));
  alle.catch(() => {});
  await klokke.til(slutt);
  biler.forEach((b) => b.stopp());
  await klokke.alleIRo();
  await Promise.race([alle, new Promise((_, nei) => setTimeout(() => nei(new Error("Noen ble ikke ferdig før natta var over")), 100))]);
}

test("alt telefonene lagret, kom fram én gang", async () => {
  for (const t of telefoner) {
    assert.deepEqual(t.feil, [], `${t.navn} krasjet`);
    for (const [tur, punkter] of t.lagret) {
      // Det GPS-en så etter at turen var avsluttet et annet sted, hører ikke til den.
      const { ended_at } = await leder.tur(tur);
      const slutt = ended_at ? Date.parse(ended_at) + 2 * MIN : Infinity;
      const hennes = [...punkter].filter((p) => Date.parse(p) <= slutt).length;
      const mottatt = t.mottatt.get(tur) ?? 0;
      assert.ok(mottatt >= hennes && mottatt <= punkter.size, `${t.navn}: ${mottatt} punkter på serveren, ${hennes} av ${punkter.size} skulle fram`);
    }
    assert.equal(await t.app.lager.antallVentende(), 0, `${t.navn} har noe som ikke er sendt`);
    assert.deepEqual(await t.app.lager.avviste(), [], `${t.navn}: serveren avviste noe`);
  }
});

test("Per: dårlig nett på alle måter", async () => {
  const t = await leder.tur(turer.per);
  assert.ok(t.ended_at);
  const navn = ruter[0].steder.map((s) => s.name);
  assert.deepEqual(turer.perSer, navn, "stedet som bare skal strøs, er med på telefonen");
  assert.deepEqual(t.stops.map((s) => s.name), navn, "stedet som bare skal strøs, er med på serveren");
  for (const s of ruter[0].steder) {
    assert.equal(status(t, s).status, "ferdig");
    assert.ok(status(t, s).arrived_at);
    assert.equal(status(t, s).check, undefined);
  }
});

test("Kari: hele turen uten dekning", async () => {
  const t = await leder.tur(turer.kari);
  const [a, b, c, d, e] = ruter[1].steder.map((s) => status(t, s));
  assert.deepEqual([a, b, c, d, e].map((s) => s.status), ["ferdig", "hoppet_over", "ferdig", "ferdig", "besokt"]);
  assert.equal(b.skip_reason, "bil_i_veien");
  assert.equal(e.check, "ikke_markert");
  const her = ruter[1].steder[0];
  assert.deepEqual(t.photos.map((p) => [p.id, p.site_id, p.kind, p.lat, p.lon]), [[turer.karisBilde, her.id, "skade", her.pos[0] + 0.0002, her.pos[1]]]);
  const nye = t.stops.filter((s) => s.name === "Ny gårdsplass");
  assert.deepEqual(nye.map((s) => s.check), ["ikke_markert"], "arbeid på et nytt sted skal ikke bli borte");
  assert.equal(t.stops.length, 6);
});

test("Ola: tomt batteri midt i turen", async () => {
  const t = await leder.tur(turer.ola);
  assert.deepEqual(t.stops.map((s) => s.status), Array(5).fill("ferdig"));
  // GPS-en var borte på sted 2, og det skal ikke se ut som om Ola tok feil.
  assert.equal(status(t, ruter[2].steder[2]).check, "gps_mangler");
  assert.equal(t.stops.filter((s) => s.check && s.check !== "gps_mangler").length, 0);
  const spor = await leder.kall("GET", `/api/sesongdrift/turer/${turer.ola}/spor`);
  assert.equal(spor.gaps.length, 1);
});

test("Nils: byttet telefon midt i turen", async () => {
  const [en, to] = [await leder.tur(turer.nils1), await leder.tur(turer.nils2)];
  const s = ruter[3].steder;
  assert.deepEqual(s.slice(0, 2).map((x) => status(en, x).status), ["ferdig", "ferdig"]);
  assert.deepEqual(s.slice(2).map((x) => status(to, x).status), ["ferdig", "ferdig", "ferdig"]);
  for (const x of s.slice(2)) {
    assert.ok(status(to, x).arrived_at, `${x.name} mangler besøk`);
    assert.equal(status(to, x).check, undefined);
  }
  assert.ok(Date.parse(to.ended_at) - Date.parse(to.started_at) > 15 * MIN, "turen på den nye telefonen ble kuttet");
  assert.ok(Date.parse(en.ended_at) <= Date.parse(to.started_at), "de to turene overlapper, og timene telles dobbelt");
});

test("Liv og Eva på samme rute", async () => {
  assert.deepEqual(turer.livSer, Array(5).fill("ferdig"));
  const [liv, eva] = [await leder.tur(turer.liv), await leder.tur(turer.eva)];
  assert.deepEqual(liv.stops.map((s) => s.status), Array(5).fill("ferdig"));
  assert.equal(liv.stops.filter((s) => s.colleague === "Eva").length, 2);
  assert.ok(turer.evaEtter.ended_at, "avslutningen ble liggende på telefonen mens bildet ble sendt");
  assert.equal(eva.photos.length, 1);
  assert.equal([...liv.stops, ...eva.stops].filter((s) => s.check).length, 0);
});

test("Jon: glemte å avslutte", async () => {
  const igaar = await leder.tur(turer.jonIgaar);
  assert.deepEqual(igaar.stops.map((s) => s.status), Array(5).fill("ferdig"));
  assert.equal(turer.jonSporsmal?.tittel, "Når var du ferdig?");
  const etter = (Date.parse(igaar.ended_at) - turer.jonFerdigIgaar) / MIN;
  assert.ok(etter < 15, `turen ble stående på i ${Math.round(etter / 60)} timer etter siste sted`);
});

test("Tor: uten rute, vekket i bakgrunnen", async () => {
  const t = await leder.tur(turer.tor);
  for (const s of ruter[6].steder.slice(0, 4)) {
    assert.equal(status(t, s)?.status, "ferdig");
    assert.ok(status(t, s).arrived_at, `${s.name} mangler besøk`);
  }
  const spor = await leder.kall("GET", `/api/sesongdrift/turer/${turer.tor}/spor`);
  assert.deepEqual(spor.gaps, []);
});

test("Anne: lederen avsluttet turen mens hun kjørte uten dekning", async () => {
  const t = await leder.tur(turer.anne);
  assert.equal(status(t, ruter[7].steder[1]).status, "ferdig");
  assert.equal(turer.anneSerTur, null, "appen fortsetter en tur som er avsluttet");
  assert.equal(turer.anneGps, false, "GPS-en går etter at turen er avsluttet");
});

test("Rolf: klokka på telefonen går feil", async () => {
  const t = await leder.tur(turer.rolf);
  assert.ok(t.ended_at);
  assert.equal(status(t, ruter[8].steder[0]).status, "ferdig");
});

test("lederen ser det som skjedde", async () => {
  const live = await leder.kall("GET", "/api/sesongdrift/live");
  assert.deepEqual(live.map((t) => t.user_name), ["Jon"]);
  assert.equal(live[0].done, 1);
  const logg = await leder.kall("GET", "/api/sesongdrift/turer");
  assert.equal(new Set(logg.map((t) => t.id)).size, 12);
  const sjekkes = Object.fromEntries(logg.filter((t) => t.to_check > 0).map((t) => [t.user_name, t.to_check]));
  assert.deepEqual(sjekkes, { Kari: 2 });
  for (const t of logg) {
    const r = await leder.raa("GET", `/api/sesongdrift/turer/${t.id}/rapport`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/pdf");
  }
});

test("kundene betaler for det som ble kjørt, én gang", async () => {
  const dag = (t) => new Date(t).toISOString().slice(0, 10);
  const alt = await leder.kall("GET", `/api/sesongdrift/a-fakturere?fra=${dag(Date.now() - 48 * T)}&til=${dag(Date.now() + 24 * T)}`);
  const ganger = Object.fromEntries(alt.customers.map((k) => [k.customer_name, [k.amount_ore / PRIS, k.pending_ore / PRIS]]));
  assert.deepEqual(ganger, {
    "Kunde 0": [5, 0],
    // Kari hoppet over ett sted og markerte aldri et annet, og det må lederen svare på først.
    "Kunde 1": [3, 1],
    "Kunde 2": [5, 0],
    "Kunde 3": [5, 0],
    // Liv og Eva markerte ett av de samme stedene.
    "Kunde 4": [5, 0],
    // Fem i går og ett i natt.
    "Kunde 5": [6, 0],
    "Kunde 6": [4, 0],
    "Kunde 7": [2, 0],
    "Kunde 8": [1, 0],
  });
  assert.deepEqual(alt.without_customer.map((i) => i.site_name), ["Ny gårdsplass"]);
});
