// Kundens skjerm i appen («eiendomssiden»): når stedene sist ble brøytet, varsel når det er brøytet,
// utført arbeid, brannvern, vedlikeholdsplan og dokumenter, og melding eller bestilling av ekstra tur.
import type { Schemas } from "@spjelkdrift/api";
import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../components/Bilder";
import { tomAlt } from "../lib/lager";
import { apneFil, apnePdf } from "../lib/pdf";
import { api, baseUrl, hentLegitimasjon, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

type Side = Schemas["CustomerPage"];
type Type = "ekstra_tur" | "melding";

function naar(iso: string): string {
  const d = new Date(iso);
  const idag = new Date();
  const igaar = new Date(idag.getTime() - 86_400_000);
  const klokke = d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === idag.toDateString()) return `i dag kl. ${klokke}`;
  if (d.toDateString() === igaar.toDateString()) return `i går kl. ${klokke}`;
  return `${d.toLocaleDateString("nb-NO", { day: "numeric", month: "short" })} kl. ${klokke}`;
}

function dato(iso: string): string {
  return new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });
}

function kroner(ore: number): string {
  return `${Math.round(ore / 100).toLocaleString("nb-NO")} kr`;
}

const STATUS: Record<string, string> = { apen: "Mottatt", pagar: "Under arbeid", utfort: "Utført", avbrutt: "Avbrutt" };

