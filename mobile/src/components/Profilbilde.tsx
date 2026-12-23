// Rundt profilbilde. Initialene ligger under, så de synes til bildet er lastet, og når det mangler eller telefonen er uten dekning.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Image, Platform, StyleSheet, Text, View, type AlertButton } from "react-native";
import { abonner, lesTilstand } from "../lib/megLager";
import { bildekilde, fjernProfilbilde, lagreProfilbilde } from "../lib/profilbilder";
import { useTheme } from "../lib/theme";
import { hentBilde } from "./Bilder";
import { Knapp } from "./Knapp";

function initialer(navn?: string) {
  const deler = (navn ?? "").trim().split(/\s+/);
  return ((deler[0]?.[0] ?? "") + (deler.length > 1 ? (deler[deler.length - 1]?.[0] ?? "") : "")).toUpperCase();
}

const useVersjon = (brukerId?: string) => {
  const { bilder } = useSyncExternalStore(abonner, lesTilstand, lesTilstand);
  return brukerId ? bilder[brukerId] : undefined;
};

export function Profilbilde({ brukerId, navn, str }: { brukerId?: string; navn?: string; str: number }) {
  const { c } = useTheme();
  const versjon = useVersjon(brukerId);
  const [kilde, setKilde] = useState<Awaited<ReturnType<typeof bildekilde>>>(null);

  useEffect(() => {
    let aktiv = true;
    setKilde(null);
    if (brukerId && versjon) void bildekilde(brukerId, versjon).then((k) => aktiv && setKilde(k));
    return () => {
      aktiv = false;
    };
  }, [brukerId, versjon]);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.rund, { width: str, height: str, borderRadius: str / 2, backgroundColor: c.accentBg }]}
    >
      <Text allowFontScaling={false} style={{ color: c.link, fontSize: str * 0.37, fontWeight: "600" }}>{initialer(navn)}</Text>
      {kilde && <Image source={kilde} onError={() => setKilde(null)} style={StyleSheet.absoluteFill} />}
    </View>
  );
}

/** Mitt eget bilde, stort, med knapp for å legge til, bytte eller fjerne. */
export function MittProfilbilde({ brukerId, navn, epost }: { brukerId: string; navn: string; epost: string }) {
  const { c } = useTheme();
  const versjon = useVersjon(brukerId);
  const [opptatt, setOpptatt] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  async function gjor(jobb: () => Promise<string | null>) {
    setOpptatt(true);
    setFeil(null);
    setFeil(await jobb().catch(() => "Noe gikk galt. Prøv igjen."));
    setOpptatt(false);
  }

  const velg = (kamera: boolean) =>
    gjor(async () => {
      const sti = await hentBilde(kamera, true);
      return sti ? lagreProfilbilde(brukerId, sti) : null;
    });

  function spor() {
    const valg: AlertButton[] = [
      { text: "Ta bilde", onPress: () => void velg(true) },
      { text: "Velg bilde", onPress: () => void velg(false) },
    ];
    if (versjon) valg.push({ text: "Fjern bildet", style: "destructive", onPress: () => void gjor(() => fjernProfilbilde(brukerId)) });
    // Android viser høyst tre valg. Der lukkes spørsmålet med et trykk utenfor.
    if (Platform.OS === "ios") valg.push({ text: "Avbryt", style: "cancel" });
    Alert.alert("Profilbilde", "Kolleger i bedriften ser bildet.", valg, { cancelable: true });
  }

  return (
    <View style={styles.mitt}>
      <Profilbilde brukerId={brukerId} navn={navn} str={104} />
      <Text style={{ color: c.text, fontSize: 22, fontWeight: "600", textAlign: "center" }}>{navn}</Text>
      <Text style={{ color: c.muted, fontSize: 15, textAlign: "center" }}>{epost}</Text>
      <Knapp variant="tekst" tekst={versjon ? "Endre bilde" : "Legg til bilde"} onPress={spor} opptatt={opptatt} />
      {feil && <Text accessibilityRole="alert" style={{ color: c.crit, fontSize: 15, textAlign: "center" }}>{feil}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  rund: { overflow: "hidden", alignItems: "center", justifyContent: "center" },
  mitt: { alignItems: "center", gap: 6, marginBottom: 12 },
});
