// Skann QR-etiketten på et objekt (brannslukker, sluk, lekeplass) og gå rett til det.
// Etiketten har lenken {web}/o/{kort-id} (eldre etiketter har hele uuid-en). Bare id-en brukes, så det virker også uten dekning.
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { kortIdTilUuid } from "../lib/kortid";
import { useTheme } from "../lib/theme";

const OBJEKT = /\/o\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/i;

export default function Skann() {
  const { c, radius, size } = useTheme();
  const [tillatelse, spor] = useCameraPermissions();
  const [ukjent, setUkjent] = useState(false);
  const ferdig = useRef(false);

  function skannet(data: string) {
    if (ferdig.current) return;
    const m = data.match(OBJEKT);
    const id = m && (kortIdTilUuid(m[1]) ?? (m[1].length === 36 ? m[1] : null));
    if (!id) return setUkjent(true);
    ferdig.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.replace({ pathname: "/objekt/[id]", params: { id: id.toLowerCase() } });
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Skann etikett</Text>
      </View>

      {!tillatelse ? null : tillatelse.granted ? (
        <View style={[styles.kamera, { borderRadius: radius.card, borderColor: c.line }]}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => skannet(data)}
          />
        </View>
      ) : (
        <View style={{ padding: 16, gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 17 }}>SpjelkDrift trenger kameraet for å lese QR-etiketten.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void spor()}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton }]}
          >
            <Text style={{ color: c.onAction, fontSize: 18, fontWeight: "600" }}>Gi tilgang til kameraet</Text>
          </Pressable>
          {!tillatelse.canAskAgain && (
            <Text style={{ color: c.muted, fontSize: 15 }}>Har du sagt nei før, slår du det på i Innstillinger for SpjelkDrift.</Text>
          )}
        </View>
      )}

      <Text style={{ color: ukjent ? c.crit : c.muted, fontSize: 15, textAlign: "center", padding: 16 }}>
        {ukjent ? "Koden er ikke en SpjelkDrift-etikett." : "Hold kameraet mot QR-koden på etiketten."}
      </Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 16, paddingTop: 4, gap: 2 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  kamera: { flex: 1, margin: 16, overflow: "hidden", borderWidth: 1 },
  knapp: { alignItems: "center", justifyContent: "center" },
});
