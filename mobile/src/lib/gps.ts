// GPS under aktiv tur. Ingen posisjon lagres eller sendes utenfor en tur (personvern). Uten tur viser kartet bare hvor
// man er, se kartposisjon.ts.
//
// To moduser:
// - «bakgrunn»: egen app (dev build). Posisjon samles også med skjermen av, via en bakgrunnsoppgave. Den startes
//   mens appen er framme, og da lar telefonen den gå videre også uten «Alltid». Men uten «Alltid» får ikke iPhone
//   starte appen igjen hvis den blir lukket.
// - «forgrunn»: Expo Go. Appen må være åpen, og skjermen holdes på.
//
// iPhone kan legge appen til å sove etter et minutt eller to i bakgrunnen, selv om sporingen går. Det skjer når appen
// ikke har en CLBackgroundActivitySession. expo-location lager den bare i det nye API-et (`next`), så vi kjører den
// oppgaven ved siden av («økta»). Den holder appen våken og er reserve når hovedstrømmen er taus. Alene er den ikke nok:
// den tier når bilen står, og da kommer det ingen livstegn.
//
// Målingene leveres i bunter (deferred) i bakgrunnen for batteriets skyld. Hva som lagres og sendes, avgjøres i
// sporfilter.ts.
import { colors } from "@spjelkdrift/theme";
import * as Location from "expo-location";
import type { LocationUpdatesHandle, Position } from "expo-location/next";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import { avbrytGlemtTur, utsettGlemtTur } from "./glemt";
import * as lager from "./lager";
import { beOmTilgang, erExpoGo, harSpurtOmAlltid, lesTilgang } from "./posisjonstilgang";
import type { Punkt } from "./sesongdrift";
import { vurder, type Maaling } from "./sporfilter";
import { synkInnimellom, vedAvsluttetAvAndre } from "./synk";

export const GPS_OPPGAVE = "spjelkdrift-gps";
export type GpsModus = "bakgrunn" | "forgrunn";

export { erExpoGo };

const GPS_OKT = "spjelkdrift-gps-okt";

const valg: Location.LocationOptions = {
  // Samme nøyaktighet med skjermen av som på. «High» lar iPhone nøye seg med 10 meter.
  accuracy: Location.Accuracy.BestForNavigation,
  // Alle målinger, også når bilen står: ellers kommer det ingen livstegn. GPS-en er på uansett.
  timeInterval: 1_000,
};

/** Har hovedstrømmen vært taus så lenge, brukes målingene fra økta. Lengre enn buntene i bakgrunnen. */
const TAUS_MS = 20_000;
let sistFraHoved = 0;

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
  // Kartet tegnes ikke når ingen ser det. Arbeid i bakgrunnen er en av grunnene til at iPhone stopper appen.
  if (AppState.currentState !== "background") posisjonLyttere.forEach((fn) => fn(sistePosisjon!));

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
  sistFraHoved = Date.now();
  await taImot(data?.locations ?? []);
});

TaskManager.defineTask<Position>(GPS_OKT, async ({ data: p, error }) => {
  if (error) {
    console.warn("GPS-feil i økta", error.message);
    return;
  }
  if (!p?.coordinates || Date.now() - sistFraHoved < TAUS_MS) return;
  await taImot([
    {
      timestamp: p.timestamp,
      coords: {
        ...p.coordinates,
        // Ukjent nøyaktighet er ikke god nøyaktighet.
        accuracy: p.horizontalAccuracy ?? 999,
        altitude: p.altitude,
        altitudeAccuracy: p.verticalAccuracy,
        heading: p.heading,
        speed: p.speed,
      },
    },
  ]);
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

  const modus = await kobleTil(true);
  void utsettGlemtTur(true);
  return { ok: true, modus };
}

/**
 * Sørger for at GPS-en faktisk går for en tur som pågår: ved oppstart og når appen hentes fram igjen.
 * Spør aldri om tillatelser.
 */
export async function gjenopprettGps(turId: string): Promise<GpsModus | null> {
  aktivTurId = turId;
  if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
  // Oppgaven kan stå som startet selv om telefonen har sluttet å sende. Da må den startes på nytt.
  // Bare når appen er framme: fra bakgrunnen får den ikke lov til å starte sporing som varer.
  return kobleTil(AppState.currentState !== "background" && Date.now() - sistFraHoved > TAUS_MS);
}

async function kobleTil(paaNytt: boolean): Promise<GpsModus> {
  if (!erExpoGo && (await Location.isBackgroundLocationAvailableAsync())) {
    try {
      if (paaNytt || !(await Location.hasStartedLocationUpdatesAsync(GPS_OPPGAVE))) {
        sistFraHoved = Date.now();
        await startOkt();
        await startBakgrunn();
      }
      forgrunnAbonnement?.remove();
      forgrunnAbonnement = null;
      return "bakgrunn";
    } catch (e) {
      // Heller et spor mens appen er framme enn ikke noe spor.
      console.warn("Fikk ikke startet GPS i bakgrunnen", e);
    }
  }
  forgrunnAbonnement?.remove();
  forgrunnAbonnement = await Location.watchPositionAsync(valg, (p) => void taImot([p]));
  return "forgrunn";
}

let okt: LocationUpdatesHandle | null = null;
/** Bare iPhone. Android holder appen våken med varselet «Tur pågår». */
async function hentOkt(): Promise<LocationUpdatesHandle | null> {
  if (Platform.OS !== "ios" || erExpoGo) return null;
  if (!okt) {
    const { LocationUpdatesHandle, LocationProfile } = await import("expo-location/next");
    okt = new LocationUpdatesHandle(GPS_OKT).withProfile(LocationProfile.OTHER_NAVIGATION);
  }
  return okt;
}

/** Turen går også uten økta, så feil her stopper aldri starten. */
async function startOkt() {
  try {
    const o = await hentOkt();
    await o?.stop();
    await o?.start();
  } catch (e) {
    console.warn("GPS-økta startet ikke", e);
  }
}

function startBakgrunn() {
  return Location.startLocationUpdatesAsync(GPS_OPPGAVE, {
    ...valg,
    // Ikke «AutomotiveNavigation»: den trekker posisjonen inn på nærmeste vei, og bilen brøyter plasser og gårdsrom.
    activityType: Location.LocationActivityType.OtherNavigation,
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

vedAvsluttetAvAndre(stoppGps);

export async function stoppGps() {
  aktivTurId = null;
  sistLagret = null;
  forgrunnAbonnement?.remove();
  forgrunnAbonnement = null;
  sistFraHoved = 0;
  await avbrytGlemtTur();
  await hentOkt().then((o) => o?.stop()).catch((e) => console.warn("GPS-økta stoppet ikke", e));
  if (await Location.hasStartedLocationUpdatesAsync(GPS_OPPGAVE).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(GPS_OPPGAVE);
  }
}
