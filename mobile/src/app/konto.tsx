// Kontoen min: bytt passord, slett konto, og (med appen Bygg) oppgaver i kalenderen på telefonen. Krever dekning: passordet sjekkes på
// serveren. Andre innlogginger (web, andre telefoner) logges ut, denne beholdes.
import * as Haptics from "expo-haptics";
import { Knapp } from "../components/Knapp";
import { MittProfilbilde } from "../components/Profilbilde";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { tomAlt } from "../lib/lager";
import { meld } from "../lib/melding";
import { api, baseUrl, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Gruppe, GruppeTittel, IkonFlis, Rad } from "../components/Liste";
import { PassordFelt } from "../components/PassordFelt";
import { Tilbake } from "../components/Tilbake";
import { useMeg } from "../lib/useMeg";

const MIN = 8;

export default function Konto() {
  const { c, radius, size } = useTheme();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [visPassord, setVisPassord] = useState(false);
  const [kalender, setKalender] = useState<{ active: boolean; last_opened_at?: string | null } | null>(null);
  const [utenKalender, setUtenKalender] = useState(false);
  const { signOut } = useSession();
  const [sletter, setSletter] = useState(false);
  const [visSlett, setVisSlett] = useState(false);
  const { me, org, modul } = useMeg();
  const [slettPassord, setSlettPassord] = useState("");
  const [slettFeil, setSlettFeil] = useState<string | null>(null);

  function slettKonto() {
    if (!slettPassord) return setSlettFeil("Skriv passordet ditt for å bekrefte");
    Alert.alert("Slette kontoen?", "Navn, e-post og passord fjernes, og du kan ikke logge inn igjen. Det du har registrert blir stående hos bedriften.", [
      { text: "Avbryt", style: "cancel" },
      {
        text: "Slett",
        style: "destructive",
        onPress: async () => {
          setSletter(true);
          setSlettFeil(null);
          try {
            const { response, error } = await api.POST("/api/me/slett", { body: { password: slettPassord } });
            if (!response.ok) return setSlettFeil(error?.message ?? `Feil fra serveren (${response.status})`);
            await tomAlt();
            await signOut();
          } catch {
            setSlettFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
          } finally {
            setSletter(false);
          }
        },
      },
    ]);
  }
  const [kalenderFeil, setKalenderFeil] = useState<string | null>(null);

  const hentKalender = useCallback(async () => {
    try {
      const { data, response } = await api.GET("/api/kalender");
      if (data) setKalender(data);
      // Kunder har ingen oppgaver og får ikke kalender.
      if (response.status === 403) setUtenKalender(true);
    } catch {
      // Uten dekning vises bare knappen.
    }
  }, []);
  useEffect(() => {
    void hentKalender();
  }, [hentKalender]);

  // Lager en ny lenke og åpner den med webcal://, så kalenderappen spør om å abonnere.
  async function leggTilKalender() {
    setKalenderFeil(null);
    try {
      const { data, response, error } = await api.POST("/api/kalender");
      if (!data) {
        setKalenderFeil(error?.message ?? `Feil fra serveren (${response.status})`);
        return;
      }
      const adresse = data.url ?? `${baseUrl.replace(/\/$/, "")}${data.path}`;
      await Linking.openURL(adresse.replace(/^https?:\/\//, "webcal://"));
      void hentKalender();
    } catch {
      setKalenderFeil("Fikk ikke laget lenken. Prøv igjen når du har dekning.");
    }
  }

  async function stoppKalender() {
    setKalenderFeil(null);
    try {
      const { response } = await api.DELETE("/api/kalender");
      if (!response.ok && response.status !== 404) {
        setKalenderFeil(`Feil fra serveren (${response.status})`);
        return;
      }
      void hentKalender();
    } catch {
      setKalenderFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    }
  }

  async function lagre() {
    if (!naa) return setFeil("Skriv passordet du har nå");
    if (nytt.length < MIN) return setFeil(`Det nye passordet må ha minst ${MIN} tegn`);
    setSender(true);
    setFeil(null);
    try {
      const { response, error } = await api.PUT("/api/me/passord", { body: { current: naa, new: nytt } });
      if (!response.ok) {
        setFeil(error?.message ?? `Feil fra serveren (${response.status})`);
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setVisPassord(false);
      meld({ tekst: "Passordet er byttet" });
      setNaa("");
      setNytt("");
    } catch {
      setFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Tilbake />
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>Konto</Text>
        {me && org ? (
          <MittProfilbilde brukerId={me.user.id} navn={me.user.name} epost={me.user.email} />
        ) : (
          <Gruppe>
            <Rad tittel={me?.user.name ?? " "} under={me?.user.email} />
          </Gruppe>
        )}
        {modul("bygg") && !utenKalender && (
          <>
        <GruppeTittel>Oppgaver i kalenderen</GruppeTittel>
        <Text style={{ color: c.muted, fontSize: 15 }}>
          Oppgaver med frist dukker opp i kalenderen på telefonen og oppdateres av seg selv. Lenken er personlig, ikke del den.
        </Text>
        {kalender?.active && (
          <Text style={{ color: c.text, fontSize: 15 }}>
            {kalender.last_opened_at
              ? `I bruk. Kalenderen hentet sist ${new Date(kalender.last_opened_at).toLocaleString("nb-NO", { dateStyle: "short", timeStyle: "short" })}.`
              : "Lenken er laget, men kalenderen har ikke hentet den ennå."}
          </Text>
        )}
        <View style={{ flexDirection: "row", gap: 12, flexWrap: "wrap" }}>
          <Pressable
            accessibilityRole="button"
            onPress={leggTilKalender}
            style={[styles.sekundar, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
          >
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
              {kalender?.active ? "Lag ny lenke" : "Legg til i kalenderen"}
            </Text>
          </Pressable>
          {kalender?.active && (
            <Pressable accessibilityRole="button" onPress={stoppKalender} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
              <Text style={{ color: c.link, fontSize: 16 }}>Stopp</Text>
            </Pressable>
          )}
        </View>
        {kalenderFeil && (
          <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{kalenderFeil}</Text>
        )}
          </>
        )}

        <View style={{ height: 6 }} />
        {!visPassord ? (
          <Gruppe>
            <Rad ikon={<IkonFlis navn="lås" />} tittel="Bytt passord" onPress={() => setVisPassord(true)} />
          </Gruppe>
        ) : (
          <View style={{ gap: 10 }}>
            <PassordFelt inni navn="Passordet du har nå" verdi={naa} onVerdi={setNaa} autoFocus />
            <PassordFelt inni nytt navn={`Nytt passord (minst ${MIN} tegn)`} verdi={nytt} onVerdi={setNytt} onFerdig={lagre} />
            {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
            <Knapp tekst={sender ? "Lagrer …" : "Bytt passord"} onPress={lagre} opptatt={sender} />
            <Text style={[styles.hjelp, { color: c.muted }]}>Du blir logget ut på web og andre telefoner, men ikke her.</Text>
          </View>
        )}

        <View style={{ marginTop: 24, gap: 10 }}>
          {!visSlett ? (
            <Gruppe>
              <Pressable accessibilityRole="button" onPress={() => setVisSlett(true)} style={({ pressed }) => [styles.slett, { minHeight: size.touchTarget + 8, backgroundColor: pressed ? c.raised : "transparent" }]}>
                <Text style={{ color: c.crit, fontSize: 17 }}>Slett kontoen …</Text>
              </Pressable>
            </Gruppe>
          ) : (
            <>
              <Text style={[styles.hjelp, { color: c.text }]}>
                Navn, e-post og passord fjernes, og du er ute av alle bedrifter. Det du har registrert, blir stående hos bedriften.
              </Text>
              <PassordFelt inni navn="Passordet ditt" verdi={slettPassord} onVerdi={setSlettPassord} autoFocus />
              {slettFeil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{slettFeil}</Text>}
              <Pressable accessibilityRole="button" onPress={slettKonto} disabled={sletter} style={[styles.slett, { minHeight: size.touchTarget }]}>
                <Text style={{ color: c.crit, fontSize: 17, fontWeight: "600" }}>{sletter ? "Sletter …" : "Slett kontoen min"}</Text>
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  hjelp: { fontSize: 15, paddingHorizontal: 4 },
  slett: { alignItems: "center", justifyContent: "center" },
  merknad: { padding: 12, fontSize: 15 },
  sekundar: { borderWidth: 1, paddingHorizontal: 16, justifyContent: "center" },
});
