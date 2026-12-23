// Låseskjermen når Face ID / Touch ID er slått på. Ligger over appen, så man kommer tilbake dit man var.
// Telefonens egen dialog vises med en gang; knappen er for når den ble avbrutt. Under en tur låses ikke appen,
// så sjåføren aldri må låse opp med hansker i mørket for å se ruta.
// Spør også én gang om brukeren vil låse appen på denne måten, men først neste gang appen åpnes: rett etter innlogging
// spør telefonen allerede om posisjon og varsler.
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { biometriNavn, harSpurt, lasOpp, merkSpurt, settBiometri } from "../lib/biometri";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { Knapp } from "./Knapp";
import { Logo } from "./Logo";

/** Logget brukeren inn siden appen ble åpnet? Står utenfor, for komponenten bygges på nytt når passordet er byttet. */
let nettoppLoggetInn = false;

export function Laas() {
  const { signedIn, laast, lasOpp: apne, signOut } = useSession();
  const { tur } = useTur();
  const { c, radius, size } = useTheme();
  const [navn, setNavn] = useState<string | null>(null);
  const [prover, setProver] = useState(false);
  const spurt = useRef(false);

  useEffect(() => {
    void biometriNavn().then(setNavn);
  }, []);

  // Tur pågår: ikke lås.
  useEffect(() => {
    if (laast && tur) apne();
  }, [laast, tur]);

  async function proev() {
    setProver(true);
    if (await lasOpp()) apne();
    setProver(false);
  }

  // Dialogen kommer av seg selv når appen låses.
  useEffect(() => {
    if (signedIn && laast && !tur) void proev();
  }, [signedIn, laast]);

  // Tilbudet, én gang per telefon.
  useEffect(() => {
    if (!signedIn) nettoppLoggetInn = true;
    if (!signedIn || nettoppLoggetInn || laast || tur || !navn || spurt.current) return;
    spurt.current = true;
    void harSpurt().then((ja) => {
      if (ja) return;
      void merkSpurt();
      Alert.alert(`Lås appen med ${navn}?`, `Da åpner du SpjelkDrift med ${navn}, og ingen andre kan åpne den på telefonen din.`, [
        { text: "Ikke nå", style: "cancel" },
        {
          text: `Bruk ${navn}`,
          onPress: async () => {
            if (await lasOpp()) await settBiometri(true);
          },
        },
      ]);
    });
  }, [signedIn, laast, navn, !!tur]);

  if (!signedIn || !laast || tur) return null;

  return (
    <View style={[StyleSheet.absoluteFill, styles.skjerm, { backgroundColor: c.bg }]}>
      <View style={styles.midt}>
        <Logo variant="ikon" hoyde={64} />
        <Text style={[styles.tittel, { color: c.text }]}>SpjelkDrift er låst</Text>
      </View>
      <View style={styles.knapper}>
        <Knapp tekst={`Lås opp${navn ? ` med ${navn}` : ""}`} ikon="lås" onPress={proev} opptatt={prover} />
        <Pressable accessibilityRole="button" onPress={signOut} style={{ minHeight: size.touchTarget, justifyContent: "center", alignItems: "center" }}>
          <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Logg inn med passord</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  skjerm: { padding: 24, paddingBottom: 48, justifyContent: "space-between", zIndex: 10 },
  midt: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16 },
  tittel: { fontSize: 20, fontWeight: "600" },
  knapper: { gap: 8 },
  knapp: { alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 17, fontWeight: "600" },
});
