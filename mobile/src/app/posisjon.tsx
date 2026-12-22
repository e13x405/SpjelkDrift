// Hvorfor posisjon må stå på «Alltid», vist før telefonen spør. Er det svart feil, viser skjermen i stedet
// hvordan det rettes i Innstillinger, for telefonen spør ikke på nytt. Lukkes av seg selv når alt er riktig.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Knapp } from "../components/Knapp";
import { Gruppe, IkonFlis, Rad } from "../components/Liste";
import { meld } from "../lib/melding";
import { ALLTID, beOmTilgang, erKlar, harSpurtOmAlltid, hvaErFeil, useTilgang } from "../lib/posisjonstilgang";
import { registrerPush } from "../lib/push";
import { useTheme } from "../lib/theme";

export default function Posisjon() {
  const { c, size } = useTheme();
  const { tilgang, les } = useTilgang();
  const [spurt, setSpurt] = useState<boolean | null>(null);
  const [opptatt, setOpptatt] = useState(false);
  const ferdig = useRef(false);

  // Lov til varsler kommer etter posisjonen, aldri oppå den.
  useEffect(() => () => void registrerPush(true), []);

  useEffect(() => {
    void harSpurtOmAlltid().then(setSpurt).catch(() => setSpurt(false));
  }, []);

  useEffect(() => {
    if (!tilgang || !erKlar(tilgang) || opptatt || ferdig.current) return;
    ferdig.current = true;
    meld({ tekst: "Posisjon er klar", undertekst: "Hele turen blir registrert, også med skjermen låst" });
    lukk();
  }, [tilgang, opptatt]);

  function lukk() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  async function fortsett() {
    setOpptatt(true);
    await beOmTilgang().catch(() => {});
    setSpurt(await harSpurtOmAlltid().catch(() => true));
    les();
    setOpptatt(false);
  }

  if (!tilgang || spurt === null || erKlar(tilgang)) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  // Telefonen kan bare spørre når den ikke har fått svar før. Ellers må det rettes i Innstillinger.
  const kanSporre = tilgang.telefonPa && (tilgang.svar === "ikkeSpurt" || (tilgang.svar === "iBruk" && !spurt));
  const feil = hvaErFeil(tilgang);
  const steg = [
    !tilgang.telefonPa &&
      (Platform.OS === "android" ? "Slå på posisjon for telefonen" : "Slå på Stedstjenester i Innstillinger, under Personvern og sikkerhet"),
    tilgang.telefonPa && "Trykk «Åpne innstillinger» og så «Posisjon»",
    tilgang.telefonPa && tilgang.svar !== "alltid" && `Velg «${ALLTID}»`,
    tilgang.telefonPa && (!tilgang.noyaktig || tilgang.svar === "avslatt") && "Slå på «Nøyaktig posisjon»",
    "Gå tilbake til SpjelkDrift",
  ].filter((s) => typeof s === "string");

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        {kanSporre || opptatt ? (
          <>
            <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>La telefonen registrere turen</Text>
            <Text style={[styles.ingress, { color: c.muted }]}>For at hele turen skal komme med, må posisjon stå på «{ALLTID}».</Text>
            <Gruppe>
              <Rad ikon={<IkonFlis navn="lås" />} tittel="Virker med skjermen låst" under="Ellers kan sporet stoppe når skjermen slukker." />
              <Rad ikon={<IkonFlis navn="spill" />} tittel="Bare når du er på tur" under="Fra du starter turen til du avslutter den." />
              <Rad ikon={<IkonFlis navn="person" />} tittel="Ikke resten av dagen" under="Lederen ser turene dine, og følger deg ikke ellers." />
            </Gruppe>
            <Text style={[styles.merknad, { color: c.text }]}>
              {Platform.OS === "android"
                ? `Først spør telefonen om posisjon. Så åpnes innstillingene, og der velger du «${ALLTID}».`
                : "Telefonen kan spørre to ganger. Tillat først mens appen er i bruk, og så alltid."}
            </Text>
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>{feil?.tittel}</Text>
            <Text style={[styles.ingress, { color: c.muted }]}>
              {tilgang.svar === "iBruk" && tilgang.noyaktig ? "Da kan deler av turen mangle i turloggen." : feil?.tekst} Slik retter du det:
            </Text>
            <Gruppe>
              {steg.map((s, i) => (
                <Rad
                  key={s}
                  ikon={
                    <View style={[styles.tall, { backgroundColor: c.accentBg }]}>
                      <Text style={{ color: c.link, fontSize: 17, fontWeight: "700" }}>{i + 1}</Text>
                    </View>
                  }
                  tittel={s}
                />
              ))}
            </Gruppe>
            <Text style={[styles.merknad, { color: c.muted }]}>Sporet registreres bare mens en tur pågår.</Text>
          </>
        )}
      </ScrollView>
      <View style={styles.bunn}>
        {kanSporre || opptatt ? (
          <Knapp tekst="Fortsett" onPress={() => void fortsett()} opptatt={opptatt} />
        ) : (
          <Knapp tekst="Åpne innstillinger" onPress={() => void Linking.openSettings()} />
        )}
        <Pressable accessibilityRole="button" onPress={lukk} disabled={opptatt} style={{ minHeight: size.touchTarget, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17, fontWeight: "600" }}>Ikke nå</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 48, gap: 12 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8, paddingHorizontal: 4 },
  ingress: { fontSize: 18, paddingHorizontal: 4, marginBottom: 12 },
  merknad: { fontSize: 16, paddingHorizontal: 4, marginTop: 8 },
  tall: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  bunn: { padding: 16, paddingBottom: 12, gap: 4 },
});
