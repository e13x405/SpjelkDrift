// GPS under aktiv tur. Ingen posisjon samles inn utenfor en tur (personvern).
//
// To moduser:
// - «bakgrunn»: egen app (dev build). Posisjon samles også med skjermen av, via en bakgrunnsoppgave.
// - «forgrunn»: Expo Go, eller når «Alltid» ikke er gitt. Appen må være åpen, og skjermen holdes på.
//
// Batteri: «High» i stedet for «BestForNavigation», iOS får beskjed om at det er kjøretøy, og målingene
// leveres i bunter (deferred) i bakgrunnen. Hva som lagres og sendes, avgjøres i sporfilter.ts.
import { colors } from "@spjelkdrift/theme";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { avbrytGlemtTur, utsettGlemtTur } from "./glemt";
import * as lager from "./lager";
import { beOmTilgang, erExpoGo, harSpurtOmAlltid, lesTilgang } from "./posisjonstilgang";
import type { Punkt } from "./sesongdrift";
import { vurder, type Maaling } from "./sporfilter";
import { synkInnimellom } from "./synk";

export const GPS_OPPGAVE = "spjelkdrift-gps";
export type GpsModus = "bakgrunn" | "forgrunn";

export { erExpoGo };

const valg: Location.LocationOptions = {
  accuracy: Location.Accuracy.High,
  // Alle målinger, også når bilen står: ellers kommer det ingen livstegn. GPS-en er på uansett.
  distanceInterval: 0,
  timeInterval: 5_000,
};

let aktivTurId: string | null = null;
let sistLagret: Maaling | null = null;
let forgrunnAbonnement: Location.LocationSubscription | null = null;

// Siste posisjon til kartet, også når punktet ble forkastet.
let sistePosisjon: Location.LocationObject | null = null;
const posisjonLyttere = new Set<(p: Location.LocationObject) => void>();
export function vedPosisjon(fn: (p: Location.LocationObject) => void) {
  posisjonLyttere.add(fn);
  if (sistePosisjon) fn(sistePosisjon);
  return () => void posisjonLyttere.delete(fn);
}

async function taImot(posisjoner: Location.LocationObject[]) {
  if (posisjoner.length === 0) return;
  sistePosisjon = posisjoner[posisjoner.length - 1];
  posisjonLyttere.forEach((fn) => fn(sistePosisjon!));

  // iOS kan vekke appen uten skjerm. Da må turen leses fra lageret.
  aktivTurId ??= (await lager.aktivTur())?.id ?? null;
  if (!aktivTurId) return;

  const punkter: Punkt[] = [];
  let kjorte = false;
  for (const p of posisjoner) {
    const maaling: Maaling = {
      t: p.timestamp,
      lat: p.coords.latitude,
      lon: p.coords.longitude,
      noyaktighet: p.coords.accuracy ?? 0,
      fart: p.coords.speed ?? null,
    };
    const hva = vurder(sistLagret, maaling);
    if (!hva) continue;
    if (hva === "flyttet") kjorte = true;
    sistLagret = maaling;
    punkter.push({
      t: new Date(p.timestamp).toISOString(),
      lat: p.coords.latitude,
      lon: p.coords.longitude,
      accuracy_m: p.coords.accuracy,
      speed_mps: p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed : null,
      heading: p.coords.heading != null && p.coords.heading >= 0 ? p.coords.heading : null,
    });
  }
  if (punkter.length === 0) return;
  await lager.lagrePunkter(aktivTurId, punkter);
  if (kjorte) await utsettGlemtTur();
  // Ventes på, så iOS ikke legger appen til å sove midt i sendingen.
  await synkInnimellom();
}

// Må defineres på toppnivå, så oppgaven finnes også når iOS starter appen i bakgrunnen.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(GPS_OPPGAVE, async ({ data, error }) => {
  if (error) {
    console.warn("GPS-feil", error.message);
    return;
  }
  await taImot(data?.locations ?? []);
});

export type StartResultat = { ok: true; modus: GpsModus } | { ok: false; melding: string };

export async function startGps(turId: string): Promise<StartResultat> {
  aktivTurId = turId;
  sistLagret = null;
  let tilgang = await lesTilgang();
  // Spør bare når telefonen ikke har fått svar før. Ellers skjer det ingenting, og starten blir treg.
  if (tilgang.svar === "ikkeSpurt" || (tilgang.svar === "iBruk" && !(await harSpurtOmAlltid()))) tilgang = await beOmTilgang();
  if (!tilgang.telefonPa) {
    return { ok: false, melding: "Posisjon er slått av på telefonen. Slå den på i Innstillinger og prøv igjen." };
  }
  if (tilgang.svar === "ikkeSpurt" || tilgang.svar === "avslatt") {
    return { ok: false, melding: "SpjelkDrift trenger tilgang til posisjon for å registrere turen. Slå det på i Innstillinger." };
  }

  const alltid = !erExpoGo && tilgang.svar === "alltid" && (await Location.isBackgroundLocationAvailableAsync());
  const modus = await kobleTil(alltid);
  void utsettGlemtTur(true);
  return { ok: true, modus };
}

/**
 * Sørger for at GPS-en faktisk går for en tur som pågår: ved oppstart og når appen hentes fram igjen.
 * Spør aldri om tillatelser, men tar i bruk «Alltid» hvis sjåføren har slått det på i mellomtiden.
 */
export async function gjenopprettGps(turId: string): Promise<GpsModus | null> {
  aktivTurId = turId;
  if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
  const alltid =
    !erExpoGo &&
    (await Location.isBackgroundLocationAvailableAsync()) &&
    (await Location.getBackgroundPermissionsAsync()).granted;
  return kobleTil(alltid);
}

async function kobleTil(alltid: boolean): Promise<GpsModus> {
  if (alltid) {
    forgrunnAbonnement?.remove();
    forgrunnAbonnement = null;
    if (!(await Location.hasStartedLocationUpdatesAsync(GPS_OPPGAVE))) await startBakgrunn();
    return "bakgrunn";
  }
  forgrunnAbonnement?.remove();
  forgrunnAbonnement = await Location.watchPositionAsync(valg, (p) => void taImot([p]));
  return "forgrunn";
}

function startBakgrunn() {
  return Location.startLocationUpdatesAsync(GPS_OPPGAVE, {
    ...valg,
    activityType: Location.LocationActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    deferredUpdatesInterval: 10_000,
    foregroundService: {
      notificationTitle: "Tur pågår",
      notificationBody: "SpjelkDrift registrerer ruten. Avslutt turen i appen for å stoppe.",
      notificationColor: colors.light.action,
    },
  });
}

export async function stoppGps() {
  aktivTurId = null;
  sistLagret = null;
  forgrunnAbonnement?.remove();
  forgrunnAbonnement = null;
  await avbrytGlemtTur();
  if (await Location.hasStartedLocationUpdatesAsync(GPS_OPPGAVE).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(GPS_OPPGAVE);
  }
}
