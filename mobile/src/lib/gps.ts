// GPS under aktiv tur. Ingen posisjon samles inn utenfor en tur (personvern).
//
// To moduser:
// - «bakgrunn»: egen app (dev build). Posisjon samles også med skjermen av, via en bakgrunnsoppgave.
// - «forgrunn»: Expo Go. Bakgrunns-GPS finnes ikke der, så appen må være åpen. Skjermen holdes på.
//
// Batteri: «High» i stedet for «BestForNavigation», minst 10 m mellom punkter, iOS får beskjed om
// at det er kjøretøy, og punktene leveres i bunter (deferred) i bakgrunnen.
import { colors } from "@spjelkdrift/theme";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import * as lager from "./lager";
import type { Punkt } from "./sesongdrift";
import { synkInnimellom } from "./synk";

export const GPS_OPPGAVE = "spjelkdrift-gps";
export type GpsModus = "bakgrunn" | "forgrunn";

/** Punkter med dårligere nøyaktighet enn dette blir ikke lagret. */
const MAKS_UNOYAKTIGHET_M = 50;

export const erExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

const valg: Location.LocationOptions = {
  accuracy: Location.Accuracy.High,
  distanceInterval: 10,
  timeInterval: 5_000,
};

let aktivTurId: string | null = null;
let sistLagret = 0;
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
  for (const p of posisjoner) {
    if ((p.coords.accuracy ?? 0) > MAKS_UNOYAKTIGHET_M) continue;
    if (p.timestamp <= sistLagret) continue;
    sistLagret = p.timestamp;
    punkter.push({
      t: new Date(p.timestamp).toISOString(),
      lat: p.coords.latitude,
      lon: p.coords.longitude,
      accuracy_m: p.coords.accuracy,
      speed_mps: p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed : null,
      heading: p.coords.heading != null && p.coords.heading >= 0 ? p.coords.heading : null,
    });
  }
  await lager.lagrePunkter(aktivTurId, punkter);
  synkInnimellom();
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
  const forgrunn = await Location.requestForegroundPermissionsAsync();
  if (!forgrunn.granted) {
    return { ok: false, melding: "SpjelkDrift trenger tilgang til posisjon for å registrere turen. Slå det på i Innstillinger." };
  }

  if (!erExpoGo && (await Location.isBackgroundLocationAvailableAsync())) {
    const bakgrunn = await Location.requestBackgroundPermissionsAsync();
    if (bakgrunn.granted) {
      if (!(await Location.hasStartedLocationUpdatesAsync(GPS_OPPGAVE))) {
        await Location.startLocationUpdatesAsync(GPS_OPPGAVE, {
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
      return { ok: true, modus: "bakgrunn" };
    }
  }

  forgrunnAbonnement?.remove();
  forgrunnAbonnement = await Location.watchPositionAsync(valg, (p) => void taImot([p]));
  return { ok: true, modus: "forgrunn" };
}

export async function stoppGps() {
  aktivTurId = null;
  forgrunnAbonnement?.remove();
  forgrunnAbonnement = null;
  if (await Location.hasStartedLocationUpdatesAsync(GPS_OPPGAVE).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(GPS_OPPGAVE);
  }
}
