// TallyPrime HTTP client (XML ENVELOPE API).
//
// TallyPrime (Tally Solutions) exposes an XML HTTP server when
// "Allow HTTP Server" is enabled (default port 9000) on the machine
// running TallyPrime. Browsers cannot call it directly (no CORS headers),
// so RentLedger talks to it through the tiny local bridge in
// tools/tally-bridge.mjs, or any URL the user configures in Settings.
// NOTE: tally.so (forms product) is a different company/product and its
// API cannot read accounting data — this client speaks to TallyPrime.

export const DEFAULT_TALLY_ENDPOINT = "http://localhost:9011/tally";

export function companyListEnvelope(): string {
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>ListCompanies</ID></HEADER><BODY><EXPORT><REQUESTDESC><REPORTNAME>List of Companies</REPORTNAME></REQUESTDESC></EXPORT></BODY></ENVELOPE>`;
}

export function dayBookEnvelope(company?: string): string {
  const co = company ? `<SVCURRENTCOMPANY>${xmlEscape(company)}</SVCURRENTCOMPANY>` : "";
  return `<ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><EXPORT><REQUESTDESC><REPORTNAME>Day Book</REPORTNAME><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVDISPASPECIFIED>Yes</SVDISPASPECIFIED>${co}</STATICVARIABLES></REQUESTDESC></EXPORT></BODY></ENVELOPE>`;
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function tallyPost(endpoint: string, xml: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "text/xml" },
      body: xml,
    });
  } catch {
    throw new Error(
      `Cannot reach TallyPrime at ${endpoint}. Start TallyPrime with its HTTP server enabled, and run the bridge: npm run tally-bridge (see tools/tally-bridge.mjs).`,
    );
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`TallyPrime responded ${res.status}: ${text.slice(0, 200)}`);
  if (/INVALID|L<ERROR>/.test(text)) throw new Error(`TallyPrime rejected the request: ${text.slice(0, 200)}`);
  return text;
}

export function parseCompanies(xml: string): string[] {
  const names = [...xml.matchAll(/<COMPANY>[\s\S]*?<NAME>([^<]+)<\/NAME>/g)].map((m) => m[1].trim());
  if (names.length) return names;
  const all = [...xml.matchAll(/<NAME>([^<]+)<\/NAME>/g)].map((m) => m[1].trim());
  return [...new Set(all)];
}

export interface TallyVoucher {
  date: string; // YYYYMMDD from Tally
  number: string;
  party: string;
  amountPaise: number; // absolute value, paise
  type: string;
  entries: { name: string; amountPaise: number }[];
}

export interface TallyClassification {
  rentPaise: number;
  camPaise: number;
  otherPaise: number;
  taxPaise: number;
}

/**
 * Map Day Book ledger entries to rent / CAM / other / tax by ledger name.
 * Amounts are taken as absolute values. Deposit and TDS ledgers are not
 * rent. GST ledgers are separated so gstPct can be derived, never assumed.
 */
export function classifyTallyEntries(entries: { name: string; amountPaise: number }[]): TallyClassification {
  const out: TallyClassification = { rentPaise: 0, camPaise: 0, otherPaise: 0, taxPaise: 0 };
  for (const e of entries) {
    const amt = Math.abs(Math.round(e.amountPaise));
    if (!amt) continue;
    const n = e.name.toLowerCase();
    if (/(^|\b)(cgst|sgst|igst)(\b|$)/.test(n) || /output\s+gst/.test(n) || /\bgst\b/.test(n)) out.taxPaise += amt;
    else if (/cam|maintenance/.test(n)) out.camPaise += amt;
    else if (/rent/.test(n) && !/deposit|tds|tax\s*deduct/.test(n)) out.rentPaise += amt;
    else out.otherPaise += amt;
  }
  return out;
}

/** Parse Day Book XML: sales vouchers with party, number, date, amount. */
export function parseDayBook(xml: string): TallyVoucher[] {
  const out: TallyVoucher[] = [];
  for (const m of xml.matchAll(/<VOUCHER[^>]*>([\s\S]*?)<\/VOUCHER>/g)) {
    const block = m[1];
    const get = (tag: string) => {
      const mm = block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
      return mm ? mm[1].trim() : "";
    };
    const type = get("VOUCHERTYPE") || (m[0].match(/VCHTYPE="([^"]+)"/)?.[1] ?? "");
    if (!/sales/i.test(type)) continue;
    const amount = Number(get("AMOUNT").replace(/,/g, ""));
    if (!amount) continue;
    const entries: { name: string; amountPaise: number }[] = [];
    for (const em of block.matchAll(/<ALLLEDGERENTRIES\.LIST>([\s\S]*?)<\/ALLLEDGERENTRIES\.LIST>/g)) {
      const en = em[1].match(/<LEDGERNAME>([^<]+)<\/LEDGERNAME>/)?.[1]?.trim() ?? "";
      const ea = Number((em[1].match(/<AMOUNT>([^<]+)<\/AMOUNT>/)?.[1] ?? "").replace(/,/g, ""));
      if (en && ea) entries.push({ name: en, amountPaise: Math.round(ea * 100) });
    }
    out.push({
      date: get("DATE"),
      number: get("VOUCHERNUMBER"),
      party: get("PARTYLEDGERNAME"),
      amountPaise: Math.round(Math.abs(amount) * 100),
      type,
      entries,
    });
  }
  return out;
}
