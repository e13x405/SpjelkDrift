// Ring en kollega: alle med nummer, ledere først, og nummeret ditt nederst. Listen huskes på telefonen, for man
// kan ofte ringe selv om det ikke er dekning til data.
import type { Schemas } from "@spjelkdrift/api";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { Knapp } from "../components/Knapp";
import { Gruppe, GruppeTittel, Rad, Tom } from "../components/Liste";
import { Profilbilde } from "../components/Profilbilde";
import { Tilbake } from "../components/Tilbake";
import * as lager from "../lib/lager";
import { meld } from "../lib/melding";
import { ring } from "../lib/ring";
import { ApiFeil, hent } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";
import { useMeg } from "../lib/useMeg";

type Kollega = Schemas["OrgColleague"];
const NOKKEL = "kolleger_telefon";

export default function Ring() {
  const { c, radius, size } = useTheme();
  const { me, rolle } = useMeg();
  const [alle, setAlle] = useState<Kollega[] | null>(null);
  const [skrevet, setSkrevet] = useState<string | null>(null);
  const [lagrer, setLagrer] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  const les = useCallback(async () => {
    try {
      const svar = await hent(({ signal, header }) => api.GET("/api/org/kolleger", { params: { header }, signal }));
      setAlle(svar);
      await lager.skrivMellomlager(NOKKEL, svar);
    } catch (e) {
      // Uten tilgang lenger skal numrene bort fra telefonen. Uten dekning beholdes de.
      if (e instanceof ApiFeil && (e.status === 401 || e.status === 403)) {
        await lager.slettNokkel(NOKKEL);
        return setAlle([]);
      }
      setAlle((na) => na ?? []);
    }
  }, []);

  useEffect(() => {
    void lager
      .lesNokkel<Kollega[]>(NOKKEL)
      .then((k) => k && setAlle(k))
      .then(les);
  }, [les]);

  const meg = alle?.find((k) => k.id === me?.user.id);
  const mittNr = skrevet ?? meg?.phone ?? "";
  const andre = (alle ?? []).filter((k) => k.id !== me?.user.id);
  const erLeder = (k: Kollega) => k.role === "administrator" || k.role === "driftsleder";
  const grupper = [
    { tittel: "Ledere", folk: andre.filter((k) => k.phone && erLeder(k)) },
    { tittel: "Kolleger", folk: andre.filter((k) => k.phone && !erLeder(k)) },
  ].filter((g) => g.folk.length > 0);
  const uten = andre.filter((k) => !k.phone).map((k) => k.name);
  const innleid = rolle === "leverandor";

  async function lagre() {
    if (!me) return;
    setLagrer(true);
    setFeil(null);
    try {
      await hent(async ({ signal, header }) => {
        const svar = await api.PUT("/api/org/medlemmer/{id}/telefon", {
          params: { header, path: { id: me.user.id } },
          body: { phone: mittNr.trim() || null },
          signal,
        });
        return { ...svar, data: svar.response.ok };
      });
      await les();
      setSkrevet(null);
      meld({ tekst: "Nummeret er lagret" });
    } catch (e) {
      setFeil(e instanceof ApiFeil ? e.message : "Får ikke kontakt. Prøv igjen når du har dekning.");
    } finally {
      setLagrer(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Tilbake />
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>{innleid ? "Nummeret ditt" : "Ring en kollega"}</Text>
        {!innleid && alle && grupper.length === 0 && (
          <Tom ikon="telefon" tittel="Ingen numre ennå" tekst="Kollegene legger inn nummeret sitt her, eller lederen gjør det på web." />
        )}
        {grupper.map((g) => (
          <View key={g.tittel}>
            <GruppeTittel>{g.tittel}</GruppeTittel>
            <Gruppe>
              {g.folk.map((k) => (
                <Rad key={k.id} ikon={<Profilbilde brukerId={k.id} navn={k.name} str={40} />} tittel={k.name} under={k.phone!} onPress={() => ring(k.phone!)} tillegg={<Ikon navn="telefon" farge={c.link} str={22} />} />
              ))}
            </Gruppe>
          </View>
        ))}
        {uten.length > 0 && !innleid && <Text style={[styles.note, { color: c.muted }]}>Mangler nummer: {uten.join(", ")}</Text>}

        {alle && (
          <View>
            {!innleid && <GruppeTittel>Nummeret ditt</GruppeTittel>}
            <TextInput
              value={mittNr}
              onChangeText={setSkrevet}
              accessibilityLabel="Nummeret ditt"
              placeholder="Telefonnummer"
              placeholderTextColor={c.muted}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              style={[styles.felt, { color: c.text, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget + 8 }]}
            />
            <Text style={[styles.note, { color: c.muted }]}>Ansatte i bedriften ser nummeret. Kunder ser det ikke.</Text>
            {feil && <Text style={[styles.note, { color: c.crit }]}>{feil}</Text>}
            {mittNr.trim() !== (meg?.phone ?? "") && (
              <View style={{ marginTop: 12 }}>
                <Knapp tekst="Lagre nummeret" onPress={() => void lagre()} opptatt={lagrer} />
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8, paddingHorizontal: 4 },
  felt: { paddingHorizontal: 16, fontSize: 17 },
  note: { fontSize: 15, paddingHorizontal: 16, marginTop: 8 },
});
