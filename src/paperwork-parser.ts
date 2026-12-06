export interface ParsedLineItem {
  desc: string;
  loc: string;
  qty: string;
  unit: string;
  unitDesc: string;
  amount: string;
}

export interface ParsedClientDetails {
  company: string;
  attention: string;
  phone: string;
  email: string;
  location: string;
  project: string;
  service: string;
  date: string;
  qty: string;
  unit: string;
  amount: string;
  paymentMethod: string;
  paymentRef: string;
  certQty: string;
  lineItems: ParsedLineItem[];
  filledFields: string[];
}

const SERVICE_MATCHERS: Array<{ pattern: RegExp; project: string; short: string }> = [
  { pattern: /hazardous|chemical|toxic|corrosive|effluent/i, project: 'Compliant Hazardous Waste Hauling & Siphoning', short: 'Hazardous Waste Hauling' },
  { pattern: /grease\s*trap/i, project: 'Commercial Grease Trap Cleaning & Hauling', short: 'Grease Trap Cleaning' },
  { pattern: /declog|clog|barado|mainline|sewer|drain/i, project: 'Mainline Sewer & Pipeline Declogging Works', short: 'Declogging Works' },
  { pattern: /manual\s*(clean|vault|sludge)|sludge/i, project: 'Manual Septic Vault Cleaning & Sludge Removal', short: 'Manual Cleaning & Siphoning' },
  { pattern: /re-?pip|pipeline\s*repair|leak/i, project: 'Re-piping & Pipeline Repair Works', short: 'Re-piping / Pipeline Repair' },
  { pattern: /siphon|pozo\s*negro|septic/i, project: 'Septic Tank Siphoning & Pozo Negro Cleaning', short: 'Septic Tank Siphoning' },
];

const ADDRESS_KEYWORDS =
  /\b(brgy\.?|barangay|st\.?|street|ave\.?|avenue|rd\.?|road|blvd\.?|subd\.?|subdivision|village|phase|ph\.?\s*\d|blk\.?|block|lot|bldg\.?|building|tower|condo|technopark|industrial|city|manila|makati|taguig|bgc|pasig|pasay|paranaque|parañaque|quezon|mandaluyong|san\s*juan|muntinlupa|alabang|las\s*piñas|las\s*pinas|caloocan|marikina|valenzuela|cavite|bacoor|imus|dasmariñas|dasmarinas|general\s*trias|tagaytay|silang|carmona|laguna|biñan|binan|sta\.?\s*rosa|santa\s*rosa|cabuyao|calamba|san\s*pedro|batangas|lipa|tanauan|sto\.?\s*tomas|rizal|antipolo|cainta|taytay)\b/i;

const COMPANY_SUFFIXES =
  /\b(inc\.?|corp\.?|corporation|co\.?|ltd\.?|llc|company|enterprises?|trading|holdings|hotel|resort|restaurant|caf[eé]|kitchen|commissary|condominium|residences|mall|plaza|hospital|clinic|school|academy|factory|plant|manufacturing|logistics|warehouse|foods?|phils?\.?|philippines)\b/i;

