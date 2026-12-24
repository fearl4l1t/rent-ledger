// Dodo Payments client (real HTTP calls).
// Docs: https://docs.dodopayments.com — bases https://test.dodopayments.com
// and https://live.dodopayments.com, Bearer API key auth.
// Checkout: POST /checkouts {product_cart, customer, return_url}
//           -> { checkout_url, session_id }. Send the payer to checkout_url.
// The API key is stored server-side only in Firestore
// (orgs/{orgId}/integrations/dodo, Finance Head read/write via rules).

export interface DodoConfig {
  apiKey: string;
  environment: "test" | "live";
  pilotProductId: string;
  monitoringProductId: string;
}

const baseOf = (env: string) => (env === "live" ? "https://live.dodopayments.com" : "https://test.dodopayments.com");

const PROXY_BASE: string | null =
  ((import.meta.env as Record<string, string | undefined>).VITE_DODO_PROXY_URL || "").replace(/\/$/, "") || null;

async function dodoFetch(cfg: DodoConfig, method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(PROXY_BASE ? `${PROXY_BASE}${path}?env=${cfg.environment}` : `${baseOf(cfg.environment)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(`Could not reach Dodo Payments. Check your internet connection.${PROXY_BASE ? "" : " Browsers are blocked by CORS — run npm run dodo-proxy and set VITE_DODO_PROXY_URL."}`);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = typeof data.message === "string" ? data.message
      : typeof data.error === "string" ? data.error
      : `request failed (${res.status})`;
    throw new Error(`Dodo Payments: ${msg}`);
  }
  return data;
}

export interface CheckoutResult { checkoutUrl: string; sessionId: string }

export async function createCheckoutSession(
  cfg: DodoConfig,
  productId: string,
  customer: { email: string; name: string },
  returnUrl: string,
): Promise<CheckoutResult> {
  const data = await dodoFetch(cfg, "POST", "/checkouts", {
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: { email: customer.email, name: customer.name },
    return_url: returnUrl,
  });
  const checkoutUrl = typeof data.checkout_url === "string" ? data.checkout_url : "";
  const sessionId = typeof data.session_id === "string" ? data.session_id : "";
  if (!checkoutUrl) throw new Error("Dodo Payments did not return a checkout URL. Check the product ID and API key environment (test key with live product fails, and vice versa).");
  return { checkoutUrl, sessionId };
}

export async function getCheckoutSession(cfg: DodoConfig, sessionId: string): Promise<Record<string, unknown>> {
  return dodoFetch(cfg, "GET", `/checkouts/${encodeURIComponent(sessionId)}`);
}

export async function getProduct(cfg: DodoConfig, productId: string): Promise<{ productId: string; name: string }> {
  const data = await dodoFetch(cfg, "GET", `/products/${encodeURIComponent(productId)}`);
  return {
    productId: typeof data.product_id === "string" ? data.product_id : productId,
    name: typeof data.name === "string" ? data.name : productId,
  };
}
