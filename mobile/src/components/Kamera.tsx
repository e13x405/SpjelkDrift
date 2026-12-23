// Appens eget kamera: bildet fyller skjermen, og et lavt ark har utløseren midt på, der tommelen er.
// Kameraet blir stående åpent til «Ferdig», så det er ett trykk per bilde. Lyset kan slås på, for mye av jobben gjøres om natten.
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useRef, useState } from "react";
import { ActivityIndicator, Image, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { paaFoto, useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { Knapp } from "./Knapp";
import { Logo } from "./Logo";

type Props = {
  tittel: string;
  undertekst?: string;
  /** Adressen til bildet i mellomlageret. Den som bruker bildet, må ta vare på det. */
  onBilde: (uri: string) => void;
  /** Bildene som er tatt til nå, eldste først. */
  bilder: string[];
  onVis: () => void;
  onFerdig: () => void;
  onAvbryt: () => void;
};

export function Kamera({ tittel, undertekst, onBilde, bilder, onVis, onFerdig, onAvbryt }: Props) {
  const { c, radius, size } = useTheme();
  const inn = useSafeAreaInsets();
  const kamera = useRef<CameraView>(null);
  const [tillatelse, spor] = useCameraPermissions();
  const [klar, setKlar] = useState(false);
  const [lys, setLys] = useState(false);
  const [tar, setTar] = useState(false);
  const [feil, setFeil] = useState(false);

  async function ta() {
    if (!klar || tar) return;
    setTar(true);
    setFeil(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      const bilde = await kamera.current?.takePictureAsync({ quality: 0.6 });
      if (!bilde) throw new Error("Ingen bilde");
      onBilde(bilde.uri);
    } catch {
      setFeil(true);
    } finally {
      setTar(false);
    }
  }

  const siste = bilder.at(-1);
  const flate = { backgroundColor: c.surface, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth };
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {tillatelse?.granted && (
        <CameraView
          ref={kamera}
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={lys}
          // Appen står alltid på høykant. Uten dette ville bilder tatt på tvers havnet på siden.
          responsiveOrientationWhenOrientationLocked
          onCameraReady={() => setKlar(true)}
          onMountError={() => setFeil(true)}
        />
      )}

      <View style={[styles.topp, flate, { top: inn.top + 8, borderRadius: radius.card }]}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text accessibilityRole="header" style={{ color: c.text, fontSize: 20, fontWeight: "600" }}>{tittel}</Text>
          {!!undertekst && <Text style={{ color: c.muted, fontSize: 16 }} numberOfLines={1}>{undertekst}</Text>}
          {feil && <Text style={{ color: c.crit, fontSize: 16, fontWeight: "600" }}>Fikk ikke tatt bildet. Prøv igjen.</Text>}
        </View>
        {tillatelse?.granted && (
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: lys }}
            accessibilityLabel="Lys"
            onPress={() => setLys((v) => !v)}
            hitSlop={8}
            style={[styles.lys, { backgroundColor: lys ? c.accentBg : c.raised, borderRadius: radius.control, minHeight: size.touchTarget }]}
          >
            <Ikon navn="lys" farge={c.text} str={20} fylt={lys} />
            <Text style={{ color: c.text, fontSize: 16, fontWeight: lys ? "600" : "400" }}>Lys</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.bunn}>
        {/* Samme plass som på kartet. Logoen ligger bare på skjermen, ikke i bildet. */}
        {tillatelse?.granted && (
          <View pointerEvents="none" style={[styles.logo, { backgroundColor: c.surface }]}>
            <Logo hoyde={20} />
          </View>
        )}
        <View style={[styles.ark, flate, { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
          {tillatelse && !tillatelse.granted ? (
            <View style={{ gap: 10 }}>
              <Text style={{ color: c.text, fontSize: 17, lineHeight: 23 }}>
                {tillatelse.canAskAgain ? "SpjelkDrift trenger kameraet for å ta bildet." : "Kameraet er slått av for SpjelkDrift. Slå det på i Innstillinger."}
              </Text>
              <Knapp
                tekst={tillatelse.canAskAgain ? "Gi tilgang til kameraet" : "Åpne Innstillinger"}
                onPress={() => void (tillatelse.canAskAgain ? spor() : Linking.openSettings())}
              />
              <Knapp variant="tekst" tekst="Avbryt" onPress={onAvbryt} />
            </View>
          ) : (
            <View style={styles.rad}>
              <View style={styles.side}>
                {siste ? (
                  <Pressable
                    accessibilityRole="imagebutton"
                    accessibilityLabel={bilder.length === 1 ? "Se bildet" : `Se de ${bilder.length} bildene`}
                    onPress={onVis}
                    hitSlop={8}
                    style={{ width: size.glove, height: size.glove }}
                  >
                    <Image source={{ uri: siste }} style={[styles.siste, { borderColor: c.line, borderRadius: radius.control, backgroundColor: c.raised }]} />
                    <Antall n={bilder.length} />
                  </Pressable>
                ) : (
                  <Pressable accessibilityRole="button" onPress={onAvbryt} style={[styles.tekstknapp, { minHeight: size.glove }]}>
                    <Text style={{ color: c.link, fontSize: 17, fontWeight: "600" }}>Avbryt</Text>
                  </Pressable>
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ta bilde"
                accessibilityState={{ busy: tar, disabled: !klar }}
                onPress={() => void ta()}
                hitSlop={12}
                style={({ pressed }) => [styles.utloser, { borderColor: c.text, transform: [{ scale: pressed ? 0.95 : 1 }], opacity: klar ? 1 : 0.5 }]}
              >
                <View style={[styles.kjerne, { backgroundColor: c.action }]}>
                  {tar ? <ActivityIndicator color={c.onAction} /> : <Ikon navn="kamera" farge={c.onAction} str={30} />}
                </View>
              </Pressable>
              <View style={styles.side}>
                {!!siste && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={onFerdig}
                    disabled={tar}
                    hitSlop={8}
                    style={({ pressed }) => [styles.ferdig, { backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.primaryButton, opacity: pressed ? 0.7 : 1 }]}
                  >
                    <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Ferdig</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

/** Hvor mange bilder som er tatt, på hjørnet av det siste. Ett bilde trenger ikke noe tall. */
export function Antall({ n }: { n: number }) {
  const { c } = useTheme();
  if (n < 2) return null;
  return (
    <View pointerEvents="none" style={[styles.antall, { backgroundColor: c.action, borderColor: paaFoto.kant }]}>
      <Text style={{ color: c.onAction, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{n}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { borderCurve: "continuous", position: "absolute", left: 12, right: 12, paddingVertical: 12, paddingLeft: 16, paddingRight: 12, flexDirection: "row", alignItems: "center", gap: 10 },
  bunn: { position: "absolute", left: 0, right: 0, bottom: 0 },
  logo: { alignSelf: "flex-start", marginLeft: 8, marginBottom: 8, paddingLeft: 5, paddingRight: 8, paddingVertical: 4, borderRadius: 8 },
  ark: { borderCurve: "continuous", paddingTop: 16, paddingHorizontal: 20 },
  rad: { flexDirection: "row", alignItems: "center" },
  side: { flex: 1, alignItems: "center", justifyContent: "center" },
  tekstknapp: { alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
  siste: { borderCurve: "continuous", width: "100%", height: "100%", borderWidth: StyleSheet.hairlineWidth },
  antall: { position: "absolute", top: -8, right: -8, minWidth: 26, height: 26, borderRadius: 13, borderWidth: 2, paddingHorizontal: 5, alignItems: "center", justifyContent: "center" },
  ferdig: { borderCurve: "continuous", paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  utloser: { width: 84, height: 84, borderRadius: 42, borderWidth: 3, alignItems: "center", justifyContent: "center" },
  kjerne: { width: 70, height: 70, borderRadius: 35, alignItems: "center", justifyContent: "center" },
  lys: { borderCurve: "continuous", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14 },
});
