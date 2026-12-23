// Rolige lister som i iOS-innstillinger: én flate per gruppe med tynne skillelinjer, i stedet for mange
// løse kort med hver sin ramme. Brukes på fanene og på skjermer med lister.
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { frist } from "../lib/useOppgaver";
import { Ikon, type IkonNavn } from "./Ikon";

type Flisfarge = "bla" | "gronn" | "oransje" | "rod" | "lilla" | "gra";

// Samme ting har samme farge overalt, som i Innstillinger på iPhone.
const FARGE: Partial<Record<IkonNavn, Flisfarge>> = {
  person: "gronn",
  telefon: "gronn",
  hake: "gronn",
  spill: "gronn",
  klokke: "oransje",
  megafon: "oransje",
  sted: "rod",
  flamme: "rod",
  avvik: "rod",
  kalender: "rod",
  maskin: "lilla",
  qr: "gra",
  "lås": "gra",
  sirkel: "gra",
};

/** Farget flis med hvitt ikon foran en rad. «viktig» (passert frist) er alltid rød, «rolig» er grå. */
export function IkonFlis({ navn, tone = "vanlig" }: { navn: IkonNavn; tone?: "vanlig" | "viktig" | "ok" | "rolig" }) {
  const { flis, radius } = useTheme();
  const farge: Flisfarge = tone === "viktig" ? "rod" : tone === "ok" ? "gronn" : tone === "rolig" ? "gra" : (FARGE[navn] ?? "bla");
  return (
    <View style={[styles.flis, { backgroundColor: flis[farge], borderRadius: radius.tile }]}>
      <Ikon navn={navn} farge={flis.ikon} str={20} />
    </View>
  );
}

/** Overskrift over en gruppe, med valgfri lenke til høyre (f.eks. «Se alle»). */
export function GruppeTittel({ children, lenke, onLenke }: { children: string; lenke?: string; onLenke?: () => void }) {
  const { c } = useTheme();
  return (
    <View style={styles.tittelRad}>
      <Text style={[styles.tittel, { color: c.muted }]}>{children}</Text>
      {lenke && (
        <Pressable accessibilityRole="button" onPress={onLenke} hitSlop={12} style={{ minHeight: 28, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 15, fontWeight: "600" }}>{lenke}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Skillelinjen starter der teksten starter, som i Innstillinger på iPhone. */
const innrykk = (b: ReactNode) => (isValidElement<RadProps>(b) && isValidElement(b.props.ikon) && b.props.ikon.type === IkonFlis ? 16 + 34 + 12 : 16);

/** Flaten rundt radene. Skillelinjer legges inn mellom barna. */
export function Gruppe({ children }: { children: ReactNode }) {
  const { c, radius } = useTheme();
  const barn = Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.gruppe, { backgroundColor: c.surface, borderRadius: radius.card }]}>
      {barn.map((b, i) => (
        <Fragment key={i}>
          {i > 0 && <View style={[styles.skille, { marginLeft: innrykk(b), backgroundColor: c.line }]} />}
          {b}
        </Fragment>
      ))}
    </View>
  );
}

type RadProps = {
  tittel: string;
  /** Ikon i en liten flis foran teksten. */
  ikon?: ReactNode;
  under?: ReactNode;
  /** Kort tekst helt til høyre, f.eks. et antall. */
  hoyre?: string;
  onPress?: () => void;
  /** Ekstra innhold til høyre i stedet for pilen, f.eks. en bryter. */
  tillegg?: ReactNode;
};

export function Rad({ tittel, ikon, under, hoyre, onPress, tillegg }: RadProps) {
  const { c, size } = useTheme();
  const innhold = (
    <>
      {ikon}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.radTittel, { color: c.text }]}>{tittel}</Text>
        {typeof under === "string" ? (
          <Text numberOfLines={2} style={[styles.under, { color: c.muted }]}>
            {under}
          </Text>
        ) : (
          under
        )}
      </View>
      {hoyre !== undefined && <Text style={[styles.hoyre, { color: c.muted }]}>{hoyre}</Text>}
      {tillegg ?? (onPress && <Ikon navn="neste" farge={c.muted} str={18} />)}
    </>
  );
  if (!onPress) return <View style={[styles.rad, { minHeight: size.touchTarget + 8 }]}>{innhold}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [styles.rad, { minHeight: size.touchTarget + 8, backgroundColor: pressed ? c.raised : "transparent" }]}
    >
      {innhold}
    </Pressable>
  );
}

/** Én oppgave i en liste: tittel, sted, og fristen i rødt bare når den er passert. */
export function OppgaveRad({ o }: { o: Schemas["Task"] }) {
  const { c } = useTheme();
  const f = frist(o.due_date);
  const sted = [o.site_name, o.object_name].filter(Boolean).join(" · ");
  const pagar = o.status === "pagar";
  return (
    <Rad
      tittel={o.title}
      ikon={<IkonFlis navn={f?.over ? "avvik" : pagar ? "spill" : o.checklist.length ? "liste" : "sirkel"} tone={f?.over ? "viktig" : pagar ? "vanlig" : "rolig"} />}
      onPress={() => router.push({ pathname: "/oppgave/[id]", params: { id: o.id } })}
      under={
        sted || f || pagar ? (
          <>
            {!!sted && (
              <Text numberOfLines={1} style={[styles.under, { color: c.muted }]}>
                {sted}
              </Text>
            )}
            {(f || pagar) && (
              <Text style={[styles.under, { color: c.muted }]}>
                {pagar && <Text style={{ color: c.link, fontWeight: "600" }}>Pågår</Text>}
                {pagar && f ? " · " : ""}
                {f && <Text style={f.over ? { color: c.crit, fontWeight: "600" } : undefined}>{f.tekst}</Text>}
              </Text>
            )}
          </>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  tittelRad: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 28, marginTop: 16, marginBottom: 6, paddingHorizontal: 16 },
  tittel: { fontSize: 15, fontWeight: "600" },
  gruppe: { borderCurve: "continuous", overflow: "hidden" },
  skille: { height: StyleSheet.hairlineWidth },
  tom: { alignItems: "center", gap: 10, paddingVertical: 40, paddingHorizontal: 24 },
  rad: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  radTittel: { fontSize: 17, fontWeight: "500" },
  under: { fontSize: 15 },
  hoyre: { fontSize: 16 },
  flis: { borderCurve: "continuous", width: 34, height: 34, alignItems: "center", justifyContent: "center" },
});

/** Når en liste er tom: et rolig ikon og én setning, i stedet for en grå linje tekst. */
export function Tom({ ikon, tittel, tekst }: { ikon: IkonNavn; tittel: string; tekst?: string }) {
  const { c } = useTheme();
  return (
    <View style={styles.tom}>
      <View style={[styles.flis, { width: 56, height: 56, borderRadius: 16, backgroundColor: c.surface }]}>
        <Ikon navn={ikon} farge={c.muted} str={28} />
      </View>
      <Text style={{ color: c.text, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{tittel}</Text>
      {!!tekst && <Text style={{ color: c.muted, fontSize: 15, textAlign: "center" }}>{tekst}</Text>}
    </View>
  );
}
