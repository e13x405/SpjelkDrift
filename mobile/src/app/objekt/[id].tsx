// Et objekt etter skanning: hva og hvor, sist utført, neste forfall, åpne oppgaver og «Meld avvik».
// Uten dekning vises det som ble hentet sist, og oppgavene fra telefonen.
import type { Schemas } from "@spjelkdrift/api";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../../components/Ikon";
import { Knapp } from "../../components/Knapp";
import * as lager from "../../lib/lager";
import { hentBygget, lesRunde } from "../../lib/runde";
import { ApiFeil, hent } from "../../lib/sesongdrift";
import { api } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { frist, useOppgaver } from "../../lib/useOppgaver";
import { Tilbake } from "../../components/Tilbake";

type Detalj = Schemas["ObjektDetalj"];

const dato = (s: string) => new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });

export default function Objekt() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size } = useTheme();
  const { oppgaver } = useOppgaver();
  const [d, setD] = useState<Detalj | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const nokkel = `objekt_${id}`;
  // Står objektet i et bygg som kontrolleres, tilbys kontrollen med en gang (også uten oppgave).
  const [kontroll, setKontroll] = useState<{ sted: string; paagar: boolean } | null>(null);

  useEffect(() => {
    hent(({ signal, header }) => api.GET("/api/objekter/{id}", { params: { header, path: { id } }, signal }))
      .then((svar) => {
        setD(svar);
        void lager.skrivMellomlager(nokkel, svar);
      })
      .catch(async (e: Error) => {
        if (e instanceof ApiFeil && e.status === 404) return setFeil("Fant ikke objektet. Etiketten kan høre til en annen bedrift.");
        const lagret = await lager.lesNokkel<Detalj>(nokkel);
        if (lagret) setD(lagret);
        else setFeil("Ingen dekning. Du kan likevel melde avvik på objektet.");
      });
  }, [id]);

  useEffect(() => {
    const sted = d?.object.site_id;
    if (!sted) return;
    void hentBygget(sted)
      .then(async (b) => {
        if (!b?.units.some((u) => u.id === id)) return;
        setKontroll({ sted, paagar: !!(await lesRunde(sted)) });
      })
      .catch(() => {});
  }, [d?.object.site_id, id]);

  const apne = oppgaver.filter((o) => o.object_id === id && (o.status === "apen" || o.status === "pagar"));
  const o = d?.object;
  const navn = o?.name ?? apne[0]?.object_name ?? "Objekt";

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>{navn}</Text>
        {o && (
          <Text style={{ color: c.muted, fontSize: 16 }}>
            {[o.site_name, o.location, o.category].filter(Boolean).join(" · ")}
          </Text>
        )}
        {feil && <Text style={[styles.merknad, { color: c.text, backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.control }]}>{feil}</Text>}

        {d && (
          <View style={[styles.kort, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card }]}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Sist utført</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>
              {d.last_completed_at ? `${dato(d.last_completed_at)} · ${d.last_completed_title}` : "Ingen utførte oppgaver ennå"}
            </Text>
            {d.next_due && (
              <>
                <Text style={[styles.overskrift, { color: c.muted, marginTop: 8 }]}>Neste i årshjulet</Text>
                <Text style={{ color: c.text, fontSize: 16 }}>
                  {dato(d.next_due)} · {d.next_due_title}
                </Text>
              </>
            )}
            {!!o?.note && <Text style={{ color: c.muted, fontSize: 15, marginTop: 8 }}>{o.note}</Text>}
          </View>
        )}

        <Text style={[styles.overskrift, { color: c.muted, marginTop: 12 }]}>Åpne oppgaver</Text>
        {apne.length === 0 && <Text style={{ color: c.muted, fontSize: 16 }}>Ingen åpne oppgaver på objektet.</Text>}
        {apne.map((t) => {
          const f = frist(t.due_date);
          return (
            <Pressable
              key={t.id}
              accessibilityRole="button"
              onPress={() => router.push({ pathname: "/oppgave/[id]", params: { id: t.id } })}
              style={[styles.rad, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card, minHeight: size.touchTarget }]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{t.title}</Text>
                {f && <Text style={{ color: f.over ? c.crit : c.muted, fontSize: 14 }}>{f.tekst}</Text>}
              </View>
              <Ikon navn="neste" farge={c.muted} str={18} />
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line, gap: 8 }]}>
        {kontroll && (
          <Knapp
            tekst={kontroll.paagar ? "Fortsett kontrollen" : "Start kontroll"}
            ikon="liste"
            onPress={() => router.push({ pathname: "/runde/[sted]", params: { sted: kontroll.sted } })}
          />
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.push({ pathname: "/avvik", params: { objekt: id, ...(o ? { sted: o.site_id } : {}), navn: [navn, o?.site_name].filter(Boolean).join(" · ") } })
          }
          style={[styles.sekundar, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
        >
          <Ikon navn="avvik" farge={c.text} str={20} />
          <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Meld avvik</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 8 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  overskrift: { fontSize: 14, fontWeight: "500" },
  kort: { borderWidth: 1, padding: 14, gap: 2, marginTop: 8 },
  rad: { borderWidth: 1, padding: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  merknad: { padding: 12, fontSize: 15, borderWidth: 1 },
  bunn: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  sekundar: { borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});
