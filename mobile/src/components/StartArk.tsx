// Det som ligger nederst på kartet når ingen tur er i gang, én ting om gangen: et utkall som haster, turen som nettopp ble
// ferdig, eller ruten med «Brøyt» og «Strø», som starter turen med ett trykk på ruten kartet viser.
import type { Schemas } from "@spjelkdrift/api";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { stederMedJobb } from "../lib/jobb";
import { sesongdrift, type Aktivitet, type Kollega } from "../lib/sesongdrift";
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
  /** Starter turen med jobben. */
  onStart: (jobb: Aktivitet) => void;
  /** Åpner rutene. */
  onBytt: () => void;
  onAnnenJobb: () => void;
};

/** De vanligste jobbene har hver sin knapp. Resten ligger under «Annen jobb» (StartSider). */
const JOBBER = [
  { jobb: "broyting", navn: "Brøyt" },
  { jobb: "stroing", navn: "Strø" },
] as const;

export function StartArk({ valg, ferdig, onSettFerdig, onStart, onBytt, onAnnenJobb }: Props) {
  const { c, radius, size } = useTheme();
  const { klar, ruter, steder, ventende } = useTur();
  const { me } = useMeg();
  const { rute, starter, feil, ubesvarteUtkall, lovet, svar } = valg;
  // Er du ferdig, sier appen hvem som fortsatt er ute. Krever dekning.
  const [ute, setUte] = useState<Kollega[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (ferdig) sesongdrift.hjelp().then((h) => setUte(h.colleagues.filter((k) => k.remaining > 0))).catch(() => {});
    }, [ferdig]),
  );

  const omValgt = rute && [valg.dineRuter.includes(rute) && "Din rute", omRuten(rute)].filter(Boolean).join(" · ");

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

  return (
    <View style={{ paddingTop: 18, gap: 16 }}>
      {lovet && (
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Åpner utkallet"
          onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: lovet.id } })}
          style={({ pressed }) => [styles.lovet, { minHeight: size.touchTarget, backgroundColor: c.raised, borderRadius: radius.control, opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={{ flex: 1, color: c.text, fontSize: 17, fontWeight: "500" }}>{lovetTekst(lovet, me?.user.id)}</Text>
          <Ikon navn="neste" farge={c.muted} str={16} />
        </Pressable>
      )}
      {feil && <Text style={[styles.feil, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
      <Avviste maks={2} />
      {ruter.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[rute?.name ?? "Uten rute", omValgt].filter(Boolean).join(", ")}
          accessibilityHint="Bytter rute"
          hitSlop={{ top: 10, bottom: 6 }}
          onPress={onBytt}
          style={({ pressed }) => [styles.rute, { minHeight: size.touchTarget, opacity: pressed ? 0.6 : 1 }]}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={[styles.rutenavn, { color: c.text }]} numberOfLines={2}>{rute?.name ?? "Uten rute"}</Text>
            {!!omValgt && <Text style={{ color: c.muted, fontSize: 16 }}>{omValgt}</Text>}
          </View>
          <Text style={{ color: c.link, fontSize: 17, fontWeight: "500" }}>{rute ? "Bytt" : "Velg rute"}</Text>
        </Pressable>
      )}
      <View style={{ flexDirection: "row", gap: 10 }}>
        {JOBBER.map(({ jobb, navn }) => {
          const antall = rute ? stederMedJobb(rute, steder, jobb).length : null;
          const under = antall == null ? null : antall === 0 ? "Ingen steder" : antall === 1 ? "1 sted" : `${antall} steder`;
          const av = !klar || starter || antall === 0;
          return (
            <Pressable
              key={jobb}
              accessibilityRole="button"
              accessibilityLabel={[navn, under].filter(Boolean).join(", ")}
              accessibilityHint="Starter turen"
              accessibilityState={{ disabled: av, busy: starter }}
              disabled={av}
              onPress={() => onStart(jobb)}
              style={({ pressed }) => [styles.jobb, { minHeight: size.gloveButton, backgroundColor: c.text, borderRadius: radius.card, opacity: antall === 0 ? 0.4 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}
            >
              <Text style={[styles.jobbNavn, { color: c.surface }]}>{navn}</Text>
              {under && <Text style={{ color: c.surface, opacity: 0.72, fontSize: 15, fontWeight: "500" }}>{under}</Text>}
            </Pressable>
          );
        })}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Høvling, bortkjøring og annet"
        disabled={!klar || starter}
        onPress={onAnnenJobb}
        style={({ pressed }) => [styles.annen, { minHeight: size.touchTarget, opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={{ color: c.link, fontSize: 17, fontWeight: "500" }}>Annen jobb</Text>
      </Pressable>
      {ventende > 0 && <Text style={{ color: c.muted, fontSize: 15, textAlign: "center" }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>}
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
  lovet: { borderCurve: "continuous", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 16 },
  rute: { flexDirection: "row", alignItems: "center", gap: 16 },
  rutenavn: { fontSize: 24, fontWeight: "700", letterSpacing: -0.6 },
  jobb: { flex: 1, borderCurve: "continuous", alignItems: "center", justifyContent: "center", paddingVertical: 10 },
  jobbNavn: { fontSize: 21, fontWeight: "600", letterSpacing: -0.4 },
  annen: { alignSelf: "center", justifyContent: "center", paddingHorizontal: 24, marginVertical: -4 },
  feil: { padding: 12, fontSize: 15 },
  ferdigTopp: { flexDirection: "row", alignItems: "center", gap: 8 },
  hake: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tall: { flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 8, marginTop: 10, marginBottom: 4 },
  verdi: { fontSize: 22, fontWeight: "600", letterSpacing: -0.4, fontVariant: ["tabular-nums"] },
});
