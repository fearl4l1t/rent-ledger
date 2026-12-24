// Zoho Books API v3 client (real HTTP calls).
// Auth: self-client OAuth refresh token supplied by the organisation in
// Settings and stored in orgs/{orgId}/integrations/zoho (Finance Head only
// via security rules). Data centres: in / com / eu / au / jp.

const PROXY_BASE: string | null =
  ((import.meta.env as Record<string, string | undefined>).VITE_ZOHO_PROXY_URL || "").replace(/\/$/, "") || null;

export interface ZohoConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  dc: string; // in | com | eu | au | jp
  organizationId: string;
  accessToken?: string;
  accessTokenExp?: number; // epoch ms
}

export const ZOHO_DCS: Record<string, { accounts: string; api: string; label: string }> = {
  in: { accounts: "https://accounts.zoho.in", api: "https://www.zohoapis.in/books/v3", label: "India (zoho.in)" },
  com: { accounts: "https://accounts.zoho.com", api: "https://www.zohoapis.com/books/v3", label: "Global (.com)" },
  eu: { accounts: "https://accounts.zoho.eu", api: "https://www.zohoapis.eu/books/v3", label: "Europe" },
  au: { accounts: "https://accounts.zoho.com.au", api: "https://www.zohoapis.com.au/books/v3", label: "Australia" },
  jp: { accounts: "https://accounts.zoho.jp", api: "https://www.zohoapis.jp/books/v3", label: "Japan" },
};

export interface ZohoTokenResult { accessToken: string; expiresAt: number }

export async function zohoAccessToken(cfg: ZohoConfig): Promise<ZohoTokenResult> {
  const dc = ZOHO_DCS[cfg.dc] ?? ZOHO_DCS.com;
  if (cfg.accessToken && cfg.accessTokenExp && cfg.accessTokenExp > Date.now() + 60_000) {
    return { accessToken: cfg.accessToken, expiresAt: cfg.accessTokenExp };
  }
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: cfg.refreshToken,
  });
  let res: Response;
  try {
    res = await fetch(PROXY_BASE ? `${PROXY_BASE}/token?dc=${cfg.dc}` : `${dc.accounts}/oauth/v2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
  } catch {
    throw new Error(`Could not reach Zoho (${dc.accounts}). Check your internet connection and the data centre setting.${PROXY_BASE ? "" : " If you see a CORS error, run npm run zoho-proxy and set VITE_ZOHO_PROXY_URL."}`);
  }
  const body = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || !body.access_token) {
    const msg = typeof body.error === "string" ? body.error : `token request failed (${res.status})`;
    throw new Error(`Zoho token: ${msg}. Check the client ID, secret and refresh token in Settings.`);
  }
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600;
  return { accessToken: body.access_token as string, expiresAt: Date.now() + expiresIn * 1000 };
}

async function zohoGet<T>(cfg: ZohoConfig, token: string, path: string): Promise<T> {
  const dc = ZOHO_DCS[cfg.dc] ?? ZOHO_DCS.com;
  const qs = `${path}${path.includes("?") ? "&" : "?"}organization_id=${encodeURIComponent(cfg.organizationId)}`;
  const url = PROXY_BASE ? `${PROXY_BASE}/api${qs}&dc=${cfg.dc}` : `${dc.api}${qs}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
  } catch {
    throw new Error("Could not reach Zoho Books API. Check your internet connection.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || (body && body.code !== undefined && body.code !== 0)) {
    const msg = (body as { message?: string } | null)?.message ?? `request failed (${res.status})`;
    throw new Error(`Zoho API: ${msg}`);
  }
  return body as T;
}

export interface ZohoOrganization { organization_id: string; name: string }

export async function zohoOrganizations(cfg: ZohoConfig, token: string): Promise<ZohoOrganization[]> {
  const dc = ZOHO_DCS[cfg.dc] ?? ZOHO_DCS.com;
  let res: Response;
  try {
    res = await fetch(PROXY_BASE ? `${PROXY_BASE}/api/organizations?dc=${cfg.dc}` : `${dc.api}/organizations`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
  } catch {
    throw new Error("Could not reach Zoho Books API. Check your internet connection.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Zoho API: organizations failed (${res.status})`);
  return ((body as { organizations?: ZohoOrganization[] })?.organizations ?? []).map((o) => ({
    organization_id: o.organization_id, name: o.name,
  }));
}

export interface ZohoInvoiceRaw {
  invoice_id: string;
  invoice_number: string;
  customer_name: string;
  date: string; // YYYY-MM-DD
  status: string;
  sub_total: number;
  tax_total: number;
  total: number;
  reference_number?: string;
  line_items?: { name?: string; description?: string; quantity?: number; rate?: number; item_total?: number }[];
}

export async function zohoInvoicesPage(cfg: ZohoConfig, token: string, page: number): Promise<{ invoices: ZohoInvoiceRaw[]; hasMore: boolean }> {
  const body = await zohoGet<{ invoices?: ZohoInvoiceRaw[]; page_context?: { has_more?: boolean } }>(
    cfg, token, `/invoices?page=${page}&per_page=200&sort_column=date&sort_order=A`,
  );
  return { invoices: body.invoices ?? [], hasMore: body.page_context?.has_more ?? false };
}

const inrToPaiseApprox = (n: number) => Math.round(n * 100);

/** Map a Zoho invoice to RentLedger invoice fields (rupees). */
export function mapZohoInvoice(raw: ZohoInvoiceRaw, leaseUid: string) {
  let rent = 0, cam = 0, other = 0;
  for (const li of raw.line_items ?? []) {
    const label = `${li.name ?? ""} ${li.description ?? ""}`.toLowerCase();
    const amt = li.item_total ?? ((li.rate ?? 0) * (li.quantity ?? 0));
    if (/maintenance|\bcam\b/.test(label)) cam += amt;
    else if (/rent/.test(label)) rent += amt;
    else other += amt;
  }
  if (!raw.line_items?.length) other = raw.sub_total ?? 0;
  const status = raw.status.toLowerCase() === "void" ? "cancelled" as const : "issued" as const;
  const sub = raw.sub_total || rent + cam + other;
  const gstPct = sub > 0 && raw.tax_total != null ? Math.round((raw.tax_total / sub) * 1000) / 10 : 18;
  return {
    leaseUid,
    month: (raw.date || "").slice(0, 7),
    number: raw.invoice_number,
    rentAmount: Math.round(rent * 100) / 100,
    camAmount: Math.round(cam * 100) / 100,
    otherCharges: Math.round(other * 100) / 100,
    gstPct,
    status,
    interestCharged: 0,
    shortReason: "Unexplained short payment",
    evidenceDocUid: null,
    source: "Zoho Books",
    zohoId: raw.invoice_id,
    _paiseCheck: inrToPaiseApprox(raw.total ?? 0),
  };
}
