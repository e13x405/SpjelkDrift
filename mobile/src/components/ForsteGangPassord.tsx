// Kontoer laget med midlertidig passord må velge sitt eget før appen vises. Krever dekning.
import { useState } from "react";
import { View } from "react-native";
import { api, useSession } from "../lib/session";
import { Feil, Felt, Innloggingsramme, Tittel } from "./Innloggingsramme";
import { Knapp } from "./Knapp";
import { PassordFelt } from "./PassordFelt";

const MIN = 8;

export function ForsteGangPassord() {
  const { midlertidigPassord, passordByttet, signOut } = useSession();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const gammelt = midlertidigPassord ?? naa;

  async function lagre() {
    if (!gammelt) return setFeil("Skriv det midlertidige passordet");
    if (nytt.length < MIN) return setFeil(`Passordet må ha minst ${MIN} tegn`);
    setSender(true);
    setFeil(null);
    try {
      const { response, error } = await api.PUT("/api/me/passord", { body: { current: gammelt, new: nytt } });
      if (!response.ok) return setFeil(error?.message ?? `Feil fra serveren (${response.status})`);
      passordByttet();
    } catch {
      setFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  return (
    <Innloggingsramme>
      <Tittel under="Passordet du fikk av lederen din, var midlertidig.">Velg ditt eget passord</Tittel>
      {!midlertidigPassord && (
        <Felt navn="Det midlertidige passordet">
          <PassordFelt paaArk navn="Det midlertidige passordet" verdi={naa} onVerdi={setNaa} />
        </Felt>
      )}
      <Felt navn={`Nytt passord (minst ${MIN} tegn)`}>
        <PassordFelt paaArk nytt navn="Nytt passord" verdi={nytt} onVerdi={setNytt} onFerdig={lagre} autoFocus={!!midlertidigPassord} />
      </Felt>
      <Feil>{feil}</Feil>
      <View style={{ gap: 8 }}>
        <Knapp tekst={sender ? "Lagrer" : "Lagre passordet"} onPress={lagre} opptatt={sender} />
        <Knapp variant="tekst" tekst="Logg ut" onPress={() => void signOut()} />
      </View>
    </Innloggingsramme>
  );
}
