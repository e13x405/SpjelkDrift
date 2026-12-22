# Regler for mobilappen

Expo SDK 58 med Expo Router. Reglene i `AGENTS.md` i roten gjelder også her.

- Expo endrer API-er i hver SDK-versjon. Slå opp i dokumentasjonen for versjonen i `package.json` før du bruker et
  Expo-API som ikke alt er i bruk i appen: `https://docs.expo.dev/versions/v58.0.0/`. Er siden sperret, ligger de samme
  sidene på `https://raw.githubusercontent.com/expo/expo/sdk-58/docs/pages/versions/v58.0.0/sdk/<pakke>.mdx`.
- Nye pakker: `npx expo install <pakke>`, som velger versjonen som passer SDK-en. Er
  `api.expo.dev` sperret, står versjonene i `node_modules/expo/bundledNativeModules.json`. Velg Expos egne moduler foran
  tredjepart når de dekker behovet.
- Hver fil i `src/app/` er en skjerm, og `_layout.tsx` styrer navigasjonen. Komponenter ligger i `src/components/`,
  hooks og hjelpere i `src/lib/`.
- `ios/` og `android/` genereres og sjekkes ikke inn. Native oppsett gjøres i `app.json` og config plugins.
- Expo Go har bare de innebygde native modulene og ingen bakgrunns-GPS. En ny native modul krever at appen bygges på
  nytt, så si fra om det i PR-en.
