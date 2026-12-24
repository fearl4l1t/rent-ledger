import { describe, expect, it } from "vitest";
import { computeSchedule, type TermLike } from "../src/lib/engine/schedule.js";
import { generateFindings, type EngineInvoice, type EngineLease } from "../src/lib/engine/findings.js";
import { salesDueCalc } from "../src/lib/engine/sales.js";
import { isOverdueCert, tdsFlags, certDueDate } from "../src/lib/engine/tds.js";
import { suggestShortfallReason, invoiceOutstanding } from "../src/lib/engine/payments.js";
import { monthAdd, paise, rupeesOf } from "../src/lib/engine/money.js";

let seq = 0;
const term = (partial: Partial<TermLike> & { kind: string }): TermLike => ({
  id: `t${++seq}`,
  label: partial.kind,
  valueNum: null,
  valueText: "",
  effectiveFrom: null,
  fromMonth: null,
  toMonth: null,
  supersededById: null,
  page: "4",
  clause: "3.1",
  documentId: null,
  ...partial,
});

const lease: EngineLease = {
  id: "lease1",
  startMonth: "2025-01",
  endMonth: "2027-12",
  tenantName: "Acme Retail",
  categories: [],
};

const baseTerms = (): TermLike[] => [
  term({ kind: "area", label: "Leased area", valueNum: 1000, valueText: "1,000 sq ft" }),
  term({ kind: "baseRent", label: "Base rent", valueNum: 100, valueText: "₹100 per sq ft" }),
  term({ kind: "increasePct", label: "Annual increase", valueNum: 5, valueText: "5%" }),
  term({ kind: "increaseMonth", label: "Increase month", valueNum: 1, valueText: "January" }),
  term({ kind: "cam", label: "Maintenance", valueNum: 20, valueText: "₹20 per sq ft" }),
  term({ kind: "rentFree", label: "Rent-free", valueText: "Jan–Mar 2025", fromMonth: "2025-01", toMonth: "2025-03" }),
];

describe("schedule engine", () => {
  it("applies rent-free, escalation and area amendments by effective month", () => {
    const terms = [
      ...baseTerms(),
      term({
        kind: "area",
        label: "Leased area (amended)",
        valueNum: 1200,
        valueText: "1,200 sq ft",
        effectiveFrom: "2026-06",
      }),
    ];
    const rows = computeSchedule(lease, terms, [], false, "2025-01", "2026-12");
    const byMonth = new Map(rows.map((r) => [r.month, r]));
    expect(byMonth.get("2025-01")?.rentPaise).toBe(0n); // rent-free
    expect(byMonth.get("2025-01")?.rentFree).toBe(true);
    expect(rupeesOf(byMonth.get("2025-04")!.rentPaise)).toBe(100000);
    expect(rupeesOf(byMonth.get("2026-01")!.rentPaise)).toBe(105000); // 5% increase
    expect(byMonth.get("2026-01")?.increased).toBe(true);
    expect(rupeesOf(byMonth.get("2026-06")!.rentPaise)).toBe(126000); // amended area from June
    expect(rupeesOf(byMonth.get("2025-05")!.camPaise)).toBe(20000);
  });

  it("excludes metered charges without usage records and lists them unchecked", () => {
    const terms = [
      ...baseTerms(),
      term({ kind: "charge", label: "Power charges", valueNum: 5000 }),
      term({ kind: "charge", label: "Parking", valueNum: 2000 }),
    ];
    const rows = computeSchedule(lease, terms, [], false, "2025-04", "2025-04");
    expect(rupeesOf(rows[0].chargesPaise)).toBe(2000); // parking only
    expect(rows[0].uncheckedCharges).toEqual(["Power charges"]);

    const withUsage = computeSchedule(
      lease,
      terms,
      [{ month: "2025-04", chargeLabel: "Power charges", quantity: 100 }],
      false,
      "2025-04",
      "2025-04",
    );
    expect(rupeesOf(withUsage[0].chargesPaise)).toBe(7000);
    expect(withUsage[0].uncheckedCharges).toEqual([]);
  });
});

