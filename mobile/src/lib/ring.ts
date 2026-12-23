// Ringer med telefonens egen ringeapp. Virker også når det er dekning til samtaler, men ikke til data.
import { Alert, Linking, Platform } from "react-native";
import type { Sted } from "./sesongdrift";

export function ring(nr: string) {
  Linking.openURL(`tel:${nr.replace(/[^\d+]/g, "")}`).catch(() => Alert.alert("Kan ikke ringe herfra", nr));
}

/** Åpner Meldinger med teksten ferdig skrevet. Den sendes først når brukeren trykker send der. */
export function sms(nr: string, tekst: string) {
  const skille = Platform.OS === "ios" ? "&" : "?";
  Linking.openURL(`sms:${nr.replace(/[^\d+]/g, "")}${skille}body=${encodeURIComponent(tekst)}`).catch(() => Alert.alert("Kan ikke sende SMS herfra", nr));
}

/** Hvem man ringer om stedet. Steder lagret av en eldre utgave av appen mangler feltet. */
export function somKontakt(s: Sted | undefined): { navn: string; nr: string } | null {
  const k = s?.contact;
  return k ? { navn: k.name ?? "kontaktpersonen", nr: k.phone } : null;
}
