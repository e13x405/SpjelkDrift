// Etasjens tegning i runden: enhetene som prikker i statusfargene, den neste markert i blått. Trykk på en
// prikk for å velge den enheten. Knip for å zoome (iOS). Tegningen lagres på telefonen første gang.
import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { type Enhet, type LokalRunde, type Tegning, tegningsfil, tilPiksel } from "../lib/runde";
import { useTheme } from "../lib/theme";

type Props = {
  etasjeId: string;
  tegning: Tegning;
  enheter: Enhet[];
  runde: LokalRunde;
  nesteId: string | null;
  velg: (id: string) => void;
};

export function RundeTegning({ etasjeId, tegning, enheter, runde, nesteId, velg }: Props) {
  const { c, radius } = useTheme();
  const { width } = useWindowDimensions();
  const [uri, setUri] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let aktiv = true;
    setUri(undefined);
    void tegningsfil(etasjeId, tegning).then((u) => aktiv && setUri(u));
    return () => {
      aktiv = false;
    };
  }, [etasjeId, tegning.file_id]);

  const bredde = width - 32;
  const skala = bredde / tegning.width_px;
  const hoyde = tegning.height_px * skala;
  if (uri === undefined) return <View style={{ height: hoyde, backgroundColor: c.surface, borderRadius: radius.card }} />;
  if (uri === null) {
    return <Text style={{ color: c.muted, fontSize: 15, padding: 14 }}>Tegningen er ikke lastet ned ennå. Den hentes når det er dekning. Bruk listen så lenge.</Text>;
  }
  return (
    <ScrollView maximumZoomScale={4} minimumZoomScale={1} bouncesZoom centerContent style={{ borderRadius: radius.card }}>
      <View style={{ width: bredde, height: hoyde, backgroundColor: c.bg, borderRadius: radius.card, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: c.line }}>
        <Image source={{ uri }} style={{ width: bredde, height: hoyde }} resizeMode="stretch" />
        {enheter.map((u) => {
          if (u.pos_x_m == null || u.pos_y_m == null) return null;
          const [px, py] = tilPiksel(tegning, u.pos_x_m, u.pos_y_m);
          const k = runde.kontrollert[u.id];
          const borte = runde.endret[u.id] === "fjernet" || runde.endret[u.id] === "finnes_ikke";
          if (borte) return null;
          const neste = u.id === nesteId;
          const farge = k ? (k.ok ? c.ok : c.crit) : neste ? c.link : c.muted;
          const str = neste ? 22 : 14;
          return (
            <Pressable
              key={u.id}
              accessibilityRole="button"
              accessibilityLabel={u.name}
              disabled={!!k}
              onPress={() => velg(u.id)}
              hitSlop={14}
              style={{ position: "absolute", left: px * skala - str / 2, top: py * skala - str / 2, width: str, height: str }}
            >
              <View style={{ flex: 1, borderRadius: str / 2, borderWidth: neste ? 4 : 2, borderColor: farge, backgroundColor: k ? farge : neste ? c.bg : c.bg }} />
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