describe("findings engine", () => {
  const invoices: EngineInvoice[] = [
    {
      id: "inv1", leaseId: "lease1", month: "2026-01", number: "INV-1", status: "ISSUED",
      rentPaise: paise(100000), camPaise: paise(20000), otherPaise: 0n,
      interestChargedPaise: 0n, shortReason: "", shortEvidenceDocId: null,
    },
  ];

  it("detects a missed rent increase with clause and steps", () => {
    const drafts = generateFindings({
      lease,
      terms: baseTerms(),
      usage: [],
      leaseHasUsageDoc: false,
      invoices,
      payments: [],
      salesEntries: [],
      termSource: (t) => `lease.pdf · p.${t.page} · ${t.clause}`,
    });
    const f = drafts.find((d) => d.type === "Missed or late rent increase");
    expect(f).toBeTruthy();
    expect(rupeesOf(f!.amountPaise!)).toBe(5000);
    expect(f!.clauseText).toContain("Annual increase");
    expect(f!.clauseRef).toBe("lease.pdf · p.4 · 3.1");
    expect(f!.calcSteps.length).toBeGreaterThanOrEqual(3);
  });

  it("is deterministic: identical inputs produce identical drafts", () => {
    const terms = baseTerms();
    const run = () =>
      generateFindings({
        lease,
        terms,
        usage: [],
        leaseHasUsageDoc: false,
        invoices,
        payments: [],
        salesEntries: [],
        termSource: (t) => `lease.pdf · p.${t.page} · ${t.clause}`,
      });
    expect(run()).toEqual(run());
  });

  it("skips cancelled/credited months", () => {
    const cancelled: EngineInvoice[] = [{ ...invoices[0], status: "CANCELLED" }];
    const drafts = generateFindings({
      lease,
      terms: baseTerms(),
      usage: [],
      leaseHasUsageDoc: false,
      invoices: cancelled,
      payments: [],
      salesEntries: [],
      termSource: () => "",
    });
    expect(drafts.filter((d) => d.autoKey.includes("increase"))).toEqual([]);
  });
});

describe("sales engine", () => {
  it("charges the higher of minimum guarantee and revenue share", () => {
    const terms = [
      term({ kind: "minimumGuarantee", label: "Minimum guarantee", valueNum: 80000 }),
      term({ kind: "sharePct", label: "Revenue share", valueNum: 10 }),
    ];
    const entry = {
      id: "s1", leaseId: "lease1", month: "2026-01",
      reportedSalesPaise: paise(1000000), certSalesPaise: null,
      billedPaise: paise(90000), categoryAmounts: [],
    };
    const due = salesDueCalc(lease, terms, entry);
    expect(rupeesOf(due.sharePaise)).toBe(100000);
    expect(rupeesOf(due.duePaise)).toBe(100000);
    expect(rupeesOf(due.shortfallPaise)).toBe(10000);

    const lowSales = salesDueCalc(lease, terms, { ...entry, reportedSalesPaise: paise(500000) });
    expect(rupeesOf(lowSales.duePaise)).toBe(80000); // guarantee floor
  });

  it("flags statement/certificate disagreement and sharp drops", () => {
    const terms = [term({ kind: "sharePct", label: "Revenue share", valueNum: 10 })];
    const prev = {
      id: "s0", leaseId: "lease1", month: "2025-12",
      reportedSalesPaise: paise(1000000), certSalesPaise: null,
      billedPaise: 0n, categoryAmounts: [],
    };
    const cur = {
      id: "s1", leaseId: "lease1", month: "2026-01",
      reportedSalesPaise: paise(500000), certSalesPaise: paise(600000),
      billedPaise: 0n, categoryAmounts: [],
    };
    const due = salesDueCalc(lease, terms, cur, prev);
    expect(due.flags).toContain("Tenant statement and auditor certificate disagree");
    expect(due.flags).toContain("Reported sales dropped sharply vs last month");
  });
});

