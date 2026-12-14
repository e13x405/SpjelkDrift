// Henter en PDF (eller annen fil) fra serveren (med innloggingen) og viser den med telefonens forhåndsvisning, der den
// også kan deles videre (e-post, meldinger). Lagres i cache og hentes på nytt hver gang, så den er fersk.
import { Directory, File, Paths } from "expo-file-system";
import { baseUrl, hentLegitimasjon } from "./session";

export async function apnePdf(sti: string, filnavn: string): Promise<void> {
  return apneFil(sti, filnavn);
}

/** Som `apnePdf`, for alle filtyper telefonen kan vise (filnavnet avgjør typen). */
export async function apneFil(sti: string, filnavn: string): Promise<void> {
  const leg = await hentLegitimasjon();
  if (!leg) throw new Error("Ikke logget inn");
  const mappe = new Directory(Paths.cache, "rapporter");
  if (!mappe.exists) mappe.create({ intermediates: true });
  const fil = new File(mappe, filnavn.replace(/[^\w.\-æøåÆØÅ ]/g, "_"));
  if (fil.exists) fil.delete();
  await File.downloadFileAsync(`${baseUrl}${sti}`, fil, {
    headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId },
    idempotent: true,
  });
  await fil.preview();
}
