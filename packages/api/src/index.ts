// Typet klient for SpjelkDrift-API-et, delt av web og mobil.
// Typene i schema.d.ts genereres fra serveren: `pnpm api:gen`. Ikke rediger dem for hånd.
import createClient, { type Middleware } from "openapi-fetch";
import type { components, paths } from "./schema";

export type { components, paths };
export type Schemas = components["schemas"];
export type Module = Schemas["Module"];
export type Role = Schemas["Role"];
export type ApiError = Schemas["ErrorBody"];

export interface ApiOptions {
  /** Tom streng på web (samme domene). Full adresse i mobilappen. */
  baseUrl: string;
  /** Mobilappen sender token. Web-appen bruker cookie og lar denne være tom. */
  getToken?: () => string | null | undefined;
  /** Organisasjonen brukeren jobber i nå. */
  getOrgId?: () => string | null | undefined;
}

export function createApi(opts: ApiOptions) {
  const client = createClient<paths>({ baseUrl: opts.baseUrl, credentials: "include" });
  const auth: Middleware = {
    onRequest({ request }) {
      const token = opts.getToken?.();
      if (token) request.headers.set("Authorization", `Bearer ${token}`);
      const org = opts.getOrgId?.();
      if (org && !request.headers.has("x-org-id")) request.headers.set("x-org-id", org);
      return request;
    },
  };
  client.use(auth);
  return client;
}

export type Api = ReturnType<typeof createApi>;

export * from "./utkall";
export * from "./adkomst";
