// Felt for passord med «Vis», så man ser hva man skriver i stedet for å måtte skrive det to ganger.
import { useState, type Ref } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { useTheme } from "../lib/theme";

type Props = {
  verdi: string;
  onVerdi: (v: string) => void;
  /** Hva feltet er, for skjermleser og som hjelpetekst når det ikke har en etikett over. */
  navn: string;
  /** Vis navnet inne i feltet. */
  inni?: boolean;
  /** Nytt passord: telefonen foreslår et sterkt et og lagrer det. */
  nytt?: boolean;
  onFerdig?: () => void;
  autoFocus?: boolean;
  /** Feltet står på et hvitt ark, ikke på den grå bunnen. */
  paaArk?: boolean;
  ref?: Ref<TextInputInstance>;
};

export function PassordFelt({ verdi, onVerdi, navn, inni, nytt, onFerdig, autoFocus, paaArk, ref }: Props) {
  const { c, radius, size } = useTheme();
  const [vis, setVis] = useState(false);
  return (
    <View style={{ justifyContent: "center" }}>
      <TextInput
        ref={ref}
        accessibilityLabel={navn}
        placeholder={inni ? navn : undefined}
        placeholderTextColor={c.muted}
        value={verdi}
        onChangeText={onVerdi}
        secureTextEntry={!vis}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        autoComplete={nytt ? "new-password" : "current-password"}
        textContentType={nytt ? "newPassword" : "password"}
        returnKeyType={onFerdig ? "go" : "next"}
        onSubmitEditing={onFerdig}
        style={[styles.felt, { color: c.text, backgroundColor: paaArk ? c.raised : c.surface, borderCurve: "continuous", borderRadius: radius.control, minHeight: size.primaryButton }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={vis ? "Skjul passord" : "Vis passord"}
        onPress={() => setVis(!vis)}
        style={[styles.vis, { minHeight: size.touchTarget, minWidth: size.touchTarget }]}
      >
        <Text style={{ color: c.link, fontSize: 15, fontWeight: "600" }}>{vis ? "Skjul" : "Vis"}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  felt: { paddingLeft: 16, paddingRight: 80, fontSize: 17 },
  vis: { position: "absolute", right: 0, paddingHorizontal: 14, justifyContent: "center", alignItems: "center" },
});
