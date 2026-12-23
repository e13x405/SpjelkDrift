// Det som ligger nederst på kartet når ingen tur er i gang, én ting om gangen: et utkall som haster, turen som nettopp ble
// ferdig, eller «Start tur». Jobben og ruten velges i StartFlyt.
import type { Schemas } from "@spjelkdrift/api";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { sesongdrift, type Kollega } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";
import { mittSvar } from "../lib/utkall";
import { omRuten, type useStart } from "../lib/useStart";
import { Avviste } from "./Avviste";
import { Ikon } from "./Ikon";
import { Knapp } from "./Knapp";
import { UtkallSvar } from "./UtkallSvar";
import { klokke } from "../lib/klokke";

/** Turen som nettopp ble avsluttet. */
export type FerdigTur = { navn: string; tall: { verdi: string; navn: string }[]; usendt: boolean };

type Props = {
  valg: ReturnType<typeof useStart>;
  ferdig: FerdigTur | null;
  onSettFerdig: () => void;
  /** Åpner valget av jobb og rute. */
  onStart: () => void;
};

export function StartArk({ valg, ferdig, onSettFerdig, onStart }: Props) {
  const { c, radius, size } = useTheme();
  const { klar, ruter, ventende } = useTur();
  const { me } = useMeg();
  const { starter, feil, ubesvarteUtkall, lovet, svar } = valg;
  // Er du ferdig, sier appen hvem som fortsatt er ute. Krever dekning.
  const [ute, setUte] = useState<Kollega[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (ferdig) sesongdrift.hjelp().then((h) => setUte(h.colleagues.filter((k) => k.remaining > 0))).catch(() => {});
    }, [ferdig]),
  );

  const utkall = ubesvarteUtkall[0];
  if (utkall) {
    const r = ruter.find((x) => x.id === utkall.route_id);
    return (
      <View style={styles.enkelt}>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: utkall.id } })} style={{ gap: 4 }}>
          <Text style={[styles.over, { color: c.warn }]}>Utkall{utkall.created_by_name ? ` fra ${utkall.created_by_name.split(" ")[0]}` : ""}</Text>
          {!!utkall.route_name && <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{utkall.route_name}</Text>}
          <Text style={{ color: c.text, fontSize: 17, lineHeight: 23 }}>{utkall.title}</Text>
          {!!utkall.note && <Text style={{ color: c.text, fontSize: 17, lineHeight: 23 }} numberOfLines={3}>{utkall.note}</Text>}
          {r && utkall.routes.length < 2 && <Text style={{ color: c.muted, fontSize: 15 }}>{omRuten(r)}</Text>}
        </Pressable>
        <UtkallSvar key={utkall.id} u={utkall} onSvar={(s, klar) => void svar(utkall, s, klar)} />
      </View>
    );
  }

  if (ferdig) {
    const kollega = ute[0];
    const fornavn = kollega?.user_name.split(" ")[0];
    return (
      <View style={styles.enkelt}>
        <View style={{ gap: 4 }}>
          <View style={styles.ferdigTopp}>
            <View style={[styles.hake, { backgroundColor: c.ok }]}>
              <Ikon navn="hake" farge={c.surface} str={14} tykk />
            </View>
            <Text style={[styles.over, { color: c.ok }]}>Turen er avsluttet</Text>
          </View>
          <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{ferdig.navn}</Text>
          <View style={styles.tall}>
            {ferdig.tall.map((t) => (
              <View key={t.navn} accessible accessibilityLabel={`${t.navn}: ${t.verdi}`} style={{ gap: 1 }}>
                <Text style={[styles.verdi, { color: c.text }]}>{t.verdi}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>{t.navn}</Text>
              </View>
            ))}
          </View>
          {ferdig.usendt && <Text style={{ color: c.muted, fontSize: 15, marginTop: 4 }}>Sendes når du har dekning.</Text>}
          {kollega && (
            <Text style={{ color: c.text, fontSize: 17, marginTop: 6 }}>
              {fornavn} har {kollega.remaining} {kollega.remaining === 1 ? "sted" : "steder"} igjen.
            </Text>
          )}
        </View>
        {kollega && <Knapp tekst={`Tilby ${fornavn} hjelp`} onPress={() => router.push({ pathname: "/kolleger", params: { tilby: kollega.trip_id } })} />}
        <Knapp variant={kollega ? "sekundar" : "hoved"} tekst="Lukk" onPress={onSettFerdig} />
      </View>
    );
  }

  // Bare knappen, så kartet er forsiden. Det som haster, ligger rett over den.
  const beskjed = !!lovet || !!feil || ventende > 0;
  return (
    <View style={{ gap: 10 }}>
      {beskjed && (
        <View style={[styles.beskjed, { backgroundColor: c.surface, borderRadius: radius.card }]}>
          {lovet && (
            <Pressable accessibilityRole="button" accessibilityHint="Åpner utkallet" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: lovet.id } })} style={[styles.lenke, { minHeight: size.touchTarget }]}>
              <Text style={{ flex: 1, color: c.text, fontSize: 17, fontWeight: "500" }}>{lovetTekst(lovet, me?.user.id)}</Text>
              <Ikon navn="neste" farge={c.muted} str={16} />
            </Pressable>
          )}
          {feil && <Text style={[styles.feil, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
          {ventende > 0 && <Text style={{ color: c.muted, fontSize: 15, paddingVertical: 6 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>}
        </View>
      )}
      <Avviste maks={2} />
      <Knapp tekst={starter ? "Starter …" : "Start tur"} onPress={onStart} opptatt={starter} disabled={!klar} />
    </View>
  );
}

function lovetTekst(u: Schemas["Callout"], meg: string | undefined) {
  const klar = mittSvar(u, meg)?.ready_at ?? u.start_at;
  return klar ? `Du er kalt ut, klar ${klokke(klar)}` : "Du er kalt ut";
}

const styles = StyleSheet.create({
  enkelt: { paddingTop: 20, gap: 12 },
  over: { fontSize: 15, fontWeight: "600" },
  navn: { fontSize: 26, fontWeight: "700", letterSpacing: -0.6 },
  beskjed: { borderCurve: "continuous", paddingHorizontal: 16, paddingVertical: 8, gap: 6 },
  lenke: { flexDirection: "row", alignItems: "center", gap: 4 },
  feil: { padding: 12, fontSize: 15 },
  ferdigTopp: { flexDirection: "row", alignItems: "center", gap: 8 },
  hake: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tall: { flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 8, marginTop: 10, marginBottom: 4 },
  verdi: { fontSize: 22, fontWeight: "600", letterSpacing: -0.4, fontVariant: ["tabular-nums"] },
});