function normalizeIsoDate(raw: string): string {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const mdy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (mdy) {
    const m = Number(mdy[1]);
    const d = Number(mdy[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${mdy[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2020 && parsed.getFullYear() <= 2100) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return '';
}

function parsePesoAmount(raw: string): string {
  const cleaned = raw.replace(/,/g, '').trim();
  const kMatch = cleaned.match(/(?:₱|php|p\.?)?\s*(\d+(?:\.\d+)?)\s*k\b/i);
  if (kMatch) {
    return String(Math.round(parseFloat(kMatch[1]) * 1000));
  }
  const numMatch = cleaned.match(/(?:₱|php|p\.?\s*)(\d+(?:\.\d{1,2})?)/i) || cleaned.match(/(\d+(?:\.\d{1,2})?)\s*(?:pesos?|php)\b/i);
  if (numMatch) {
    return String(parseFloat(numMatch[1]));
  }
  const bare = cleaned.match(/^(\d{3,9}(?:\.\d{1,2})?)$/);
  if (bare) {
    return String(parseFloat(bare[1]));
  }
  return '';
}

function normalizePaymentMethod(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes('bank') || s.includes('bdo') || s.includes('bpi') || s.includes('transfer') || s.includes('instapay') || s.includes('pesonet')) {
    return 'Bank Transfer';
  }
  if (s.includes('check') || s.includes('cheque')) {
    return 'Check';
  }
  if (s.includes('cash')) {
    return 'Cash';
  }
  if (s.includes('gcash') || s.includes('maya')) {
    return 'Other';
  }
  return '';
}

export function parseClientText(rawText: string): ParsedClientDetails {
  const result: ParsedClientDetails = {
    company: '',
    attention: '',
    phone: '',
    email: '',
    location: '',
    project: '',
    service: '',
    date: '',
    qty: '',
    unit: '',
    amount: '',
    paymentMethod: '',
    paymentRef: '',
    certQty: '',
    lineItems: [],
    filledFields: [],
  };

  const text = String(rawText || '').trim();
  if (!text) return result;

  // 1. Expand tab-separated or pipe-separated rows into virtual labeled or ordered fields
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const unlabeledLines: string[] = [];

  // Check if pasted from a 2-column spreadsheet table (Label \t Value) or single-row table
  if (rawLines.length >= 2 && rawLines.every((l) => l.includes('\t')) && rawLines.every((l) => l.split('\t').length === 2)) {
    rawLines.forEach((line, idx) => {
      const [k, v] = line.split('\t');
      rawLines[idx] = `${k.trim()}: ${v.trim()}`;
    });
  } else if (rawLines.length === 1 && rawLines[0].includes('\t')) {
    const cols = rawLines[0].split('\t').map((c) => c.trim()).filter(Boolean);
    cols.forEach((c) => unlabeledLines.push(c));
  } else if (rawLines.length === 2 && rawLines[0].includes('\t') && rawLines[1].includes('\t')) {
    const headers = rawLines[0].split('\t').map((h) => h.trim());
    const values = rawLines[1].split('\t').map((v) => v.trim());
    rawLines.length = 0;
    headers.forEach((h, i) => {
      if (values[i]) rawLines.push(`${h}: ${values[i]}`);
    });
  }

  // 2. Parse labeled key: value lines
  const labelPatterns: Array<{ key: keyof ParsedClientDetails; regex: RegExp }> = [
    { key: 'company', regex: /^(?:company(?:\s*name)?|client(?:\s*name)?|business(?:\s*name)?|establishment|account|bill\s*to)\s*[:=\-]\s*(.+)$/i },
    { key: 'attention', regex: /^(?:attention|attn\.?|contact\s*person|rep(?:resentative)?|name|poc|client\s*rep|customer)\s*[:=\-]\s*(.+)$/i },
    { key: 'phone', regex: /^(?:phone|mobile|cell|contact(?:\s*no\.?|\s*number)?|tel(?:ephone)?|viber|whatsapp|cp)\s*[:=\-]\s*(.+)$/i },
    { key: 'email', regex: /^(?:email|e-?mail(?:\s*address)?)\s*[:=\-]\s*(.+)$/i },
    { key: 'location', regex: /^(?:location|address|site(?:\s*address)?|area|branch|property\s*address)\s*[:=\-]\s*(.+)$/i },
    { key: 'project', regex: /^(?:project|re|subject|scope(?:\s*of\s*work)?|work|description)\s*[:=\-]\s*(.+)$/i },
    { key: 'service', regex: /^(?:service(?:\s*type)?|job(?:\s*type)?|concern)\s*[:=\-]\s*(.+)$/i },
    { key: 'date', regex: /^(?:date|service\s*date|schedule(?:\s*date)?|target\s*date)\s*[:=\-]\s*(.+)$/i },
    { key: 'qty', regex: /^(?:qty|quantity|volume|cubic\s*meters?|cu\.?\s*m|loads?|truckloads?|size)\s*[:=\-]\s*(.+)$/i },
    { key: 'amount', regex: /^(?:amount|price|rate|total|quoted|quote|fee|cost|budget|payment\s*amount)\s*[:=\-]\s*(.+)$/i },
    { key: 'paymentMethod', regex: /^(?:payment\s*method|mode\s*of\s*payment|mop|paid\s*via)\s*[:=\-]\s*(.+)$/i },
    { key: 'paymentRef', regex: /^(?:ref(?:erence)?(?:\s*no\.?)?|check\s*no\.?|po\s*no\.?|qtn\s*ref)\s*[:=\-]\s*(.+)$/i },
  ];

  const sourceLines = unlabeledLines.length ? [] : rawLines;

  for (const line of sourceLines) {
    // Strip leading emojis/bullets
    const cleanLine = line.replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF•\-*▪▸►]+\s*/u, '').trim();
    let matched = false;
    for (const lp of labelPatterns) {
      const m = cleanLine.match(lp.regex);
      if (m && m[1]) {
        const val = m[1].trim();
        if (lp.key === 'date') {
          const iso = normalizeIsoDate(val);
          if (iso) result.date = iso;
        } else if (lp.key === 'amount') {
          const amt = parsePesoAmount(val);
          if (amt) result.amount = amt;
        } else if (lp.key === 'paymentMethod') {
          const pm = normalizePaymentMethod(val);
          if (pm) result.paymentMethod = pm;
        } else if (lp.key === 'qty') {
          const qm = val.match(/(\d+(?:\.\d+)?)\s*(cu\.?\s*m|cubic\s*meters?|cbm|loads?|truckloads?|lots?|units?|traps?)?/i);
          if (qm) {
            result.qty = qm[1];
            if (qm[2]) result.unit = qm[2].trim();
            if (/cu\.?\s*m|cubic|cbm/i.test(val)) {
              result.certQty = `${qm[1]} cubic meter`;
            }
          }
        } else if (typeof result[lp.key] === 'string' && !result[lp.key]) {
          (result as unknown as Record<string, string>)[lp.key] = val;
        }
        matched = true;
        break;
      }
    }
    if (!matched) {
      unlabeledLines.push(cleanLine);
    }
  }

  // 3. Extract inline phone, email, amount, date, cubic meter volume from full text if still missing
  if (!result.phone) {
    const phMatch = text.match(/(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/);
    if (phMatch) result.phone = phMatch[0].replace(/\s+/g, '-');
  }
  if (!result.email) {
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) result.email = emailMatch[0].toLowerCase();
  }
  if (!result.amount) {
    const amt = parsePesoAmount(text);
    if (amt) result.amount = amt;
  }
  if (!result.qty) {
    const volMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(cu\.?\s*m|cubic\s*meters?|cbm|truckloads?|loads?|lots?)\b/i);
    if (volMatch) {
      result.qty = volMatch[1];
      result.unit = volMatch[2].toLowerCase().startsWith('c') ? 'cu.m' : volMatch[2];
      if (/cu\.?\s*m|cubic|cbm/i.test(volMatch[2])) {
        result.certQty = `${volMatch[1]} cubic meter`;
      }
    }
  }
  if (!result.date) {
    const dateMatch =
      text.match(/\b(\d{4}-\d{2}-\d{2})\b/) ||
      text.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/) ||
      text.match(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})\b/i);
    if (dateMatch) {
      const iso = normalizeIsoDate(dateMatch[1]);
      if (iso) result.date = iso;
    }
  }
  if (!result.paymentMethod) {
    const pm = normalizePaymentMethod(text);
    if (pm) result.paymentMethod = pm;
  }

  // 4. Heuristic extraction on remaining unlabeled lines (Company, Attention, Location, Service)
  for (const line of unlabeledLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Skip lines that are purely phone/email/amount
    if (/^(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}$/.test(trimmed)) continue;
    if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed)) continue;
    if (/^(?:₱|php)?\s*[\d,]+(?:\.\d{1,2})?\s*(?:pesos?)?$/i.test(trimmed)) continue;

    if (!result.location && ADDRESS_KEYWORDS.test(trimmed)) {
      result.location = trimmed;
      continue;
    }
    if (!result.company && COMPANY_SUFFIXES.test(trimmed)) {
      result.company = trimmed;
      continue;
    }
    if (!result.attention && /^(?:mr\.?|ms\.?|mrs\.?|ma'?am|sir|engr\.?|arch\.?|dr\.?|atty\.?)\s+/i.test(trimmed)) {
      result.attention = trimmed;
      continue;
    }
  }

  // Fallback for first short unlabeled line -> company/attention
  for (const line of unlabeledLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed === result.location || trimmed === result.company || trimmed === result.attention) continue;
    if (trimmed.length >= 3 && trimmed.length <= 80 && !/\d{7,}/.test(trimmed) && !trimmed.includes('@')) {
      const looksLikeService = SERVICE_MATCHERS.some((sm) => sm.pattern.test(trimmed));
      if (looksLikeService) {
        if (!result.service) result.service = trimmed;
        continue;
      }
      if (!result.company) {
        result.company = trimmed;
      } else if (!result.attention) {
        result.attention = trimmed;
      }
    }
  }

  // 5. Match service/project keywords if not explicitly labeled
  if (!result.project || !result.service) {
    const matchedServices = SERVICE_MATCHERS.filter((sm) => sm.pattern.test(text));
    if (matchedServices.length > 0) {
      if (!result.service) {
        result.service = matchedServices.map((m) => m.short).join(' & ');
      }
      if (!result.project) {
        result.project = matchedServices.length === 1
          ? matchedServices[0].project
          : `${matchedServices.map((m) => m.short).join(', ')} Works`;
      }
    }
  }

  // Cross-fill company & attention gracefully when only one is given
  if (result.company && !result.attention) {
    result.attention = result.company;
  } else if (result.attention && !result.company) {
    result.company = result.attention;
  }

  if (result.service && !result.project) {
    result.project = result.service;
  } else if (result.project && !result.service) {
    result.service = result.project;
  }

  // Build quotation line item if service or amount is detected
  if (result.service || result.amount) {
    result.lineItems.push({
      desc: result.service || result.project || 'Septic Tank Siphoning & Plumbing Works',
      loc: result.location ? result.location.slice(0, 80) : 'Main Site / Tank',
      qty: result.qty || '1',
      unit: result.unit || 'lot',
      unitDesc: result.certQty || '-',
      amount: result.amount || '0',
    });
  }

  // Build detected field summary list
  if (result.company) result.filledFields.push('Company / Client');
  if (result.attention) result.filledFields.push('Attention');
  if (result.location) result.filledFields.push('Location');
  if (result.project || result.service) result.filledFields.push('Project / Service');
  if (result.phone) result.filledFields.push('Phone');
  if (result.date) result.filledFields.push('Date');
  if (result.qty) result.filledFields.push('Quantity');
  if (result.amount) result.filledFields.push('Amount');
  if (result.paymentMethod) result.filledFields.push('Payment Method');

  return result;
}
