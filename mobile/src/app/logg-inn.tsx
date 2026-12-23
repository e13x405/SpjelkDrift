// Innlogging. E-posten fra sist står ferdig utfylt, og iOS kan fylle inn passordet fra nøkkelringen.
// Etter første innlogging tilbys lås med Face ID, så passordet sjelden trengs igjen.
// Koden og «Glemt passord?» er egne steg, som på web.
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";
import { Feil, Felt, Innloggingsramme, Tittel } from "../components/Innloggingsramme";
import { Knapp } from "../components/Knapp";
import { PassordFelt } from "../components/PassordFelt";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

const INGEN_KONTAKT = "Ingen kontakt med serveren. Sjekk dekningen og prøv igjen.";

export default function Login() {
  const { signIn, sisteEpost } = useSession();
  const { c, size } = useTheme();
  // Koden kommer bare når kontoen har tofaktor.
  const [steg, setSteg] = useState<"passord" | "kode" | "glemt" | "sendt">("passord");
  const [epost, setEpost] = useState(sisteEpost);
  const [passord, setPassord] = useState("");
  const [kode, setKode] = useState("");
  const [feil, setFeil] = useState<string | null>(null);
  const [opptatt, setOpptatt] = useState(false);
  const passordFelt = useRef<TextInputInstance>(null);
  const adresse = epost.trim();

  function bytt(til: typeof steg) {
    setFeil(null);
    setKode("");
    setSteg(til);
  }

  async function loggInn(totp?: string) {
    if (opptatt) return;
    if (!adresse || !passord) return setFeil("Skriv e-post og passord.");
    setFeil(null);
    setOpptatt(true);
    try {
      const svar = await signIn(adresse, passord, totp);
      if (svar === "KODE") bytt("kode");
      else if (svar) {
        setFeil(svar);
        setKode("");
      }
    } catch {
      setFeil(INGEN_KONTAKT);
      setKode("");
    }
    setOpptatt(false);
  }

  // Sendes av seg selv når alle seks sifrene er på plass.
  function skrivKode(tekst: string) {
    const sifre = tekst.replace(/\D/g, "").slice(0, 6);
    setKode(sifre);
    if (sifre.length === 6 && sifre !== kode) void loggInn(sifre);
  }

  // Lenken kommer på e-post og åpnes i nettleseren, der det nye passordet settes.
  async function sendLenke() {
    if (opptatt) return;
    if (!adresse) return setFeil("Skriv e-posten din først.");
    setFeil(null);
    setOpptatt(true);
    try {
      const { data, response } = await api.POST("/api/auth/glemt-passord", { body: { email: adresse } });
      if (response.status === 429) setFeil("For mange forsøk. Vent litt og prøv igjen.");
      else if (!data) setFeil("Kunne ikke sende. Prøv igjen.");
      else if (!data.email_enabled) setFeil("E-post er ikke satt opp ennå. Be lederen din om en lenke for nytt passord.");
      else bytt("sendt");
    } catch {
      setFeil(INGEN_KONTAKT);
    }
    setOpptatt(false);
  }

  const tilbake = <Knapp variant="tekst" tekst="Tilbake til innlogging" onPress={() => bytt("passord")} disabled={opptatt} />;

  if (steg === "kode")
    return (
      <Innloggingsramme key="kode">
        <Tittel under="Åpne autentiseringsappen på telefonen. Koden har seks sifre.">Skriv inn koden</Tittel>
        <Felt navn="Kode">
          <Tekstfelt
            style={styles.kode}
            accessibilityLabel="Kode fra autentiseringsappen"
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            autoFocus
            value={kode}
            onChangeText={skrivKode}
          />
        </Felt>
        <Feil>{feil}</Feil>
        <View style={styles.knapper}>
          <Knapp tekst={opptatt ? "Logger inn" : "Logg inn"} onPress={() => void loggInn(kode)} opptatt={opptatt} disabled={!opptatt && kode.length !== 6} />
          {tilbake}
        </View>
      </Innloggingsramme>
    );

  if (steg === "sendt")
    return (
      <Innloggingsramme key="sendt">
        <Tittel under={`Finnes det en konto for ${adresse}, ligger det snart en lenke for nytt passord der. Den virker i én time.`}>Sjekk e-posten</Tittel>
        {tilbake}
      </Innloggingsramme>
    );

  const epostFelt = (
    <Tekstfelt
      accessibilityLabel="E-post eller brukernavn"
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="email-address"
      autoComplete="username"
      textContentType="username"
      value={epost}
      onChangeText={setEpost}
      {...(steg === "glemt"
        ? { returnKeyType: "send", onSubmitEditing: () => void sendLenke() }
        : { returnKeyType: "next", submitBehavior: "submit", onSubmitEditing: () => passordFelt.current?.focus() })}
    />
  );

  if (steg === "glemt")
    return (
      <Innloggingsramme key="glemt">
        <Tittel under="Vi sender deg en lenke på e-post.">Nytt passord</Tittel>
        <Felt navn="E-post">{epostFelt}</Felt>
        <Feil>{feil}</Feil>
        <View style={styles.knapper}>
          <Knapp tekst={opptatt ? "Sender" : "Send lenke"} onPress={() => void sendLenke()} opptatt={opptatt} />
          {tilbake}
        </View>
      </Innloggingsramme>
    );

  return (
    <Innloggingsramme key="passord">
      <Tittel>Logg inn</Tittel>
      <Felt navn="E-post eller brukernavn">{epostFelt}</Felt>
      <Felt
        navn="Passord"
        lenke={
          <Pressable accessibilityRole="button" onPress={() => bytt("glemt")} disabled={opptatt} style={[styles.glemt, { minHeight: size.touchTarget }]}>
            <Text style={{ color: c.link, fontSize: 15, fontWeight: "600" }}>Glemt passord?</Text>
          </Pressable>
        }
      >
        <PassordFelt paaArk ref={passordFelt} navn="Passord" verdi={passord} onVerdi={setPassord} onFerdig={() => void loggInn()} />
      </Felt>
      <Feil>{feil}</Feil>
      <Knapp tekst={opptatt ? "Logger inn" : "Logg inn"} onPress={() => void loggInn()} opptatt={opptatt} />
      <Text style={{ color: c.muted, fontSize: 15 }}>Har du ikke konto? Be lederen din om en.</Text>
    </Innloggingsramme>
  );
}

function Tekstfelt({ style, ...resten }: TextInputProps) {
  const { c, radius, size } = useTheme();
  return <TextInput {...resten} style={[styles.felt, { color: c.text, backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.primaryButton }, style]} />;
}

const styles = StyleSheet.create({
  felt: { borderCurve: "continuous", paddingHorizontal: 16, fontSize: 17 },
  kode: { fontSize: 24, fontWeight: "600", letterSpacing: 6, fontVariant: ["tabular-nums"] },
  knapper: { gap: 8 },
  // Trykkflaten er høyere enn teksten, men raden skal ikke bli det.
  glemt: { justifyContent: "center", paddingLeft: 16, marginVertical: -15 },
});
