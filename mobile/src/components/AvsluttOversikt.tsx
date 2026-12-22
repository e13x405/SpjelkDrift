// Vises når sjåføren vil avslutte turen og noen steder ikke er markert, så ingen blir glemt i stillhet.
// Den hindrer aldri sjåføren i å avslutte, og den bruker bare det som ligger på telefonen, så den virker uten dekning.
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Markering, Stopp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

type Props = {
  /** Stedene som ikke var markert da oversikten ble åpnet. De blir stående når de markeres, så et feiltrykk kan rettes. */
  steder: Stopp[];
  onMarker: (sted: Stopp, status: Markering | null) => void;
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
  const knapp = { borderRadius: radius.control, minHeight: size.gloveButton };

  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, paddingTop: inn.top + 20, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
      <View style={styles.topp}>
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>
          {igjen === 0 ? "Alle steder er markert" : igjen === 1 ? "1 sted er ikke markert" : `${igjen} steder er ikke markert`}
        </Text>
        <Text style={{ color: c.muted, fontSize: 17, lineHeight: 22, minHeight: 44 }}>
          {igjen === 0 ? "Du kan avslutte turen." : "Er de ferdige, eller hoppet du over dem? Du kan også avslutte uten å svare."}
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.liste}>
        {steder.map((s) => (
          <View key={s.site_id} style={[styles.kort, { backgroundColor: c.surface, borderRadius: radius.card }]}>
            <View>
              <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }} numberOfLines={2}>{s.name}</Text>
              {s.arrived_at && <Text style={{ color: c.muted, fontSize: 15 }}>GPS-en så bilen her kl. {klokke(s.arrived_at)}</Text>}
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
                    onPress={() => onMarker(s, valgt ? null : v.verdi)}
                    style={[styles.valg, { borderRadius: radius.control, minHeight: size.glove, backgroundColor: valgt ? c.accentBg : c.raised }]}
                  >
                    {valgt && <Ikon navn="hake" farge={c.text} str={18} />}
                    <Text style={{ color: c.text, fontSize: 17, fontWeight: valgt ? "700" : "500" }}>{v.navn}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>

      <View style={styles.bunn}>
        <Pressable
          accessibilityRole="button"
          onPress={onAvslutt}
          style={({ pressed }) => [styles.knapp, knapp, { backgroundColor: c.action, opacity: pressed ? 0.9 : 1 }]}
        >
          <Text style={{ color: c.onAction, fontSize: 21, fontWeight: "600" }}>Avslutt turen</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onFortsett} style={[styles.knapp, knapp, { backgroundColor: c.raised }]}>
          <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }}>Fortsett turen</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 20, gap: 4, paddingBottom: 14 },
  tittel: { fontSize: 28, fontWeight: "700", letterSpacing: -0.5 },
  liste: { paddingHorizontal: 16, gap: 10, paddingBottom: 12 },
  kort: { padding: 14, gap: 12 },
  rad: { flexDirection: "row", gap: 10 },
  valg: { flex: 1, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  bunn: { paddingHorizontal: 16, paddingTop: 10, gap: 10 },
  knapp: { alignItems: "center", justifyContent: "center" },
});