export default function Kunde() {
  const { orgId, signOut } = useSession();
  const { c, radius, size } = useTheme();
  const [side, setSide] = useState<Side | null>(null);
  const [laster, setLaster] = useState(false);
  const [henterRapport, setHenterRapport] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [skriver, setSkriver] = useState(false);
  const [type, setType] = useState<Type>("ekstra_tur");
  // Historikk og eiendommen er sammenfoldet, så skjermen starter med statuskortet.
  const [apen, setApen] = useState<"historikk" | "eiendom" | null>(null);
  const [sted, setSted] = useState<string | null>(null);
  const [tekst, setTekst] = useState("");
  const [sender, setSender] = useState(false);
  const [sendt, setSendt] = useState(false);
  const [bilder, setBilder] = useState<string[]>([]);
  const [bildeFeil, setBildeFeil] = useState(false);

  const hode = orgId ? { "x-org-id": orgId } : undefined;

  const hent = useCallback(async () => {
    if (!orgId) return;
    setLaster(true);
    try {
      const { data, response } = await api.GET("/api/kundeside", { params: { header: { "x-org-id": orgId } } });
      if (response.status === 401) return signOut();
      if (data) {
        setSide(data);
        setSted((s) => s ?? data.sites[0]?.id ?? null);
        setFeil(null);
      } else setFeil("Fant ikke kundesiden. Spør bedriften om tilgangen din.");
    } catch {
      setFeil("Ingen kontakt med serveren. Dra ned for å prøve igjen.");
    } finally {
      setLaster(false);
    }
  }, [orgId]);

  useEffect(() => {
    void hent();
  }, [hent]);

  async function settVarsel(på: boolean) {
    if (!side || !hode) return;
    setSide({ ...side, notify_visits: på });
    const { response } = await api.PUT("/api/kundeside/varsel", { params: { header: hode }, body: { notify_visits: på } }).catch(() => ({ response: { ok: false } as Response }));
    if (!response.ok) {
      setSide({ ...side, notify_visits: !på });
      setFeil("Fikk ikke lagret varselet. Prøv igjen.");
    }
  }

  async function send() {
    if (!sted || !hode) return setFeil("Velg stedet");
    if (type === "melding" && !tekst.trim()) return setFeil("Skriv meldingen");
    setSender(true);
    setFeil(null);
    try {
      const { data, response, error } = await api.POST("/api/kundeside/foresporsler", {
        params: { header: hode },
        body: { site_id: sted, kind: type, message: tekst.trim() || null },
      });
      if (!data) return setFeil(error?.message ?? `Feil fra serveren (${response.status})`);
      setBildeFeil(!(await lastOppBilder(data.id, bilder)));
      setBilder([]);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setTekst("");
      setSkriver(false);
      setSendt(true);
      void hent();
    } catch {
      setFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  async function apneTrygt(sti: string, filnavn: string) {
    try {
      await apneFil(sti, filnavn);
    } catch {
      Alert.alert("Kunne ikke åpne filen", "Sjekk dekningen og prøv igjen.");
    }
  }

  // Bildene sendes etter forespørselen. Gikk noe galt, er forespørselen likevel sendt.
  async function lastOppBilder(id: string, filer: string[]): Promise<boolean> {
    const leg = await hentLegitimasjon();
    if (!leg) return filer.length === 0;
    let alleSendt = true;
    for (const sti of filer) {
      const fil = new File(sti);
      try {
        const svar = await fetch(`${baseUrl}/api/kundeside/foresporsler/${id}/bilder?id=${Crypto.randomUUID()}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId, "Content-Type": "image/jpeg" },
          body: fil,
        });
        if (!svar.ok) alleSendt = false;
      } catch {
        alleSendt = false;
      }
      if (fil.exists) fil.delete();
    }
    return alleSendt;
  }

  function skriv(t: "ekstra_tur" | "melding") {
    setType(t);
    setSendt(false);
    setSkriver(true);
  }

  async function loggUt() {
    await tomAlt();
    await signOut();
  }

  const kort = { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control };
  const valg = (valgt: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={styles.innhold}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={laster} onRefresh={hent} />}
      >
        <Text style={[styles.tittel, { color: c.text }]}>{side?.customer_name ?? " "}</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>{side ? side.visits.length > 0 ? `Brøyting fra ${side.company.name}` : side.company.name : " "}</Text>

        {side && side.sites.length > 0 && (
          <View style={[styles.kort, kort, { padding: 18, gap: 8, borderRadius: radius.card }]}>
            {(() => {
              const siste = side.sites.map((s) => s.last_done_at).filter((t): t is string => !!t).sort().at(-1);
              const paVei = side.sites.some((s) => s.in_progress);
              return (
                <>
                  {(paVei || siste) && (
                    <Text style={[styles.merke, { color: paVei ? c.text : c.ok, backgroundColor: paVei ? c.accentBg : c.okBg }]}>
                      {paVei ? "Brøyteren er på vei" : "Brøytet"}
                    </Text>
                  )}
                  <Text style={{ color: c.text, fontSize: 30, fontWeight: "600" }}>{siste ? naar(siste) : "Ikke brøytet ennå"}</Text>
                </>
              );
            })()}
            {side.sites.length > 1
              ? side.sites.map((s) => (
                  <View key={s.id} style={[styles.rad, { justifyContent: "space-between" }]}>
                    <Text style={{ color: c.text, fontSize: 15, flex: 1 }}>{s.name}</Text>
                    <Text style={{ color: c.muted, fontSize: 15 }}>{s.in_progress ? "På vei" : s.last_done_at ? naar(s.last_done_at) : "–"}</Text>
                  </View>
                ))
              : <Text style={{ color: c.muted, fontSize: 15 }}>{side.sites[0].name}</Text>}
            <View style={[styles.rad, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, paddingTop: 10, marginTop: 4, alignItems: "center", minHeight: size.touchTarget }]}>
              <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>Varsle meg når det er brøytet</Text>
              <Switch value={side.notify_visits} onValueChange={settVarsel} accessibilityLabel="Varsle meg når det er brøytet" />
            </View>
          </View>
        )}

        {sendt && !skriver && (
          <Text style={[styles.merknad, { color: c.text, backgroundColor: c.accentBg, borderRadius: radius.control }]}>
            Sendt. {side?.company.name ?? "Bedriften"} får beskjed med en gang.
          </Text>
        )}
        {sendt && !skriver && bildeFeil && (
          <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>
            Ett eller flere bilder kom ikke fram. Meldingen er sendt.
          </Text>
        )}

        {skriver && side && (
          <View style={{ gap: 8 }}>
            <View style={styles.rad}>
              <Pressable accessibilityRole="button" onPress={() => setType("ekstra_tur")} style={valg(type === "ekstra_tur")}>
                <Text style={{ color: c.text, fontSize: 16 }}>Brøyting</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setType("melding")} style={valg(type === "melding")}>
                <Text style={{ color: c.text, fontSize: 16 }}>Melding</Text>
              </Pressable>
            </View>
            {side.sites.length > 1 &&
              side.sites.map((s) => (
                <Pressable key={s.id} accessibilityRole="button" onPress={() => setSted(s.id)} style={valg(sted === s.id)}>
                  <Text style={{ color: c.text, fontSize: 16 }}>{s.name}</Text>
                </Pressable>
              ))}
            <TextInput
              value={tekst}
              onChangeText={setTekst}
              placeholder={type === "ekstra_tur" ? "Noe vi bør vite? (valgfritt)" : "Skriv meldingen"}
              placeholderTextColor={c.muted}
              multiline
              style={[styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control }]}
            />
            <Bilder bilder={bilder} endre={setBilder} />
          </View>
        )}

        {side && side.requests.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Meldinger</Text>
            {side.requests.slice(0, 10).map((r) => (
              <View key={r.id} style={[styles.kort, kort]}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{r.title}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>
                  {[r.site_name, naar(r.created_at), STATUS[r.status] ?? r.status].filter(Boolean).join(" · ")}
                </Text>
                {r.message && <Text style={{ color: c.text, fontSize: 15 }}>{r.message}</Text>}
                {r.reply && <Text style={{ color: c.text, fontSize: 15 }}>Svar: {r.reply}</Text>}
              </View>
            ))}
          </>
        )}

        {side && (side.work.length > 0 || side.visits.length > 0 || side.rounds.length > 0) && (
          <Seksjon tittel="Historikk og rapporter" apen={apen === "historikk"} bytt={() => setApen(apen === "historikk" ? null : "historikk")} />
        )}
        {apen === "historikk" && (
          <>
        {side && side.visits.length > 0 && (
          <Pressable
            accessibilityRole="button"
            disabled={henterRapport}
            onPress={async () => {
              setHenterRapport(true);
              try {
                await apnePdf("/api/kundeside/broyterapport", "broyterapport.pdf");
              } catch {
                Alert.alert("Kunne ikke hente rapporten", "Sjekk dekningen og prøv igjen.");
              } finally {
                setHenterRapport(false);
              }
            }}
            style={[styles.kort, kort, { minHeight: size.touchTarget, justifyContent: "center" }]}
          >
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
              {henterRapport ? "Henter rapport …" : "Brøyterapport for sesongen (PDF)"}
            </Text>
            <Text style={{ color: c.muted, fontSize: 14 }}>Hver gang stedene deres ble brøytet. Kan deles videre.</Text>
          </Pressable>
        )}

        {side && side.rounds.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Kontroll av brannutstyret</Text>
            {side.rounds.slice(0, 10).map((r) => (
              <Pressable
                key={r.id}
                accessibilityRole="button"
                onPress={() => apneTrygt(`/api/kundeside/runder/${r.id}/rapport`, `kontrollrapport-${r.started_at.slice(0, 10)}.pdf`)}
                style={[styles.kort, kort, { minHeight: size.touchTarget }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
                  {r.checked} enheter kontrollert{r.deviations > 0 ? ` · ${r.deviations} må følges opp` : ""}
                </Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>{[side.sites.length > 1 ? r.site_name : null, naar(r.started_at)].filter(Boolean).join(" · ")}</Text>
                <Text style={{ color: c.link, fontSize: 15 }}>Kontrollrapport (PDF)</Text>
              </Pressable>
            ))}
          </>
        )}

        {side && side.work.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Utført arbeid</Text>
            {side.work.slice(0, 10).map((w) => (
              <Pressable
                key={w.id}
                accessibilityRole="button"
                onPress={() => apneTrygt(`/api/kundeside/arbeid/${w.id}/rapport`, `arbeidsrapport-${w.id.slice(0, 8)}.pdf`)}
                style={[styles.kort, kort, { minHeight: size.touchTarget }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{w.title}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>{[w.site_name, naar(w.completed_at)].filter(Boolean).join(" · ")}</Text>
                <Text style={{ color: c.link, fontSize: 15 }}>Arbeidsrapport (PDF)</Text>
              </Pressable>
            ))}
          </>
        )}

          </>
        )}
        {side && (side.fire.length > 0 || side.maintenance.length > 0 || side.documents.length > 0) && (
          <Seksjon tittel="Eiendommen" apen={apen === "eiendom"} bytt={() => setApen(apen === "eiendom" ? null : "eiendom")} />
        )}
        {apen === "eiendom" && (
          <>
        {side && side.fire.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Brannvern</Text>
            {side.fire.map((f) => (
              <Pressable
                key={f.site_id}
                accessibilityRole="button"
                onPress={() => apneTrygt(`/api/kundeside/brannperm/${f.site_id}`, "brannperm.pdf")}
                style={[styles.kort, kort, { minHeight: size.touchTarget }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{f.site_name}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>
                  {[
                    f.last_drill ? `Siste øvelse ${dato(f.last_drill)}` : "Ingen øvelse registrert",
                    f.next_control ? `neste kontroll ${dato(f.next_control)}` : null,
                    f.open_deviations > 0 ? `${f.open_deviations} åpne avvik` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <Text style={{ color: c.link, fontSize: 15 }}>Brannperm (PDF)</Text>
              </Pressable>
            ))}
          </>
        )}

        {side && side.maintenance.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Vedlikeholdsplan</Text>
            {side.maintenance.slice(0, 10).map((m) => (
              <View key={m.id} style={[styles.kort, kort]}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{m.title}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>
                  {[m.site_name, String(m.planned_year), m.estimated_cost_ore != null ? kroner(m.estimated_cost_ore) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            ))}
          </>
        )}

        {side && side.documents.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Dokumenter</Text>
            {side.documents.map((d) => (
              <Pressable
                key={d.id}
                accessibilityRole="button"
                onPress={() => apneTrygt(`/api/kundeside/dokumenter/${d.id}`, `${d.id.slice(0, 8)}-${d.filename}`)}
                style={[styles.kort, kort, { minHeight: size.touchTarget }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{d.title}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>
                  {[d.site_name, d.category, d.valid_until ? `gyldig til ${dato(d.valid_until)}` : null].filter(Boolean).join(" · ")}
                </Text>
              </Pressable>
            ))}
          </>
        )}

          </>
        )}

        <View style={[styles.rad, { marginTop: 16 }]}>
          <Pressable accessibilityRole="button" onPress={() => router.push("/varsler")} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
            <Text style={{ color: c.link, fontSize: 16 }}>Varsler</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push("/konto")} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
            <Text style={{ color: c.link, fontSize: 16 }}>Bytt passord</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={loggUt} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
            <Text style={{ color: c.link, fontSize: 16 }}>Logg ut</Text>
          </Pressable>
        </View>
      </ScrollView>

      {side && side.sites.length > 0 && (
        <View style={[styles.bunn, { borderColor: c.line }]}>
          {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
          <Pressable
            accessibilityRole="button"
            onPress={skriver ? send : () => skriv("ekstra_tur")}
            disabled={sender}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
          >
            <Text style={[styles.knappTekst, { color: c.onAction }]}>
              {sender ? "Sender …" : skriver ? (type === "ekstra_tur" ? "Be om brøyting" : "Send melding") : "Be om brøyting"}
            </Text>
          </Pressable>
          {!skriver && (
            <Pressable
              accessibilityRole="button"
              onPress={() => skriv("melding")}
              style={[styles.knapp, { borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget + 4 }]}
            >
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Send melding</Text>
            </Pressable>
          )}
          {skriver && (
            <Pressable accessibilityRole="button" onPress={() => setSkriver(false)} style={{ minHeight: size.touchTarget, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: c.link, fontSize: 16 }}>Avbryt</Text>
            </Pressable>
          )}
        </View>
      )}
      {(!side || side.sites.length === 0) && feil && (
        <View style={[styles.bunn, { borderColor: c.line }]}>
          <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

function Seksjon({ tittel, apen, bytt }: { tittel: string; apen: boolean; bytt: () => void }) {
  const { c, radius, size } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: apen }}
      onPress={bytt}
      style={[styles.seksjon, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.card, minHeight: size.touchTarget + 8 }]}
    >
      <Text style={{ color: c.text, fontSize: 17, fontWeight: "600", flex: 1 }}>{tittel}</Text>
      <Text style={{ color: c.muted, fontSize: 16 }}>{apen ? "Skjul" : "Vis"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  seksjon: { borderWidth: 1, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", marginTop: 8 },
  merke: { alignSelf: "flex-start", fontSize: 14, fontWeight: "600", paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8, overflow: "hidden" },
  innhold: { padding: 16, paddingTop: 12, gap: 10 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  overskrift: { fontSize: 14, fontWeight: "500", marginTop: 12 },
  kort: { borderWidth: 1, padding: 14, gap: 4 },
  bryter: { borderWidth: 1, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  rad: { flexDirection: "row", gap: 8, justifyContent: "space-between" },
  valg: { flex: 1, borderWidth: 1, paddingHorizontal: 14, justifyContent: "center" },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17, minHeight: 80 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 18, fontWeight: "600" },
});
