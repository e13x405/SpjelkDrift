// Kontoen min: bytt passord, slett konto, og (med appen Bygg) oppgaver i kalenderen på telefonen. Krever dekning: passordet sjekkes på
// serveren. Andre innlogginger (web, andre telefoner) logges ut, denne beholdes.
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { tomAlt } from "../lib/lager";
import { api, baseUrl, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Tilbake } from "../components/Tilbake";
import { useMeg } from "../lib/useMeg";

const MIN = 8;

export default function Konto() {
  const { c, radius, size } = useTheme();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [ferdig, setFerdig] = useState(false);
  const [kalender, setKalender] = useState<{ active: boolean; last_opened_at?: string | null } | null>(null);
  const [utenKalender, setUtenKalender] = useState(false);
  const { signOut } = useSession();
  const [sletter, setSletter] = useState(false);
  const [visSlett, setVisSlett] = useState(false);
  const { modul } = useMeg();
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
    if (nytt !== igjen) return setFeil("De to nye passordene er ikke like");
    setSender(true);
    setFeil(null);
    try {
      const { response, error } = await api.PUT("/api/me/passord", { body: { current: naa, new: nytt } });
      if (!response.ok) {
        setFeil(error?.message ?? `Feil fra serveren (${response.status})`);
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFerdig(true);
      setNaa("");
      setNytt("");
      setIgjen("");
    } catch {
      setFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  const felt = [
    styles.felt,
    { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Tilbake />
        {modul("bygg") && !utenKalender && (
          <>
        <Text style={[styles.tittel, { color: c.text }]}>Oppgaver i kalenderen</Text>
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

        <Text style={[styles.tittel, { color: c.text, marginTop: modul("bygg") && !utenKalender ? 16 : 0 }]}>Bytt passord</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>
          Du blir logget ut andre steder, for eksempel på web og andre telefoner. Her er du fortsatt logget inn.
        </Text>
        <TextInput
          value={naa}
          onChangeText={setNaa}
          placeholder="Passordet du har nå"
          placeholderTextColor={c.muted}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          style={[felt, { marginTop: 12 }]}
        />
        <TextInput
          value={nytt}
          onChangeText={setNytt}
          placeholder={`Nytt passord (minst ${MIN} tegn)`}
          placeholderTextColor={c.muted}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          style={felt}
        />
        <TextInput
          value={igjen}
          onChangeText={setIgjen}
          placeholder="Nytt passord en gang til"
          placeholderTextColor={c.muted}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          onSubmitEditing={lagre}
          style={felt}
        />
        {ferdig && (
          <Text style={[styles.merknad, { color: c.text, backgroundColor: c.accentBg, borderRadius: radius.control }]}>
            Passordet er byttet.
          </Text>
        )}

        {!visSlett ? (
          <Pressable accessibilityRole="button" onPress={() => setVisSlett(true)} style={{ minHeight: size.touchTarget, justifyContent: "center", marginTop: 16 }}>
            <Text style={{ color: c.crit, fontSize: 16 }}>Slett kontoen …</Text>
          </Pressable>
        ) : (
          <>
          <Text style={[styles.tittel, { color: c.text, marginTop: 24 }]}>Slett kontoen</Text>
          <Text style={{ color: c.muted, fontSize: 15 }}>
            Fjerner navn, e-post og passord og tar deg ut av alle bedrifter. Det du har registrert blir stående hos bedriften.
          </Text>
          <TextInput
            value={slettPassord}
            onChangeText={setSlettPassord}
            placeholder="Passordet ditt"
            placeholderTextColor={c.muted}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            style={felt}
          />
          {slettFeil && (
            <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{slettFeil}</Text>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={slettKonto}
            disabled={sletter}
            style={{ minHeight: size.touchTarget, justifyContent: "center" }}
          >
            <Text style={{ color: c.crit, fontSize: 16, fontWeight: "600" }}>{sletter ? "Sletter …" : "Slett kontoen min"}</Text>
          </Pressable>
          </>
        )}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={lagre}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Bytt passord"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  sekundar: { borderWidth: 1, paddingHorizontal: 16, justifyContent: "center" },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "600" },
});
