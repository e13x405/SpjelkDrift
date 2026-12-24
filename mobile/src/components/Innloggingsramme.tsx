// Felles ramme for skjermene før man er inne: innlogging, første passord og låst app. Bildet øverst er det samme som på
// web, og skjemaet ligger i et ark under, som på turen. Bildet gir fra seg plassen når tastaturet kommer opp.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { Logo, SkjaerVei } from "./Logo";

export function Innloggingsramme({ children }: { children: ReactNode }) {
  const { c, radius } = useTheme();
  const inn = useSafeAreaInsets();
  const rull = useRef<ScrollViewInstance>(null);
  const [skriver, setSkriver] = useState(false);

  // På små telefoner får ikke alt plass over tastaturet. Da skal feltene og knappen synes, ikke logoen.
  // Det gjelder også når en feilmelding skyver knappen ned.
  const tilBunnen = () => rull.current?.scrollToEnd({ animated: true });
  useEffect(() => {
    const oppe = Keyboard.addListener("keyboardDidShow", () => {
      setSkriver(true);
      requestAnimationFrame(tilBunnen);
    });
    const nede = Keyboard.addListener("keyboardDidHide", () => setSkriver(false));
    return () => {
      oppe.remove();
      nede.remove();
    };
  }, []);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: c.surface }}>
      <ScrollView
        ref={rull}
        contentContainerStyle={styles.innhold}
        keyboardShouldPersistTaps="handled"
        bounces={false}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => skriver && tilBunnen()}
      >
        <View style={[styles.bilde, { backgroundColor: c.accentBg, minHeight: inn.top + radius.sheet + 8 }]}>
          <View style={StyleSheet.absoluteFill}>
            <SkjaerVei />
          </View>
        </View>
        <View
          style={[
            styles.ark,
            {
              backgroundColor: c.surface,
              borderTopLeftRadius: radius.sheet,
              borderTopRightRadius: radius.sheet,
              marginTop: -radius.sheet,
              paddingBottom: skriver ? 16 : Math.max(inn.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.skjema}>
            <Logo variant="ord" hoyde={36} />
            {children}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Tittel({ children, under }: { children: string; under?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>
        {children}
      </Text>
      {under && <Text style={{ color: c.muted, fontSize: 16, lineHeight: 22 }}>{under}</Text>}
    </View>
  );
}

/** Navnet over et felt, med plass til en lenke til høyre. */
export function Felt({ navn, lenke, children }: { navn: string; lenke?: ReactNode; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.etikettrad}>
        <Text style={{ color: c.muted, fontSize: 15 }}>{navn}</Text>
        {lenke}
      </View>
      {children}
    </View>
  );
}

export function Feil({ children }: { children: string | null }) {
  const { c, radius } = useTheme();
  if (!children) return null;
  return (
    <Text accessibilityRole="alert" style={[styles.feil, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  innhold: { flexGrow: 1 },
  bilde: { flexGrow: 1, overflow: "hidden" },
  ark: { borderCurve: "continuous", paddingTop: 24, paddingHorizontal: 24 },
  skjema: { gap: 20, width: "100%", maxWidth: 440, alignSelf: "center" },
  tittel: { fontSize: 30, fontWeight: "700", letterSpacing: -0.7 },
  etikettrad: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  feil: { borderCurve: "continuous", padding: 12, fontSize: 15, overflow: "hidden" },
});