describe("tds engine", () => {
  it("flags short deductions and wrong PAN on pre-GST base", () => {
    const t = {
      tenantName: "Acme", pan: "WRONGPAN1", baseExclGstPaise: paise(1000000),
      ratePct: 10, deductedPaise: paise(80000), certificateStatus: "MISSING", filingDeadline: "2026-01-31",
    };
    const f = tdsFlags(t, "RIGHTPAN1");
    expect(rupeesOf(f.expectedPaise)).toBe(100000);
    expect(rupeesOf(f.diffPaise)).toBe(20000);
    expect(f.flags).toContain("Certificate missing");
    expect(f.flags).toContain("Short deduction");
    expect(f.flags).toContain("Wrong PAN");
  });

  it("certificate is overdue 15 days after the filing deadline", () => {
    expect(certDueDate("2026-01-31")).toBe("2026-02-15");
    const base = {
      tenantName: "Acme", pan: "P", baseExclGstPaise: 0n, ratePct: 10,
      deductedPaise: 0n, certificateStatus: "MISSING",
    };
    expect(isOverdueCert({ ...base, filingDeadline: "2099-01-01" })).toBe(false);
    expect(isOverdueCert({ ...base, filingDeadline: "2020-01-01" })).toBe(true);
    expect(isOverdueCert({ ...base, certificateStatus: "RECEIVED", filingDeadline: "2020-01-01" })).toBe(false);
  });
});

describe("payments engine", () => {
  it("suggests but never confirms TDS from amount similarity", () => {
    const inv = {
      id: "i1", status: "ISSUED", rentPaise: paise(100000), camPaise: 0n, otherPaise: 0n,
      shortReason: "", shortEvidenceDocId: null,
    };
    const payments = [{
      id: "p1", date: "2026-02-01", amountPaise: paise(98000), payerName: "Acme",
      allocations: [{ invoiceId: "i1", amountPaise: paise(98000) }],
    }];
    expect(rupeesOf(invoiceOutstanding(payments, inv))).toBe(2000);
    const s = suggestShortfallReason(inv, paise(98000));
    expect(s).toEqual({ suggested: "Likely TDS — unconfirmed", ratePct: 2 });
    expect(suggestShortfallReason(inv, paise(97000))).toBeNull();
  });
});

