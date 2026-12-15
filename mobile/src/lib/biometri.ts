// Face ID / Touch ID / fingeravtrykk som lås på appen. Økten (token) ligger i sikker lagring som før, så GPS i
// bakgrunnen virker uten at noen låser opp. Låsen er et valg brukeren slår på selv: den spør etter første
// innlogging, og kan slås av og på under «Meg». Uten biometri på telefonen vises ingenting av dette.
import type * as LA from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

// Lastes først når den trengs, og bare hvis modulen finnes i bygget. Mangler den (gammelt bygg uten
// `pod install`), virker appen som før, bare uten Face ID, i stedet for å stoppe ved oppstart.
let modul: typeof LA | null | undefined;
function la(): typeof LA | null {
  if (modul === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      modul = require("expo-local-authentication") as typeof LA;
    } catch {
      modul = null;
    }
  }
  return modul;
}

const PA_KEY = "sd.biometri";
const SPURT_KEY = "sd.biometri.spurt";

/** Navnet brukeren kjenner fra telefonen sin, eller null når telefonen ikke har biometri satt opp. */
export async function biometriNavn(): Promise<string | null> {
  const LocalAuthentication = la();
  if (!LocalAuthentication) return null;
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
    const typer = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const ansikt = typer.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    if (Platform.OS === "ios") return ansikt ? "Face ID" : "Touch ID";
    return ansikt ? "ansiktsgjenkjenning" : "fingeravtrykk";
  } catch {
    return null;
  }
}

export async function biometriPa(): Promise<boolean> {
  if (!la()) return false;
  return (await SecureStore.getItemAsync(PA_KEY).catch(() => null)) === "ja";
}

export async function settBiometri(pa: boolean): Promise<void> {
  if (pa) await SecureStore.setItemAsync(PA_KEY, "ja");
  else await SecureStore.deleteItemAsync(PA_KEY);
}

/** Om vi allerede har spurt brukeren, så spørsmålet bare kommer én gang. */
export async function harSpurt(): Promise<boolean> {
  return (await SecureStore.getItemAsync(SPURT_KEY).catch(() => null)) === "ja";
}

export async function merkSpurt(): Promise<void> {
  await SecureStore.setItemAsync(SPURT_KEY, "ja").catch(() => {});
}

/** Viser telefonens egen dialog. Faller tilbake til telefonens kode hvis ansiktet ikke kjennes igjen. */
export async function lasOpp(): Promise<boolean> {
  const LocalAuthentication = la();
  if (!LocalAuthentication) return false;
  try {
    const svar = await LocalAuthentication.authenticateAsync({
      promptMessage: "Lås opp SpjelkDrift",
      cancelLabel: "Avbryt",
      fallbackLabel: "Bruk kode",
      biometricsSecurityLevel: "weak",
    });
    return svar.success;
  } catch {
    return false;
  }
}
