// https://www.irs.gov/newsroom/irs-releases-tax-inflation-adjustments-for-tax-year-2026-including-amendments-from-the-one-big-beautiful-bill
const FEDERAL_BRACKETS = {
  single: [[12400,.10],[50400,.12],[105700,.22],[201775,.24],[256225,.32],[640600,.35],[Infinity,.37]],
  married: [[24800,.10],[100800,.12],[211400,.22],[403550,.24],[512450,.32],[768700,.35],[Infinity,.37]]
};
const STANDARD_DEDUCTION = {single:16100, married:32200};
const AMT_EXEMPTION = {single:90100, married:140200};
const AMT_PHASEOUT_START = {single:500000, married:1000000};
const AMT_PHASEOUT_RATE = .5;
const AMT_BRACKET = {single:244500, married:244500};
const AMT_RATE_1 = .26, AMT_RATE_2 = .28;
const LTCG_BRACKETS = {
  single: [[49450,0],[545500,.15],[Infinity,.20]],
  married: [[98900,0],[613700,.15],[Infinity,.20]]
};

// California 2026 (FTB memo, Sept 3, 2026). First and top brackets are official;
// middle thresholds are 2025 x 1.034 (verify against the 2026 Schedule X/Y).
const CA_BRACKETS = {
  single: [[11456,.01],[27157,.02],[42861,.04],[59498,.06],[75197,.08],[384110,.093],[460927,.103],[768213,.113],[Infinity,.123]],
  married: [[22912,.01],[54314,.02],[85722,.04],[118996,.06],[150394,.08],[768220,.093],[921854,.103],[1536426,.113],[Infinity,.123]]
};
const CA_STANDARD_DEDUCTION = {single:5900, married:11800};
const CA_MHST_THRESHOLD = 1000000, CA_MHST_RATE = .01;   // +1% over $1M
const CA_AMT_RATE = .07;
const CA_AMT_EXEMPTION = {single:95902, married:127872};
const CA_AMT_PHASEOUT_START = {single:359622, married:479512};
const CA_AMT_PHASEOUT_RATE = .25;
const CA_ITEMIZED_PHASEOUT_START = {single:260778, married:521561};
const CA_SDI_RATE = .013;   // verify; no wage cap

const NIIT_THRESHOLD = {single:200000, married:250000};
const NIIT_RATE = .038;
const SALT_CAP = 40400;
const SALT_PHASEOUT_START = 505000;
const SALT_PHASEOUT_RATE = .30;
const SALT_FLOOR = 10000;
const ADDL_MEDICARE_THRESHOLD = {single:200000, married:250000};
const ADDL_MEDICARE_RATE = .009;
const SS_WAGE_BASE = 184500, SS_RATE = .062, MEDICARE_RATE = .0145;   // verify wage base

const $ = id => document.getElementById(id);
const money = n => (n < 0 ? "-$" : "$") + Math.round(Math.abs(n)).toLocaleString("en-US");

function bracketTax(income, brackets) {
  let tax = 0, prev = 0;
  for (const [limit, rate] of brackets) {
    if (income <= prev) break;
    tax += (Math.min(income, limit) - prev) * rate;
    prev = limit;
  }
  return tax;
}

function calculateCA({status, income, pretax401k, propertyTax, otherItemized, isoAdjustment, wages}) {
  // CA rules: no cap-gains discount, HSA NOT deductible, state income tax NOT deductible,
  // no SALT cap on property tax, itemized deductions reduced at high income.
  const caIncome = income - pretax401k;
  const itemized = propertyTax + otherItemized;
  const reduction = Math.min(
    .06 * Math.max(0, caIncome - CA_ITEMIZED_PHASEOUT_START[status]),
    .8 * itemized
  );
  const allowedItemized = itemized - reduction;
  const usingItemized = allowedItemized > CA_STANDARD_DEDUCTION[status];
  const deduction = usingItemized ? allowedItemized : CA_STANDARD_DEDUCTION[status];
  const taxable = Math.max(0, caIncome - deduction);
  const regularTax = bracketTax(taxable, CA_BRACKETS[status])
    + Math.max(0, taxable - CA_MHST_THRESHOLD) * CA_MHST_RATE;
  const amti = taxable + isoAdjustment + (usingItemized ? 0 : CA_STANDARD_DEDUCTION[status]);
  const exemption = Math.max(0, CA_AMT_EXEMPTION[status]
    - Math.max(0, amti - CA_AMT_PHASEOUT_START[status]) * CA_AMT_PHASEOUT_RATE);
  const tmt = Math.max(0, amti - exemption) * CA_AMT_RATE;
  const additionalAMT = Math.max(0, tmt - regularTax);
  const sdi = wages * CA_SDI_RATE;
  return {taxable, regularTax, additionalAMT, sdi, totalStateTax: regularTax + additionalAMT + sdi};
}