describe("PRD worked example and finding types", () => {
  const inv = (id: string, month: string, rentRupees: number): EngineInvoice => ({
    id, leaseId: "lease1", month, number: id, status: "ISSUED",
    rentPaise: paise(rentRupees), camPaise: 0n, otherPaise: 0n,
    interestChargedPaise: 0n, shortReason: "", shortEvidenceDocId: null,
  });
  const months = (from: string, to: string) => {
    const out: string[] = [];
    let [y, m] = from.split("-").map(Number);
    const [ey, em] = to.split("-").map(Number);
    while (y < ey || (y === ey && m <= em)) {
      out.push(`${y}-${String(m).padStart(2, "0")}`);
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  };
  const src = (t: TermLike) => `lease.pdf · p.${t.page} · ${t.clause}`;

  it("§8 worked example returns ₹15,34,680 before GST", () => {
    const wLease: EngineLease = { id: "lease1", startMonth: "2023-04", endMonth: "2028-03", tenantName: "Example Tenant", categories: [] };
    const terms = [
      term({ kind: "area", label: "Leased area", valueNum: 10000, valueText: "10,000 sq ft" }),
      term({ kind: "baseRent", label: "Base rent", valueNum: 96, valueText: "₹96 per sq ft" }),
      term({ kind: "increasePct", label: "Annual increase", valueNum: 5, valueText: "5% compounding" }),
      term({ kind: "increaseMonth", label: "Increase month", valueNum: 4, valueText: "April" }),
    ];
    const invoices = months("2023-04", "2026-12").map((mo, i) => inv(`inv-${i}`, mo, (mo < "2024-04" ? 96 : 100.8) * 10000));
    const drafts = generateFindings({ lease: wLease, terms, usage: [], leaseHasUsageDoc: false, invoices, payments: [], salesEntries: [], termSource: src });
    const rentGap = drafts
      .filter((d) => d.autoKey.endsWith("|increase") || d.autoKey.endsWith("|rate"))
      .reduce((s, d) => s + (d.amountPaise ?? 0n), 0n);
    expect(rupeesOf(rentGap)).toBe(1534680);
    expect(drafts.some((d) => d.type === "Missing invoice")).toBe(false);
  });

  it("raises a Missing invoice finding for an unbilled month", () => {
    const l: EngineLease = { ...lease, startMonth: "2026-01", endMonth: "2026-03" };
    const ts = [
      term({ kind: "area", label: "Leased area", valueNum: 1000, valueText: "1,000 sq ft" }),
      term({ kind: "baseRent", label: "Base rent", valueNum: 100, valueText: "₹100" }),
    ];
    const drafts = generateFindings({
      lease: l, terms: ts, usage: [], leaseHasUsageDoc: false,
      invoices: [inv("a", "2026-01", 100000), inv("b", "2026-03", 100000)],
      payments: [], salesEntries: [], termSource: () => "lease.pdf",
    });
    const f = drafts.find((d) => d.type === "Missing invoice");
    expect(f).toBeTruthy();
    expect(rupeesOf(f!.amountPaise!)).toBe(100000);
  });

  it("raises over-billing when billed above the lease", () => {
    const l: EngineLease = { ...lease, startMonth: "2026-01", endMonth: "2026-01" };
    const ts = [
      term({ kind: "area", label: "Leased area", valueNum: 1000, valueText: "1,000 sq ft" }),
      term({ kind: "baseRent", label: "Base rent", valueNum: 100, valueText: "₹100" }),
    ];
    const drafts = generateFindings({
      lease: l, terms: ts, usage: [], leaseHasUsageDoc: false,
      invoices: [inv("a", "2026-01", 120000)],
      payments: [], salesEntries: [], termSource: () => "lease.pdf",
    });
    const f = drafts.find((d) => d.type === "Billed more than the lease allows");
    expect(f).toBeTruthy();
    expect(rupeesOf(f!.amountPaise!)).toBe(20000);
  });

  it("marks months past the 3-year limit as time-barred with rule version", () => {
    const l: EngineLease = { ...lease, startMonth: "2020-01", endMonth: "2020-12" };
    const ts = [
      term({ kind: "area", label: "Leased area", valueNum: 1000, valueText: "1,000 sq ft" }),
      term({ kind: "baseRent", label: "Base rent", valueNum: 100, valueText: "₹100" }),
    ];
    const invoices = months("2020-01", "2020-12").map((mo, i) => inv(`o${i}`, mo, 1));
    const drafts = generateFindings({
      lease: l, terms: ts, usage: [], leaseHasUsageDoc: false, invoices,
      payments: [], salesEntries: [], termSource: () => "lease.pdf",
    });
    const f = drafts.find((d) => d.autoKey.endsWith("|rate"));
    expect(f).toBeTruthy();
    expect(f!.barredMonths).toBe(12);
    expect(f!.timeBarredPaise).toBe(f!.amountPaise);
    expect(f!.ruleVersion).toBeTruthy();
  });
});

describe("billing netting and late interest (PRD MB-4)", () => {
  const src = (t: TermLike) => `lease.pdf · p.${t.page} · ${t.clause}`;
  const inv = (id: string, month: string, rent: number, cam: number, status = "ISSUED"): EngineInvoice => ({
    id, leaseId: "lease1", month, number: id, status,
    rentPaise: paise(rent), camPaise: paise(cam), otherPaise: 0n,
    interestChargedPaise: 0n, shortReason: "", shortEvidenceDocId: null,
  });

  it("nets credit notes against billed amounts", () => {
    const drafts = generateFindings({
      lease, terms: baseTerms(), usage: [], leaseHasUsageDoc: false,
      invoices: [inv("a", "2026-01", 105000, 20000), inv("b", "2026-01", 50000, 0, "CREDITED")],
      payments: [], salesEntries: [], termSource: src,
    });
    const f = drafts.find((d) => d.autoKey === "lease1|rate");
    expect(f).toBeTruthy();
    expect(rupeesOf(f!.amountPaise!)).toBe(50000); // due 105000, billed net 55000
  });

  it("sums split invoices for one month", () => {
    const drafts = generateFindings({
      lease, terms: baseTerms(), usage: [], leaseHasUsageDoc: false,
      invoices: [inv("a", "2026-01", 60000, 20000), inv("b", "2026-01", 45000, 0)],
      payments: [], salesEntries: [], termSource: src,
    });
    expect(drafts.filter((d) => /\|(increase|rate|cam)$/.test(d.autoKey))).toEqual([]);
  });

  it("treats a cancelled-only month as unbilled", () => {
    const drafts = generateFindings({
      lease, terms: baseTerms(), usage: [], leaseHasUsageDoc: false,
      invoices: [inv("a", "2026-01", 105000, 20000, "CANCELLED")],
      payments: [], salesEntries: [], termSource: src,
    });
    const f = drafts.find((d) => d.autoKey === "lease1|missing");
    expect(f).toBeTruthy();
    // Missing bucket spans Jan 2025–Jan 2026: CAM-only rent-free months (3 × 20000),
    // unbilled rent Apr–Dec 2025 (9 × 100000), Jan 2026 rent 105000 + CAM 20000.
    expect(rupeesOf(f!.amountPaise!)).toBe(1265000);
    expect(drafts.filter((d) => d.autoKey.includes("increase"))).toEqual([]);
  });

  it("charges late interest per allocation, not once per invoice", () => {
    const terms = [
      ...baseTerms(),
      term({ kind: "lateInterestPct", label: "Late interest", valueNum: 12, valueText: "12% p.a." }),
      term({ kind: "dueDay", label: "Due day", valueNum: 5, valueText: "5th" }),
    ];
    const drafts = generateFindings({
      lease, terms, usage: [], leaseHasUsageDoc: false,
      invoices: [inv("a", "2026-01", 105000, 20000)],
      payments: [
        { id: "p1", date: "2026-01-15", amountPaise: paise(75000), payerName: "Acme", allocations: [{ invoiceId: "a", amountPaise: paise(75000) }] },
        { id: "p2", date: "2026-02-04", amountPaise: paise(50000), payerName: "Acme", allocations: [{ invoiceId: "a", amountPaise: paise(50000) }] },
      ],
      salesEntries: [], termSource: src,
    });
    const f = drafts.find((d) => d.type === "Late payment interest not charged");
    expect(f).toBeTruthy();
    // ₹75,000 × 12% × 10/365 = ₹246.58 ; ₹50,000 × 12% × 30/365 = ₹493.15 ; total ₹739.73
    expect(f!.amountPaise).toBe(73973n);
  });

  it("never reports negative outstanding on over-allocation", () => {
    const i = inv("a", "2026-01", 1000, 0);
    const out = invoiceOutstanding([{ id: "p", date: "2026-01-10", amountPaise: paise(5000), payerName: "x", allocations: [{ invoiceId: "a", amountPaise: paise(5000) }] }], i);
    expect(out).toBe(0n);
  });

  it("month arithmetic handles leap years and year boundaries", () => {
    expect(monthAdd("2024-01", 1)).toBe("2024-02");
    expect(monthAdd("2024-12", 1)).toBe("2025-01");
    expect(monthAdd("2024-02", 12)).toBe("2025-02");
    expect(monthAdd("2023-03", -36)).toBe("2020-03");
  });
});

describe("lease draft parser (flagged drafts only, never confirmed)", () => {
  it("extracts area, rent, increase and deposit from lease text", async () => {
    const { parseLeaseDraft } = await import("../src/lib/documents.js");
    const text = "This lease is for premises measuring 10,000 sq ft. Rent payable is ₹96 per sq ft per month. Rent shall increase by 5% on 1 April every year. A refundable security deposit of ₹9,60,000 is payable by the lessee. Maintenance (CAM) charges of ₹20 per sq ft.";
    const drafts = parseLeaseDraft(text);
    const byKind = Object.fromEntries(drafts.map((d) => [d.kind, d]));
    expect(byKind.area?.valueNum).toBe(10000);
    expect(byKind.baseRent?.valueNum).toBe(96);
    expect(byKind.increasePct?.valueNum).toBe(5);
    expect(byKind.increaseMonth?.valueNum).toBe(4);
    expect(byKind.cam?.valueNum).toBe(20);
    expect(byKind.deposit?.valueNum).toBe(960000);
  });

  it("returns nothing for empty or unrelated text", async () => {
    const { parseLeaseDraft } = await import("../src/lib/documents.js");
    expect(parseLeaseDraft("")).toEqual([]);
    expect(parseLeaseDraft("This is a thank-you note with no numbers.")).toEqual([]);
  });
});

describe("late interest grace period", () => {
  it("counts lateness only after due day plus grace days", () => {
    const src = () => "lease.pdf";
    const terms = [
      ...baseTerms(),
      term({ kind: "lateInterestPct", label: "Late interest", valueNum: 12, valueText: "12% p.a." }),
      term({ kind: "dueDay", label: "Due day", valueNum: 5, valueText: "5th" }),
      term({ kind: "graceDays", label: "Grace days", valueNum: 10, valueText: "10 days" }),
    ];
    const invoices: EngineInvoice[] = [{
      id: "a", leaseId: "lease1", month: "2026-01", number: "a", status: "ISSUED",
      rentPaise: paise(105000), camPaise: paise(20000), otherPaise: 0n,
      interestChargedPaise: 0n, shortReason: "", shortEvidenceDocId: null,
    }];
    const drafts = generateFindings({
      lease, terms, usage: [], leaseHasUsageDoc: false, invoices,
      payments: [
        { id: "p1", date: "2026-01-15", amountPaise: paise(75000), payerName: "Acme", allocations: [{ invoiceId: "a", amountPaise: paise(75000) }] },
        { id: "p2", date: "2026-02-04", amountPaise: paise(50000), payerName: "Acme", allocations: [{ invoiceId: "a", amountPaise: paise(50000) }] },
      ],
      salesEntries: [], termSource: src,
    });
    const f = drafts.find((d) => d.type === "Late payment interest not charged");
    expect(f).toBeTruthy();
    // Due 5th + 10 grace days = 15th. p1 on 15th = 0 days late. p2 on 4 Feb = 20 days late.
    // ₹50,000 × 12% × 20/365 = ₹328.77
    expect(f!.amountPaise).toBe(32877n);
  });
});

describe("mid-month pro-rata (actual days)", () => {
  const src = () => "lease.pdf";
  const simpleTerms = () => [
    term({ kind: "area", label: "Leased area", valueNum: 1000, valueText: "1,000 sq ft" }),
    term({ kind: "baseRent", label: "Base rent", valueNum: 100, valueText: "₹100 per sq ft" }),
    term({ kind: "cam", label: "Maintenance", valueNum: 20, valueText: "₹20 per sq ft" }),
  ];

  it("pro-rates a mid-month start by actual days", () => {
    const l: EngineLease = { id: "lease1", startMonth: "2025-04", endMonth: "2026-03", startDate: "2025-04-15", endDate: "2026-03-31", tenantName: "Acme", categories: [] };
    const rows = computeSchedule(l, simpleTerms(), [], false, "2025-04", "2025-05");
    expect(rows[0].chargedDays).toBe(16);
    expect(rows[0].monthDays).toBe(30);
    // ₹1,00,000 × 16/30 = ₹53,333.33
    expect(rows[0].rentPaise).toBe(5333333n);
    // CAM ₹20,000 × 16/30 = ₹10,666.67
    expect(rows[0].camPaise).toBe(1066667n);
    expect(rows[1].chargedDays).toBe(31);
    expect(rows[1].rentPaise).toBe(paise(100000));
  });

  it("handles leap-year February (29 days)", () => {
    const l: EngineLease = { id: "lease1", startMonth: "2024-02", endMonth: "2024-02", startDate: "2024-02-15", endDate: "2024-02-29", tenantName: "Acme", categories: [] };
    const rows = computeSchedule(l, simpleTerms(), [], false, "2024-02", "2024-02");
    expect(rows[0].monthDays).toBe(29);
    expect(rows[0].chargedDays).toBe(15);
    // ₹1,00,000 × 15/29 = ₹51,724.14
    expect(rows[0].rentPaise).toBe(5172414n);
  });

  it("pro-rates a mid-month end", () => {
    const l: EngineLease = { id: "lease1", startMonth: "2025-06", endMonth: "2025-06", startDate: "2025-06-01", endDate: "2025-06-10", tenantName: "Acme", categories: [] };
    const rows = computeSchedule(l, simpleTerms(), [], false, "2025-06", "2025-06");
    expect(rows[0].chargedDays).toBe(10);
    expect(rows[0].rentPaise).toBe(3333333n); // ₹1,00,000 × 10/30
  });

  it("flags over-billing when a full month is billed for a partial first month", () => {
    const l: EngineLease = { id: "lease1", startMonth: "2025-04", endMonth: "2026-03", startDate: "2025-04-15", endDate: "2026-03-31", tenantName: "Acme", categories: [] };
    const drafts = generateFindings({
      lease: l, terms: simpleTerms(), usage: [], leaseHasUsageDoc: false,
      invoices: [{
        id: "a", leaseId: "lease1", month: "2025-04", number: "a", status: "ISSUED",
        rentPaise: paise(100000), camPaise: paise(20000), otherPaise: 0n,
        interestChargedPaise: 0n, shortReason: "", shortEvidenceDocId: null,
      }],
      payments: [], salesEntries: [], termSource: src,
    });
    const f = drafts.find((d) => d.autoKey === "lease1|over-rent");
    expect(f).toBeTruthy();
    // billed ₹1,00,000 − expected pro-rated ₹53,333.33 = ₹46,666.67
    expect(f!.amountPaise).toBe(4666667n);
    expect(f!.calcSteps.some((s) => s.value.includes("pro-rated 16 of 30 days"))).toBe(true);
  });
});

describe("tally day-book mapping", () => {
  it("classifies ledger entries into rent, CAM, other and tax", async () => {
    const { classifyTallyEntries } = await import("../src/lib/tally.js");
    const cls = classifyTallyEntries([
      { name: "Acme Textiles Pvt Ltd", amountPaise: -11800000 },
      { name: "Rent Received", amountPaise: 10000000 },
      { name: "CAM Charges", amountPaise: 1000000 },
      { name: "Output CGST", amountPaise: 540000 },
      { name: "Output SGST", amountPaise: 540000 },
      { name: "Security Deposit Received", amountPaise: 500000 },
    ]);
    const rent = cls.rentPaise, cam = cls.camPaise, tax = cls.taxPaise;
    expect(rent).toBe(10000000);
    expect(cam).toBe(1000000);
    expect(tax).toBe(1080000);
    // party ledger (absurd bucket) + deposit land in other, never rent
    expect(cls.otherPaise).toBe(11800000 + 500000);
  });

  it("parses ledger entries out of day-book XML", async () => {
    const { parseDayBook } = await import("../src/lib/tally.js");
    const xml = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE><VOUCHER VCHTYPE="Sales"><DATE>20260405</DATE><VOUCHERTYPE>Sales</VOUCHERTYPE><VOUCHERNUMBER>INV-9</VOUCHERNUMBER><PARTYLEDGERNAME>Acme Textiles</PARTYLEDGERNAME><AMOUNT>1180000</AMOUNT><ALLLEDGERENTRIES.LIST><LEDGERNAME>Rent Received</LEDGERNAME><AMOUNT>1000000</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><AMOUNT>90000</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const vouchers = parseDayBook(xml);
    expect(vouchers).toHaveLength(1);
    expect(vouchers[0].party).toBe("Acme Textiles");
    expect(vouchers[0].entries).toHaveLength(2);
    expect(vouchers[0].entries[0]).toEqual({ name: "Rent Received", amountPaise: 100000000 });
  });
});

describe("changedFields for patch writes", () => {
  it("returns only differing top-level fields", async () => {
    const { changedFields } = await import("../src/sync.js");
    const prev = { uid: "1", state: "Detected", notes: [], amount: 5 };
    const next = { uid: "1", state: "In review", notes: [], amount: 5 };
    expect(changedFields(prev, next)).toEqual({ state: "In review" });
  });

  it("returns null when a key was removed (whole-write fallback)", async () => {
    const { changedFields } = await import("../src/sync.js");
    expect(changedFields({ uid: "1", a: 1, b: 2 }, { uid: "1", a: 1 })).toBeNull();
  });

  it("treats array field changes as one field", async () => {
    const { changedFields } = await import("../src/sync.js");
    const prev = { uid: "1", history: [{ event: "a" }] };
    const next = { uid: "1", history: [{ event: "a" }, { event: "b" }] };
    expect(changedFields(prev, next)).toEqual({ history: [{ event: "a" }, { event: "b" }] });
  });
});
