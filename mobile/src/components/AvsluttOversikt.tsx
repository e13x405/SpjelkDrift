// Vises når sjåføren vil avslutte turen og noen steder ikke er markert, så ingen blir glemt i stillhet.
// Den hindrer aldri sjåføren i å avslutte, og den bruker bare det som ligger på telefonen, så den virker uten dekning.
import { Knapp } from "./Knapp";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Markering, Stopp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

type Props = {
  /** Stedene som ikke var markert da oversikten ble åpnet. De blir stående når de markeres, så et feiltrykk kan rettes. */
  steder: Stopp[];
  onMarker: (sted: Stopp, status: Markering | null) => Promise<void>;
  onFortsett: () => void;
  onAvslutt: () => void;
};

const VALG: { verdi: Markering; navn: string }[] = [
  { verdi: "ferdig", navn: "Ferdig" },
  { verdi: "hoppet_over", navn: "Hoppet over" },
];

const klokke = (iso: string) => new Date(iso).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });

export function AvsluttOversikt({ steder, onMarker, onFortsett, onAvslutt }: Props) {
  const { c, radius, size } = useTheme();
  const inn = useSafeAreaInsets();
  const igjen = steder.filter((s) => s.status === "venter" || s.status === "besokt").length;
  // Der GPS-en så bilen, er stedet som regel gjort. Da holder det med ett svar for alle.
  const bilenVar = steder.filter((s) => s.arrived_at && (s.status === "venter" || s.status === "besokt"));

  // Ett om gangen, for hvert svar lagres oppå det forrige.
  async function ferdigMedAlle() {
    for (const s of bilenVar) await onMarker(s, "ferdig");
  }

  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, paddingTop: inn.top + 20, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
      <View style={styles.topp}>
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>
          {igjen === 0 ? "Alle steder er markert" : igjen === 1 ? "1 sted er ikke markert" : `${igjen} steder er ikke markert`}
        </Text>
        <Text style={{ color: c.muted, fontSize: 17, lineHeight: 22 }}>
          {igjen === 0 ? "Du kan avslutte turen." : "Du kan også avslutte uten å svare."}
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.liste}>
        {bilenVar.length > 1 && (
          <Knapp variant="sekundar" ikon="hake" tekst={`Ferdig med de ${bilenVar.length} der bilen var`} onPress={() => void ferdigMedAlle()} />
        )}
        {steder.map((s) => (
          <View key={s.site_id} style={[styles.kort, { backgroundColor: c.surface, borderRadius: radius.card }]}>
            <View>
              <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }} numberOfLines={2}>{s.name}</Text>
              {s.arrived_at && <Text style={{ color: c.muted, fontSize: 15 }}>Bilen var her kl. {klokke(s.arrived_at)}</Text>}
            </View>
            <View style={styles.rad}>
              {VALG.map((v) => {
                const valgt = s.status === v.verdi;
                return (
                  <Pressable
                    key={v.verdi}
                    accessibilityRole="button"
                    accessibilityState={{ selected: valgt }}
                    accessibilityLabel={`${s.name}: ${v.navn}`}
                    onPress={() => void onMarker(s, valgt ? null : v.verdi)}
                    style={[styles.valg, { borderRadius: radius.control, minHeight: size.glove, backgroundColor: valgt ? c.accentBg : c.raised }]}
                  >
                    {valgt && <Ikon navn="hake" farge={c.text} str={18} />}
                    <Text style={{ color: c.text, fontSize: 17, fontWeight: valgt ? "600" : "400" }}>{v.navn}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>

      <View style={styles.bunn}>
        <Knapp tekst="Avslutt turen" onPress={onAvslutt} />
        <Knapp variant="sekundar" tekst="Fortsett turen" onPress={onFortsett} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 20, gap: 4, paddingBottom: 14 },
  tittel: { fontSize: 26, fontWeight: "600", letterSpacing: -0.5 },
  liste: { paddingHorizontal: 16, gap: 10, paddingBottom: 12 },
  kort: { padding: 14, gap: 12 },
  rad: { flexDirection: "row", gap: 10 },
  valg: { flex: 1, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  bunn: { paddingHorizontal: 16, paddingTop: 10, gap: 10 },
});