function addGrant(container, type, values={shares:"", strike:"", fmv:""}) {
  const div = document.createElement("div");
  div.className = "grant";
  const fields = type === "rsu"
    ? [["shares","Shares"],["price","Vesting price"]]
    : [["shares","Shares"],["strike","Strike price"],["fmv","FMV at exercise"]];
  div.innerHTML = fields.map(([key,label]) =>
    `<label>${label}<input type="number" min="0" step="0.01" data-key="${key}" value="${values[key] ?? ""}"></label>`
  ).join("") + `<button type="button" class="remove">Remove</button>`;
  div.querySelector(".remove").onclick = () => div.remove();
  $(container).appendChild(div);
}

function readGrants(container) {
  return [...$(container).children].map(row => {
    const obj = {};
    row.querySelectorAll("input").forEach(i => obj[i.dataset.key] = Number(i.value) || 0);
    return obj;
  });
}

function federalTax(income, status) {
  return bracketTax(income, FEDERAL_BRACKETS[status]);
}

function amtExemption(amti, status) {
  const base = AMT_EXEMPTION[status], start = AMT_PHASEOUT_START[status];
  if (amti <= start) return base;
  return Math.max(0, base - (amti - start) * AMT_PHASEOUT_RATE);
}

function ltcgTax(baseIncome, capGainsAmount, status) {
  let tax = 0, stackStart = baseIncome, previous = 0;
  const stackEnd = baseIncome + capGainsAmount;
  for (const [limit, rate] of LTCG_BRACKETS[status]) {
    const bandLow = Math.max(previous, stackStart);
    const bandHigh = Math.min(limit, stackEnd);
    if (bandHigh > bandLow) tax += (bandHigh - bandLow) * rate;
    previous = limit;
  }
  return tax;
}

// LTCG/QDI inside AMTI are taxed differently
function tentativeAMTWithCapGains(amti, capGainsInAMTI, status) {
  const amtExemptionAmount = amtExemption(amti, status);
  const ordinaryAMTIBase = Math.max(0, amti - capGainsInAMTI - amtExemptionAmount);
  const bracket = AMT_BRACKET[status];
  const ordinaryAMTTax = ordinaryAMTIBase <= bracket
    ? ordinaryAMTIBase * AMT_RATE_1
    : bracket * AMT_RATE_1 + (ordinaryAMTIBase - bracket) * AMT_RATE_2;
  const capGainsAMTTax = ltcgTax(ordinaryAMTIBase, capGainsInAMTI, status);
  return ordinaryAMTTax + capGainsAMTTax;
}

function niitTax(magi, netInvestmentIncome, status) {
  const excess = Math.max(0, magi - NIIT_THRESHOLD[status]);
  return Math.min(netInvestmentIncome, excess) * NIIT_RATE;
}

function addlMedicareTax(medicareWages, status) {
  const excess = Math.max(0, medicareWages - ADDL_MEDICARE_THRESHOLD[status]);
  return excess * ADDL_MEDICARE_RATE;
}

// OBBBA SALT cap: $40,400 for 2026, phased down 30% of MAGI above $505,000, floor $10,000.
function saltDeductionCap(magi, status) {
  const reduction = SALT_PHASEOUT_RATE * Math.max(0, magi - SALT_PHASEOUT_START);
  return Math.max(SALT_FLOOR, SALT_CAP - reduction);
}

