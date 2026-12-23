// Hva telefonen lar appen gjøre med posisjonen, og hva sjåføren må rette for at hele turen skal registreres.
// Å lese tilgangen spør aldri om noe. Telefonens egne spørsmål kommer bare fra beOmTilgang().
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Location from "expo-location";
import { useCallback, useEffect, useState } from "react";
import { router } from "expo-router";
import { Alert, AppState, Platform } from "react-native";
import * as lager from "./lager";

export const erExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export type Tilgang = {
  /** Er posisjon slått på for telefonen i det hele tatt? */
  telefonPa: boolean;
  svar: "ikkeSpurt" | "avslatt" | "iBruk" | "alltid";
  /** Uten nøyaktig posisjon bommer målingene med kilometer, og sporfilter.ts forkaster alle. */
  noyaktig: boolean;
};

/** Det telefonen kaller valget som lar turen gå med skjermen av. */
export const ALLTID = Platform.OS === "android" ? "Tillat hele tiden" : "Alltid";

export async function lesTilgang(): Promise<Tilgang> {
  const telefonPa = await Location.hasServicesEnabledAsync();
  const f = await Location.getForegroundPermissionsAsync();
  if (!f.granted) return { telefonPa, svar: f.status === "undetermined" ? "ikkeSpurt" : "avslatt", noyaktig: true };
  const noyaktig = f.ios?.accuracy !== "reduced" && f.android?.accuracy !== "coarse";
  // Expo Go kan aldri få «Alltid», så der er «i bruk» så bra som det blir.
  const alltid = erExpoGo || (await Location.getBackgroundPermissionsAsync()).granted;
  return { telefonPa, svar: alltid ? "alltid" : "iBruk", noyaktig };
}

/** Kan posisjonen leses mens appen er framme? */
export const kanLeses = (t: Tilgang) => t.telefonPa && (t.svar === "iBruk" || t.svar === "alltid");
export const erKlar = (t: Tilgang) => t.telefonPa && t.svar === "alltid" && t.noyaktig;

/** Det viktigste som er galt, kort nok til å leses i bilen. Null når alt er riktig. */
export function hvaErFeil(t: Tilgang): { tittel: string; tekst: string } | null {
  if (!t.telefonPa) return { tittel: "Posisjon er av på telefonen", tekst: "Turen blir ikke registrert." };
  if (t.svar === "ikkeSpurt") return { tittel: "Posisjon er ikke satt opp", tekst: "Appen trenger den for å registrere turen." };
  if (t.svar === "avslatt") return { tittel: "Appen får ikke bruke posisjon", tekst: "Turen blir ikke registrert." };
  if (!t.noyaktig) return { tittel: "Nøyaktig posisjon er av", tekst: "Turen får ikke noe spor." };
  if (t.svar === "iBruk") return { tittel: "Sporet kan stoppe når skjermen låses", tekst: `Sett posisjon til «${ALLTID}».` };
  return null;
}

// iPhone viser spørsmålet om «Alltid» bare én gang og sier ikke fra om at det er brukt opp, så det huskes her.
const SPURT = "posisjon_spurt_alltid";
export const harSpurtOmAlltid = async () => (await lager.lesNokkel<boolean>(SPURT)) === true;

/** Viser telefonens egne spørsmål: først posisjon, så «Alltid». */
export async function beOmTilgang(): Promise<Tilgang> {
  const f = await Location.requestForegroundPermissionsAsync();
  if (f.granted && !erExpoGo) {
    await lager.skrivMellomlager(SPURT, true);
    await Location.requestBackgroundPermissionsAsync().catch((e) => console.warn("Fikk ikke spurt om «Alltid»", e));
  }
  return lesTilgang();
}

/**
 * Spør før turen starter når sporet kan bli borte underveis. Gir false når sjåføren heller vil rette det.
 * Mangler tilgangen helt, sier startGps() fra selv.
 */
export async function klarTilStart(): Promise<boolean> {
  const t = await lesTilgang().catch(() => null);
  if (!t || !t.telefonPa || t.svar === "ikkeSpurt" || t.svar === "avslatt") return true;
  const feil = hvaErFeil(t);
  if (!feil) return true;
  return new Promise((svar) =>
    Alert.alert(feil.tittel, feil.tekst, [
      {
        text: "Rett opp",
        isPreferred: true,
        onPress: () => {
          router.push("/posisjon");
          svar(false);
        },
      },
      { text: "Start likevel", onPress: () => svar(true) },
    ]),
  );
}

/** Tilgangen nå. Leses på nytt når appen hentes fram, f.eks. fra Innstillinger. Null til den er lest. */
export function useTilgang() {
  const [tilgang, setTilgang] = useState<Tilgang | null>(null);
  const les = useCallback(() => void lesTilgang().then(setTilgang).catch(() => {}), []);
  useEffect(() => {
    les();
    const sub = AppState.addEventListener("change", (s) => s === "active" && les());
    return () => sub.remove();
  }, [les]);
  return { tilgang, les };
}
