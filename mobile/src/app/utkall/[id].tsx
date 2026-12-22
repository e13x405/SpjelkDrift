// Et utkall: meldingen fra driftsleder, hvilken rute eller hvilke steder, og «Jeg kommer» / «Kan ikke».
// Lederen ser svarene her. Svaret går i køen, så det kommer fram selv med dårlig dekning.
import type { Schemas } from "@spjelkdrift/api";
import { Knapp } from "../../components/Knapp";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as lager from "../../lib/lager";
import { hent, IkkeKontakt } from "../../lib/sesongdrift";
import { api } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { svarPaaUtkall } from "../../lib/utkall";
import { Gruppe, GruppeTittel, Rad } from "../../components/Liste";
import { Tilbake } from "../../components/Tilbake";

type Utkall = Schemas["Callout"];

const klokke = (s: string) => new Date(s).toLocaleString("nb-NO", { weekday: "short", hour: "2-digit", minute: "2-digit" });
const ORD = { venter: "Ikke svart", ja: "Kommer", nei: "Kan ikke" } as const;

export default function UtkallSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius } = useTheme();
  const [u, setU] = useState<Utkall | null>(null);
  const [meg, setMeg] = useState<string | null>(null);
  const [lokalt, setLokalt] = useState<"ja" | "nei" | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  /** Uten dekning kan man svare likevel, for svaret går i køen. */
  const [utenDekning, setUtenDekning] = useState(false);

  useEffect(() => {
    void lager.lesNokkel<Schemas["MeResponse"]>("meg").then((m) => setMeg(m?.user.id ?? null));
    hent(({ signal, header }) => api.GET("/api/utkall", { params: { header }, signal }))
      .then((liste) => {
        const funnet = liste.find((x) => x.id === id);
        if (funnet) setU(funnet);
        else setFeil("Fant ikke utkallet. Det kan være eldre enn i går.");
      })
      .catch((e: Error) => {
        setFeil(e.message);
        setUtenDekning(e instanceof IkkeKontakt);
      });
  }, [id]);

  function svar(answer: "ja" | "nei") {
    setLokalt(answer);
    void svarPaaUtkall(u ?? { id }, answer);
    // Ja: rett til kartet, med ruten valgt.
    if (answer === "ja") router.dismissTo("/");
  }

  const mitt = u?.answers.find((a) => a.user_id === meg);
  const andre = u?.answers.filter((a) => a.user_id !== meg) ?? [];
  const mittSvar = lokalt ?? mitt?.answer ?? null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>{u?.route_name ? `Utkall: ${u.route_name}` : "Utkall"}</Text>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {!u && !feil && <ActivityIndicator color={c.muted} style={{ marginTop: 40 }} />}
        {u && (
          <>
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {[u.created_by_name, klokke(u.created_at)].filter(Boolean).join(" · ")}
            </Text>
            <Text style={{ color: c.text, fontSize: 20, marginTop: 8 }}>{u.message}</Text>
            {u.site_names.length > 0 && <Text style={{ color: c.muted, fontSize: 16, marginTop: 8 }}>{u.site_names.join(", ")}</Text>}
            {mittSvar && mittSvar !== "venter" && (
              <Text style={{ color: c.text, fontSize: 16, marginTop: 12 }}>Du har svart: {ORD[mittSvar]}</Text>
            )}
            {andre.length > 0 && (
              <View>
                <GruppeTittel>Svar</GruppeTittel>
                <Gruppe>
                {andre.map((a) => (
                  <Rad
                    key={a.user_id}
                    tittel={a.name}
                    hoyre={`${ORD[a.answer]}${a.answered_at ? ` ${new Date(a.answered_at).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })}` : ""}`}
                  />
                ))}
                </Gruppe>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {(mitt || utenDekning) && (
        <View style={styles.bunn}>
          <Knapp tekst={mittSvar === "nei" ? "Jeg kommer likevel" : mittSvar === "ja" ? "Vis kartet" : "Jeg kommer"} onPress={() => svar("ja")} />
          {mittSvar !== "nei" && <Knapp variant="sekundar" tekst={mittSvar === "ja" ? "Kan ikke likevel" : "Kan ikke"} onPress={() => svar("nei")} />}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tittel: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6 },
  merknad: { padding: 12, fontSize: 15, marginTop: 8 },
  bunn: { padding: 16, paddingBottom: 8, gap: 12 },
});
