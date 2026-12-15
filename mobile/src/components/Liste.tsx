// Rolige lister som i iOS-innstillinger: én flate per gruppe med tynne skillelinjer, i stedet for mange
// løse kort med hver sin ramme. Brukes på fanene og på skjermer med lister.
import type { Schemas } from "@spjelkdrift/api";
import { router } from "expo-router";
import { Children, Fragment, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { frist } from "../lib/useOppgaver";
import { Ikon } from "./Ikon";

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

/** Flaten rundt radene. Skillelinjer legges inn mellom barna. */
export function Gruppe({ children }: { children: ReactNode }) {
  const { c, radius } = useTheme();
  const barn = Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.gruppe, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card }]}>
      {barn.map((b, i) => (
        <Fragment key={i}>
          {i > 0 && <View style={[styles.skille, { backgroundColor: c.line }]} />}
          {b}
        </Fragment>
      ))}
    </View>
  );
}

type RadProps = {
  tittel: string;
  under?: ReactNode;
  /** Kort tekst helt til høyre, f.eks. et antall. */
  hoyre?: string;
  onPress?: () => void;
  /** Ekstra innhold til høyre i stedet for pilen, f.eks. en bryter. */
  tillegg?: ReactNode;
};

export function Rad({ tittel, under, hoyre, onPress, tillegg }: RadProps) {
  const { c, size } = useTheme();
  const innhold = (
    <>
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
      onPress={onPress}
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
  tittelRad: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 28, marginTop: 12, marginBottom: 4, paddingHorizontal: 4 },
  tittel: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  gruppe: { borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  skille: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  rad: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  radTittel: { fontSize: 17, fontWeight: "600" },
  under: { fontSize: 15 },
  hoyre: { fontSize: 16 },
});