function calculate() {
  const status = $("status").value;
  const salary = Number($("salary").value) || 0;
  const saltInput = $("saltDeduction").value;
  const otherInput = $("otherItemized").value;
  const pretax401k = Number($("pretax401k").value) || 0;
  const hsa = Number($("hsa").value) || 0;
  const ltcg = Number($("ltcg").value) || 0;
  const qualifiedDividends = Number($("qualDiv").value) || 0;
  const interestIncome = Number($("interestIncome").value) || 0;
  const nonQualDiv = Number($("nonQualDiv").value) || 0;
  const rentalRoyalty = Number($("rentalRoyalty").value) || 0;

  const capGainsAndQDI = ltcg + qualifiedDividends;
  const otherInvestmentIncome = interestIncome + nonQualDiv + rentalRoyalty;
  const netInvestmentIncome = capGainsAndQDI + otherInvestmentIncome;

  const rsus = readGrants("rsus");
  const isos = readGrants("isos");
  const nsos = readGrants("nsos");

  const rsuIncome = rsus.reduce((s,x) => s + x.shares * (x.price || 0), 0);
  const nsoIncome = nsos.reduce((s,x) => s + x.shares * ((x.fmv||0)-(x.strike||0)), 0);
  const medicareWages = salary + rsuIncome + nsoIncome;
  const addlMedicare = addlMedicareTax(medicareWages, status);
  const payrollTax = Math.min(medicareWages, SS_WAGE_BASE) * SS_RATE + medicareWages * MEDICARE_RATE;
  const isoAdjustment = isos.reduce((s,x) => s + x.shares * ((x.fmv||0)-(x.strike||0)), 0);
  const isoCost = isos.reduce((s,x) => s + x.shares * (x.strike||0), 0);
  const isoExerciseValue = isos.reduce((s,x) => s + x.shares * (x.strike || 0),0);
  const isoLimitWarning = isoExerciseValue > 100000;

  // LTCG + qualified dividends are taxed differently than ordinary income,
  // so they're kept out of ordinaryGrossIncome and stacked on top separately.
  const ordinaryGrossIncome = salary + rsuIncome + nsoIncome + interestIncome + nonQualDiv + rentalRoyalty;

  // MAGI needed up front to determine the SALT deduction cap.
  const preCapMagi = ordinaryGrossIncome + capGainsAndQDI - pretax401k - hsa;

  const useCA = $("useCA").value === "yes";
  const propertyTax = Number(saltInput) || 0;   // the SALT box now means property tax
  const ca = useCA ? calculateCA({
    status, income: ordinaryGrossIncome + capGainsAndQDI, pretax401k,
    propertyTax, otherItemized: Number(otherInput) || 0, isoAdjustment, wages: medicareWages
  }) : null;
  const hasItemized = useCA || saltInput !== "" || otherInput !== "";
  const rawSaltDeduction = propertyTax + (ca ? ca.totalStateTax : 0);  // CA tax feeds federal SALT
  const saltCap = saltDeductionCap(preCapMagi, status);
  const saltDeduction = Math.min(rawSaltDeduction, saltCap);
  const saltCapped = rawSaltDeduction > saltCap;
  const otherItemized = Number(otherInput) || 0;
  const totalItemized = saltDeduction + otherItemized;
  const usingItemized = hasItemized && totalItemized > STANDARD_DEDUCTION[status];
  const appliedDeduction = usingItemized ? totalItemized : STANDARD_DEDUCTION[status];

  const taxableIncome = Math.max(0, ordinaryGrossIncome - pretax401k - hsa - appliedDeduction);
  const capGainsTax = ltcgTax(taxableIncome, capGainsAndQDI, status);
  const regularTax = federalTax(taxableIncome, status) + capGainsTax;
  const amtiAddback = usingItemized ? saltDeduction : STANDARD_DEDUCTION[status];
  const amti = taxableIncome + isoAdjustment + amtiAddback + capGainsAndQDI;
  const tentativeAMT = tentativeAMTWithCapGains(amti, capGainsAndQDI, status);
  const additionalAMT = Math.max(0, tentativeAMT - regularTax);
  const amtTriggeredWarning = additionalAMT > 0;

  const magi = preCapMagi;
  const niit = niitTax(magi, netInvestmentIncome, status);
  const totalFederalTax = regularTax + additionalAMT + niit + addlMedicare;
  const caTotal = ca ? ca.regularTax + ca.additionalAMT + ca.sdi : 0;
  const totalTax = totalFederalTax + payrollTax + caTotal;

  const summaryRows = [
    {
      label: "Total Income",
      value: ordinaryGrossIncome + capGainsAndQDI,
      breakdown: [
        ["Salary", salary], ["RSU Income", rsuIncome], ["NSO Income", nsoIncome],
        ["Interest Income", interestIncome], ["Non-Qualified Dividends", nonQualDiv],
        ["Rental/Royalty Income", rentalRoyalty],
        ["Long-Term Capital Gains", ltcg], ["Qualified Dividends", qualifiedDividends]
      ]
    },
    {
      label: "Taxable Income",
      value: taxableIncome + capGainsAndQDI,
      breakdown: [
        ["Total Income", ordinaryGrossIncome + capGainsAndQDI],
        ["Pre-tax 401(k)", -pretax401k], ["HSA", -hsa], ["Deduction Used", -appliedDeduction]
      ]
    },
    {
      label: "Regular Federal Tax",
      value: regularTax,
      breakdown: [["Ordinary Tax", regularTax - capGainsTax], ["Capital Gains Tax", capGainsTax]]
    },
    {
      label: "AMT",
      value: additionalAMT,
      breakdown: [["Tentative AMT", tentativeAMT], ["Less: Regular Tax", -regularTax]]
    },
    {
      label: "Net Investment Income Tax",
      value: niit,
      breakdown: [["MAGI", magi], ["Net Investment Income", netInvestmentIncome]]
    },
    {
      label: "Additional Medicare Tax",
      value: addlMedicare,
      breakdown: [["Medicare Wages", medicareWages], ["Threshold", ADDL_MEDICARE_THRESHOLD[status]]]
    },
    { label: "Total Federal Tax", value: totalFederalTax, breakdown: null, highlight: true },
    { label: "Social Security + Medicare", value: payrollTax, breakdown: null },
    ...(ca ? [
      {
        label: "California Tax",
        value: ca.regularTax + ca.additionalAMT,
        breakdown: [["CA taxable income", ca.taxable], ["Regular CA tax", ca.regularTax], ["CA AMT (7%)", ca.additionalAMT]]
      },
      { label: "CA SDI", value: ca.sdi, breakdown: null }
    ] : []),
    {
      label: "Total Tax",
      value: totalTax,
      breakdown: [["Federal", totalFederalTax], ["Social Security + Medicare", payrollTax], ["California + SDI", caTotal]],
      highlight: true
    }
  ];

  $("results").innerHTML =
    (isoLimitWarning
      ? `<div class="warning">
          ⚠️ ISO exercise value is above $100,000. The $100,000 ISO limitation
          should be reviewed separately; this calculator does not automatically
          reclassify excess options as NSOs. Lower the number of shares!
         </div>`
      : "") +
    (amtTriggeredWarning
      ? `<div class="warning">
          ⚠️ This scenario triggers ${money(additionalAMT)} of additional AMT.
          Reduce ISO shares exercised to stay under the AMT threshold.
         </div>`
      : "") +
    (saltCapped
      ? `<div class="warning">
          ⚠️ Your SALT deduction was capped at ${money(saltCap)} based on your MAGI
          (entered: ${money(rawSaltDeduction)}).
         </div>`
      : "") +
    summaryRows.map(r => `
      <div class="result-row ${r.highlight ? "highlight" : ""} ${r.breakdown ? "has-tooltip" : ""}">
        <span>${r.label}</span><strong>${money(r.value)}</strong>
        ${r.breakdown ? `
          <div class="tooltip">
            ${r.breakdown.map(([k,v]) => `<div class="tooltip-row"><span>${k}</span><span>${money(v)}</span></div>`).join("")}
          </div>` : ""}
      </div>
    `).join("");

  $("cashResults").innerHTML = [
    ["ISO Exercise Cost", isoCost],
    ["Additional AMT", additionalAMT],
    ["Total Cash Required", isoCost + additionalAMT]
  ].map(([k,v]) =>
    `<div class="result-row ${k==="Total Cash Required" ? "highlight":""}">
      <span>${k}</span><strong>${money(v)}</strong>
    </div>`
  ).join("");
}

$("addRsu").onclick = () => addGrant("rsus","rsu");
$("addIso").onclick = () => addGrant("isos","iso");
$("addNso").onclick = () => addGrant("nsos","nso");
$("calculate").onclick = calculate;


function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  $("themeToggle").textContent = theme === "dark" ? "☀️ Light mode" : "🌙 Dark mode";
  localStorage.setItem("theme", theme);
}

const savedTheme = localStorage.getItem("theme")
  || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

applyTheme(savedTheme);
$("themeToggle").onclick = () => {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
};
