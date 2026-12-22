// «Nytt sted her»: sjåføren lagrer stedet bilen står på. Kortet ligger øverst, så tastaturet ikke dekker det.
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";

type Nytt = { name: string; address: string | null; lat: number; lon: number; add_to_route: boolean };

/** Nærmeste adresse fra Kartverket. Gir null uten dekning. */
async function adresseVed(lat: number, lon: number): Promise<string | null> {
  const stopp = new AbortController();
  const id = setTimeout(() => stopp.abort(), 4_000);
  try {
    const url = `https://ws.geonorge.no/adresser/v1/punktsok?lat=${lat}&lon=${lon}&radius=60&treffPerSide=1`;
    const svar = (await (await fetch(url, { signal: stopp.signal })).json()) as { adresser?: { adressetekst?: string }[] };
    return svar.adresser?.[0]?.adressetekst ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(id);
  }
}

/** Finnes det et sted innen 40 m fra før? */
function sammePlass(her: { lat: number; lon: number }, steder: Sted[]) {
  const mPerGrad = 111_320;
  return steder.find(
    (s) => Math.hypot((s.lat - her.lat) * mPerGrad, (s.lon - her.lon) * mPerGrad * Math.cos((her.lat * Math.PI) / 180)) <= 40,
  );
}

export function NyttSted({ her, ruteNavn, steder, onLagre, onAvbryt }: {
  her: { lat: number; lon: number };
  /** Navnet på ruta turen kjører. Null uten rute. */
  ruteNavn: string | null;
  steder: Sted[];
  onLagre: (s: Nytt) => Promise<void>;
  onAvbryt: () => void;
}) {
  const { c, radius, size } = useTheme();
  const inn = useSafeAreaInsets();
  const [navn, setNavn] = useState("");
  const [adresse, setAdresse] = useState<string | null>(null);
  const [iRuta, setIRuta] = useState(true);
  const [lagrer, setLagrer] = useState(false);
  const skrevet = useRef(false);
  const fraFor = sammePlass(her, steder);

  // Adressen foreslås som navn, så det ofte holder å trykke «Lagre».
  useEffect(() => {
    let borte = false;
    void adresseVed(her.lat, her.lon).then((a) => {
      if (borte || !a) return;
      setAdresse(a);
      if (!skrevet.current) setNavn(a);
    });
    return () => void (borte = true);
  }, [her]);

  async function lagre() {
    if (lagrer) return;
    setLagrer(true);
    const klokke = new Date().toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
    await onLagre({
      name: navn.trim() || `Nytt sted kl. ${klokke}`,
      address: adresse,
      lat: her.lat,
      lon: her.lon,
      add_to_route: !!ruteNavn && iRuta,
    });
  }

  return (
    <View style={[styles.kort, { top: inn.top + 8, backgroundColor: c.surface, borderColor: c.line }]}>
      <Text style={[styles.tittel, { color: c.text }]}>Nytt sted her</Text>
      <TextInput
        accessibilityLabel="Navn på stedet"
        value={navn}
        onChangeText={(t) => {
          skrevet.current = true;
          setNavn(t);
        }}
        placeholder="Navn på stedet"
        placeholderTextColor={c.muted}
        selectTextOnFocus
        returnKeyType="done"
        onSubmitEditing={() => void lagre()}
        maxLength={200}
        style={[styles.felt, { color: c.text, backgroundColor: c.raised, borderColor: c.raised, borderRadius: radius.control, minHeight: size.glove }]}
      />
      {fraFor && (
        <Text style={{ color: c.warn, fontSize: 14, fontWeight: "600" }}>«{fraFor.name}» ligger allerede her.</Text>
      )}
      {!!ruteNavn && (
        <View style={[styles.rad, { minHeight: size.touchTarget }]}>
          <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>Legg til i «{ruteNavn}»</Text>
          <Switch accessibilityLabel={`Legg til i ${ruteNavn}`} value={iRuta} onValueChange={setIRuta} trackColor={{ true: c.action }} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => void lagre()}
        disabled={lagrer}
        style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.gloveButton }]}
      >
        <Text style={{ color: c.onAction, fontSize: 19, fontWeight: "600" }}>Lagre stedet</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onAvbryt} style={[styles.knapp, { minHeight: size.touchTarget }]}>
        <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Avbryt</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  kort: { position: "absolute", left: 12, right: 12, padding: 16, gap: 12, borderWidth: 1, borderRadius: 24 },
  tittel: { fontSize: 20, fontWeight: "600" },
  felt: { borderWidth: 1, paddingHorizontal: 14, fontSize: 18 },
  rad: { flexDirection: "row", alignItems: "center", gap: 12 },
  knapp: { alignItems: "center", justifyContent: "center" },
});
