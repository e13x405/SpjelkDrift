// Delene i bunnarket på turen: bytte av aktivitet med ett trykk, og stedene når arket dras opp. Det er ingen meny.
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AKTIVITETER, GRUNNER, type Aktivitet, type Stopp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { Segment } from "./Segment";
import { Skuff } from "./Skuff";

export const STATUSTEKST: Record<Stopp["status"], string> = {
  venter: "Venter",
  besokt: "Besøkt",
  ferdig: "Ferdig",
  hoppet_over: "Hoppet over",
};

/** De to vanligste ligger framme, så byttet er ett trykk. Resten ligger bak det siste feltet, som viser navnet når en av dem er valgt. */
const VANLIGE: Aktivitet[] = ["broyting", "stroing"];

export function AktivitetRad({ valgt, onVelg, onAndre }: { valgt: Aktivitet; onVelg: (a: Aktivitet) => void; onAndre: () => void }) {
  const annen = VANLIGE.includes(valgt) ? undefined : AKTIVITETER.find((a) => a.verdi === valgt);
  return (
    <Segment<Aktivitet | "andre">
      valg={[
        ...AKTIVITETER.filter((a) => VANLIGE.includes(a.verdi)).map((a) => ({ ...a, etikett: `Aktivitet: ${a.navn}` })),
        { verdi: "andre", navn: annen?.navn ?? "Annet …", etikett: "Andre aktiviteter" },
      ]}
      valgt={annen ? "andre" : valgt}
      onVelg={(v) => (v === "andre" ? onAndre() : v !== valgt && onVelg(v))}
    />
  );
}

/** Overskrift med lukkeknapp. Arket kan også dras ned. */
function Tittel({ tekst, under, onLukk }: { tekst: string; under?: string; onLukk: () => void }) {
  const { c } = useTheme();
  return (
    <View style={styles.tittelRad}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>{tekst}</Text>
        {!!under && <Text style={{ color: c.muted, fontSize: 15 }} numberOfLines={1}>{under}</Text>}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Lukk"
        onPress={onLukk}
        hitSlop={12}
        style={[styles.lukk, { backgroundColor: c.raised }]}
      >
        <Ikon navn="kryss" farge={c.muted} str={16} />
      </Pressable>
    </View>
  );
}

export function AktivitetArk({ valgt, onVelg, onLukk }: { valgt: Aktivitet; onVelg: (a: Aktivitet) => void; onLukk: () => void }) {
  const { c, radius, size } = useTheme();
  return (
    <Skuff apen onApen={onLukk} topp={<Tittel tekst="Hva gjør du nå?" onLukk={onLukk} />}>
      <View style={[styles.gruppe, { backgroundColor: c.raised, borderRadius: radius.card }]}>
        {AKTIVITETER.map((a, i) => (
          <Pressable
            key={a.verdi}
            accessibilityRole="radio"
            accessibilityState={{ selected: a.verdi === valgt }}
            onPress={() => onVelg(a.verdi)}
            style={({ pressed }) => [styles.aktivitet, { minHeight: size.primaryButton, opacity: pressed ? 0.6 : 1 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
          >
            <Text style={{ flex: 1, color: c.text, fontSize: 17, fontWeight: a.verdi === valgt ? "600" : "400" }}>{a.navn}</Text>
            {a.verdi === valgt && <Ikon navn="hake" farge={c.link} str={20} />}
          </Pressable>
        ))}
      </View>
    </Skuff>
  );
}

type StederProps = {
  stops: Stopp[];
  nesteId?: string;
  portkoder: Record<string, string>;
  /** Høyeste høyde på listen, så kartet fortsatt synes. */
  maksHoyde: number;
  onVelg: (s: Stopp) => void;
  onFerdig: (s: Stopp) => void;
  onHoppOver: (s: Stopp) => void;
  onAngre: (s: Stopp) => void;
  onSok: () => void;
};

/** Søk og stedene på turen. Ringen til venstre krysser av, og et trykk på navnet viser veien dit. */
export function Steder({ stops, nesteId, portkoder, maksHoyde, onVelg, onFerdig, onHoppOver, onAngre, onSok }: StederProps) {
  const { c, radius, size } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Søk etter et sted" onPress={onSok} style={[styles.sok, { minHeight: size.touchTarget, borderRadius: radius.control, backgroundColor: c.raised }]}>
        <Ikon navn="sok" farge={c.muted} str={20} />
        <Text style={{ color: c.muted, fontSize: 17 }}>Søk etter et sted</Text>
      </Pressable>
      {stops.length > 0 && (
        <ScrollView style={[styles.gruppe, { maxHeight: maksHoyde, backgroundColor: c.raised, borderRadius: radius.card }]}>
          {stops.map((s, i) => {
            const gjort = s.status === "ferdig" || s.status === "hoppet_over";
            const erNeste = s.site_id === nesteId;
            return (
              <View key={s.site_id} style={[styles.sted, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
                {/* Det kollegaen har markert, kan bare hen angre. */}
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: s.status === "ferdig", disabled: !!s.colleague }}
                  accessibilityLabel={gjort ? `Angre ${s.name}` : `Ferdig med ${s.name}`}
                  disabled={!!s.colleague}
                  onPress={() => (gjort ? onAngre(s) : onFerdig(s))}
                  style={[styles.ring, { width: size.touchTarget + 8, minHeight: size.glove }]}
                >
                  <View style={[styles.sirkel, { borderColor: s.status === "ferdig" ? c.ok : c.muted, backgroundColor: s.status === "ferdig" ? c.ok : "transparent" }]}>
                    {s.status === "ferdig" && <Ikon navn="hake" farge={c.surface} str={14} />}
                    {s.status === "hoppet_over" && <Ikon navn="hopp" farge={c.muted} str={13} />}
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gjort ? s.name : `Kjør til ${s.name}`}
                  disabled={gjort}
                  onPress={() => onVelg(s)}
                  style={{ flex: 1, minWidth: 0, minHeight: size.glove, justifyContent: "center" }}
                >
                  <Text style={{ color: gjort ? c.muted : c.text, fontSize: 17, fontWeight: "500" }} numberOfLines={1}>{s.name}</Text>
                  <Text style={{ color: erNeste ? c.link : c.muted, fontSize: 14 }} numberOfLines={1}>
                    {erNeste ? "Neste" : STATUSTEKST[s.status]}
                    {s.colleague ? ` av ${s.colleague}` : ""}
                    {s.skip_reason ? ` · ${GRUNNER.find((g) => g.verdi === s.skip_reason)?.navn}` : ""}
                    {!gjort && portkoder[s.site_id] ? ` · Portkode ${portkoder[s.site_id]}` : ""}
                  </Text>
                </Pressable>
                {!gjort && (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Hopp over ${s.name}`} onPress={() => onHoppOver(s)} style={[styles.sideknapp, { minHeight: size.glove }]}>
                    <Text style={{ color: c.link, fontSize: 15 }}>Hopp over</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tittelRad: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 12 },
  tittel: { fontSize: 22, fontWeight: "600", letterSpacing: -0.4 },
  lukk: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  gruppe: { overflow: "hidden" },
  aktivitet: { flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 16 },
  sted: { flexDirection: "row", alignItems: "center" },
  ring: { alignItems: "center", justifyContent: "center" },
  sirkel: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  sok: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  sideknapp: { justifyContent: "center", paddingHorizontal: 14 },
});
