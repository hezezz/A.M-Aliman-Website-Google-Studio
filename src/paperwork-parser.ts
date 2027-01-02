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
  dimensions: string;
  amount: string;
  paymentMethod: string;
  paymentRef: string;
  certQty: string;
  lineItems: ParsedLineItem[];
  filledFields: string[];
}

export type SingleFieldPasteResult =
  | { mode: 'multi'; parsed: ParsedClientDetails }
  | { mode: 'single'; value: string; cleaned: boolean };

const SERVICE_MATCHERS: Array<{ pattern: RegExp; project: string; short: string }> = [
  { pattern: /hazardous|chemical|toxic|corrosive|effluent/i, project: 'Compliant Hazardous Waste Hauling & Siphoning', short: 'Hazardous Waste Hauling' },
  { pattern: /grease\s*trap/i, project: 'Commercial Grease Trap Cleaning & Hauling', short: 'Grease Trap Cleaning' },
  { pattern: /declog|clog|barado|mainline|sewer|drain/i, project: 'Mainline Sewer & Pipeline Declogging Works', short: 'Declogging Works' },
  { pattern: /manual\s*(clean|vault|sludge)|sludge/i, project: 'Manual Septic Vault Cleaning & Sludge Removal', short: 'Manual Cleaning & Siphoning' },
  { pattern: /re-?pip|pipeline\s*repair|leak/i, project: 'Re-piping & Pipeline Repair Works', short: 'Re-piping / Pipeline Repair' },
  { pattern: /siphon|pozo\s*negro|septic|malabanan/i, project: 'Septic Tank Siphoning & Pozo Negro Cleaning', short: 'Septic Tank Siphoning' },
];

const ADDRESS_KEYWORDS =
  /\b(brgy\.?|barangay|st\.?|street|ave\.?|avenue|rd\.?|road|blvd\.?|subd\.?|subdivision|village|phase|ph\.?\s*\d|blk\.?|block|lot|bldg\.?|building|tower|condo|technopark|industrial|city|manila|makati|taguig|bgc|pasig|pasay|paranaque|parañaque|quezon|mandaluyong|san\s*juan|muntinlupa|alabang|las\s*piñas|las\s*pinas|caloocan|marikina|valenzuela|cavite|bacoor|imus|dasmariñas|dasmarinas|general\s*trias|tagaytay|silang|carmona|laguna|biñan|binan|sta\.?\s*rosa|santa\s*rosa|cabuyao|calamba|san\s*pedro|batangas|lipa|tanauan|sto\.?\s*tomas|rizal|antipolo|cainta|taytay)\b/i;

const COMPANY_SUFFIXES =
  /\b(inc\.?|corp\.?|corporation|co\.?|ltd\.?|llc|company|enterprises?|trading|holdings|hotel|resort|restaurant|caf[eé]|kitchen|commissary|condominium|residences|mall|plaza|hospital|clinic|school|academy|factory|plant|manufacturing|logistics|warehouse|foods?|phils?\.?|philippines)\b/i;

const PURE_CHAT_FILLER_LINE =
  /^(?:good\s*(?:morning|afternoon|evening|day)|hi+|hello+|hey|kumusta|magandang\s*(?:umaga|hapon|gabi|araw)|pa-?quote(?:\s*po)?(?:\s*kami)?|pa-?quotation(?:\s*po)?(?:\s*kami)?|pa-?schedule(?:\s*po)?(?:\s*kami)?|pa-?book(?:\s*po)?(?:\s*kami)?|pa-?assist(?:\s*po)?|hingi\s*(?:po\s*)?(?:ng\s*)?(?:quote|quotation)|need\s*(?:po\s*)?(?:ng\s*)?(?:quote|quotation|siphoning|service)|please\s*(?:send|quote|assist).*|pls\s*(?:quote|assist).*|thank\s*you|thanks|ty|tysm|salamat|maraming\s*salamat|god\s*bless|po|sir|ma'?am|boss|kuya|ate|details\s*(?:below|po)?|here\s*(?:is|are)\s*(?:our|my|the)\s*details|ito\s*po(?:\s*yung)?\s*details)[\s,!.:;?]*$/i;

const LEADING_CHAT_PREFIX =
  /^(?:(?:good\s*(?:morning|afternoon|evening|day)|magandang\s*(?:umaga|hapon|gabi|araw)|hi+|hello+|hey|please|pls|pa-?quote(?:\s*po)?(?:\s*kami)?|pa-?quotation(?:\s*po)?(?:\s*kami)?|pa-?schedule(?:\s*po)?(?:\s*kami)?|pa-?book(?:\s*po)?(?:\s*kami)?)\b[\s,!.:;-]*)+(?:(?:po|sir|ma'?am|sir\/ma'?am|ma'?am\/sir|boss|kuya|ate|kami)\b[\s,!.:;-]*)*/i;

const TRAILING_CHAT_SUFFIX =
  /[\s,;!-]*(?:thank\s*you(?:\s*(?:so\s*much|po|sir|ma'?am))?|thanks(?:\s*po)?|tysm|maraming\s*salamat(?:\s*po)?|salamat(?:\s*po)?|god\s*bless(?:\s*po)?|po)[\s.!]*$/i;

const GENERIC_LABEL_PREFIX =
  /^(?:company(?:\s*name)?|client(?:\s*name)?|business(?:\s*name)?|establishment|account|bill\s*to|kliyente|pangalan(?:\s*ng\s*(?:kliyente|kompanya))?|attention|attn\.?|contact\s*person|rep(?:resentative)?|full\s*name|name|poc|client\s*rep|customer(?:\s*name)?|phone|mobile|cell|contact(?:\s*no\.?|\s*number)?|tel(?:ephone)?|viber|whatsapp|cp|numero|email|e-?mail(?:\s*address)?|location|address|site(?:\s*address)?|area|branch|property\s*address|lokasyon|tirahan|project|re|subject|scope(?:\s*of\s*work)?|work|description|service(?:\s*type)?|job(?:\s*type)?|concern|serbisyo|date|service\s*date|schedule(?:\s*date)?|target\s*date|petsa|qty|quantity|total\s*quantity|volume|cubic\s*meters?|cu\.?\s*m|loads?|truckloads?|size|sukat|dimensions?|tank\s*size|amount(?:\s*received)?|price|rate|total(?:\s*quoted)?|quoted|quote|fee|cost|budget|payment\s*amount|presyo|halaga|bayad|payment\s*method|mode\s*of\s*payment|mop|paid\s*via|ref(?:erence)?(?:\s*no\.?)?|check\s*no\.?|po\s*no\.?|qtn\s*ref|ticket(?:\s*#|\s*no\.?)?)\s*[:=\-]\s*/i;

const INLINE_LABEL_BOUNDARY =
  /(?:^|\s*[\n|;]+\s*|,\s+)(?=(?:company(?:\s*name)?|client(?:\s*name)?|business(?:\s*name)?|kliyente|pangalan|attention|attn\.?|contact\s*person|rep(?:resentative)?|full\s*name|name|customer|phone|mobile|contact(?:\s*no\.?|\s*number)?|tel|viber|whatsapp|cp|email|e-?mail|location|address|site(?:\s*address)?|lokasyon|tirahan|project|re|subject|service(?:\s*type)?|serbisyo|date|service\s*date|schedule|petsa|qty|quantity|volume|size|sukat|dimensions?|tank\s*size|amount|price|rate|total|quoted|quote|presyo|halaga|payment\s*method|mop|paid\s*via|ref(?:erence)?(?:\s*no\.?)?|check\s*no\.?|po\s*no\.?)\s*[:=])/gi;

const DIMENSION_REGEX =
  /(?:[wWlLhHdD]\s*[-:=]?\s*)?(\d+(?:\.\d+)?)\s*(?:m|meters?|ft)?\s*[x×*]\s*(?:[wWlLhHdD]\s*[-:=]?\s*)?(\d+(?:\.\d+)?)\s*(?:m|meters?|ft)?(?:\s*[x×*]\s*(?:[wWlLhHdD]\s*[-:=]?\s*)?(\d+(?:\.\d+)?)\s*(?:m|meters?|ft)?(?:\s*deep)?)?/i;

function stripLeadingDecoration(raw: string): string {
  return String(raw || '')
    .replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF•\-*▪▸►✅✔️📌📍📞📱📧💰🗓️📅]+\s*/gu, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, '')
    .trim();
}

export function stripChatNoise(raw: string): string {
  let s = stripLeadingDecoration(raw);
  s = s.replace(LEADING_CHAT_PREFIX, '').trim();
  s = s.replace(TRAILING_CHAT_SUFFIX, '').trim();
  return s.replace(/\s{2,}/g, ' ').trim();
}

export function normalizeIsoDate(raw: string): string {
  const s = stripChatNoise(raw).replace(GENERIC_LABEL_PREFIX, '').trim();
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

export function parsePesoAmount(raw: string): string {
  const cleaned = raw.replace(/,/g, '').trim();
  const kMatch = cleaned.match(/(?:₱|php|p\.?)?\s*(\d+(?:\.\d+)?)\s*k\b/i);
  if (kMatch) {
    return String(Math.round(parseFloat(kMatch[1]) * 1000));
  }
  const numMatch =
    cleaned.match(/(?:₱|php|p\.?\s*)(\d+(?:\.\d{1,2})?)/i) ||
    cleaned.match(/(\d+(?:\.\d{1,2})?)\s*(?:pesos?|php)\b/i);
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

function extractDimensionInfo(raw: string): { text: string; cubicMeters: string } {
  const m = raw.match(DIMENSION_REGEX);
  if (!m) return { text: '', cubicMeters: '' };
  const matchedText = m[0].replace(/\s+/g, ' ').trim();
  const a = parseFloat(m[1]);
  const b = parseFloat(m[2]);
  const c = m[3] ? parseFloat(m[3]) : NaN;
  if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && !/\bft\b/i.test(matchedText)) {
    const vol = Math.round(a * b * c * 10) / 10;
    if (vol > 0 && vol < 5000) {
      return { text: matchedText, cubicMeters: String(vol) };
    }
  }
  return { text: matchedText, cubicMeters: '' };
}

function expandIntoLines(text: string): string[] {
  const initialLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Check if pasted from a 2-column spreadsheet table (Label \t Value)
  if (initialLines.length >= 2 && initialLines.every((l) => l.includes('\t')) && initialLines.every((l) => l.split('\t').length === 2)) {
    return initialLines.map((line) => {
      const [k, v] = line.split('\t');
      return `${k.trim()}: ${v.trim()}`;
    });
  }

  // Check 2-row spreadsheet header + value row
  if (initialLines.length === 2 && initialLines[0].includes('\t') && initialLines[1].includes('\t')) {
    const headers = initialLines[0].split('\t').map((h) => h.trim());
    const values = initialLines[1].split('\t').map((v) => v.trim());
    const out: string[] = [];
    headers.forEach((h, i) => {
      if (values[i]) out.push(`${h}: ${values[i]}`);
    });
    return out;
  }

  // Expand single lines that pack multiple labeled fields separated by |, ;, or ", Label:"
  const expanded: string[] = [];
  for (const line of initialLines) {
    const labelHits = line.match(INLINE_LABEL_BOUNDARY);
    if (labelHits && labelHits.length >= 2) {
      const segments = line
        .split(INLINE_LABEL_BOUNDARY)
        .map((seg) => seg.replace(/^[\s|,;]+/, '').trim())
        .filter(Boolean);
      expanded.push(...segments);
    } else {
      expanded.push(line);
    }
  }
  return expanded;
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
    dimensions: '',
    amount: '',
    paymentMethod: '',
    paymentRef: '',
    certQty: '',
    lineItems: [],
    filledFields: [],
  };

  const text = String(rawText || '').trim();
  if (!text) return result;

  const unlabeledLines: string[] = [];
  const initialLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Single tab-separated row without headers -> treat each column as an unlabeled candidate
  let sourceLines: string[] = [];
  if (initialLines.length === 1 && initialLines[0].includes('\t')) {
    initialLines[0]
      .split('\t')
      .map((c) => c.trim())
      .filter(Boolean)
      .forEach((c) => unlabeledLines.push(c));
  } else {
    sourceLines = expandIntoLines(text);
  }

  // 2. Parse labeled key: value lines (English + Taglish)
  const labelPatterns: Array<{ key: keyof ParsedClientDetails; regex: RegExp }> = [
    { key: 'company', regex: /^(?:company(?:\s*name)?|client(?:\s*name)?|business(?:\s*name)?|establishment|account|bill\s*to|kliyente|pangalan\s*ng\s*kompanya)\s*[:=\-]\s*(.+)$/i },
    { key: 'attention', regex: /^(?:attention|attn\.?|contact\s*person|rep(?:resentative)?|full\s*name|name|poc|client\s*rep|customer(?:\s*name)?|pangalan)\s*[:=\-]\s*(.+)$/i },
    { key: 'phone', regex: /^(?:phone|mobile|cell|contact(?:\s*no\.?|\s*number)?|tel(?:ephone)?|viber|whatsapp|cp|numero)\s*[:=\-]\s*(.+)$/i },
    { key: 'email', regex: /^(?:email|e-?mail(?:\s*address)?)\s*[:=\-]\s*(.+)$/i },
    { key: 'location', regex: /^(?:location|address|site(?:\s*address)?|area|branch|property\s*address|lokasyon|tirahan)\s*[:=\-]\s*(.+)$/i },
    { key: 'project', regex: /^(?:project|re|subject|scope(?:\s*of\s*work)?|work|description)\s*[:=\-]\s*(.+)$/i },
    { key: 'service', regex: /^(?:service(?:\s*type)?|job(?:\s*type)?|concern|serbisyo)\s*[:=\-]\s*(.+)$/i },
    { key: 'date', regex: /^(?:date|service\s*date|schedule(?:\s*date)?|target\s*date|petsa)\s*[:=\-]\s*(.+)$/i },
    { key: 'dimensions', regex: /^(?:dimensions?|tank\s*size|sukat|depth|measurement)\s*[:=\-]\s*(.+)$/i },
    { key: 'qty', regex: /^(?:qty|quantity|total\s*quantity|volume|cubic\s*meters?|cu\.?\s*m|loads?|truckloads?|size)\s*[:=\-]\s*(.+)$/i },
    { key: 'amount', regex: /^(?:amount(?:\s*received)?|price|rate|total(?:\s*quoted)?|quoted|quote|fee|cost|budget|payment\s*amount|presyo|halaga|bayad)\s*[:=\-]\s*(.+)$/i },
    { key: 'paymentMethod', regex: /^(?:payment\s*method|mode\s*of\s*payment|mop|paid\s*via)\s*[:=\-]\s*(.+)$/i },
    { key: 'paymentRef', regex: /^(?:ref(?:erence)?(?:\s*no\.?)?|check\s*no\.?|po\s*no\.?|qtn\s*ref|ticket(?:\s*#|\s*no\.?)?)\s*[:=\-]\s*(.+)$/i },
  ];

  for (const line of sourceLines) {
    const cleanLine = stripLeadingDecoration(line);
    if (!cleanLine || PURE_CHAT_FILLER_LINE.test(cleanLine)) continue;

    let matched = false;
    for (const lp of labelPatterns) {
      const m = cleanLine.match(lp.regex);
      if (m && m[1]) {
        const val = stripChatNoise(m[1]);
        if (!val) {
          matched = true;
          break;
        }
        if (lp.key === 'date') {
          const iso = normalizeIsoDate(val);
          if (iso) result.date = iso;
        } else if (lp.key === 'amount') {
          const amt = parsePesoAmount(val);
          if (amt) result.amount = amt;
        } else if (lp.key === 'paymentMethod') {
          const pm = normalizePaymentMethod(val);
          if (pm) result.paymentMethod = pm;
        } else if (lp.key === 'dimensions') {
          result.dimensions = val;
          const dim = extractDimensionInfo(val);
          if (dim.cubicMeters && !result.certQty) {
            result.certQty = `${dim.cubicMeters} cubic meter`;
          }
        } else if (lp.key === 'qty') {
          const dim = extractDimensionInfo(val);
          if (dim.text) {
            result.dimensions = val;
            if (dim.cubicMeters && !result.certQty) {
              result.certQty = `${dim.cubicMeters} cubic meter`;
            }
          } else {
            const qm = val.match(/(\d+(?:\.\d+)?)\s*(cu\.?\s*m|cubic\s*meters?|cbm|loads?|truckloads?|lots?|units?|traps?)?/i);
            if (qm) {
              result.qty = qm[1];
              if (qm[2]) result.unit = qm[2].trim();
              if (/cu\.?\s*m|cubic|cbm/i.test(val)) {
                result.certQty = `${qm[1]} cubic meter`;
              }
            }
          }
        } else if (lp.key === 'phone') {
          const ph = val.match(/(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/);
          result.phone = ph ? ph[0].replace(/\s+/g, '-') : val;
        } else if (lp.key === 'email') {
          const em = val.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
          result.email = em ? em[0].toLowerCase() : val.toLowerCase();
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

  // 3. Extract inline phone, email, dimensions, amount, date, cubic meter volume if still missing
  if (!result.phone) {
    const phMatch = text.match(/(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/);
    if (phMatch) result.phone = phMatch[0].replace(/\s+/g, '-');
  }
  if (!result.email) {
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) result.email = emailMatch[0].toLowerCase();
  }
  if (!result.dimensions) {
    const dim = extractDimensionInfo(text);
    if (dim.text) {
      result.dimensions = dim.text;
      if (dim.cubicMeters && !result.certQty) {
        result.certQty = `${dim.cubicMeters} cubic meter`;
      }
    }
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
    const trimmed = stripChatNoise(line);
    if (!trimmed || PURE_CHAT_FILLER_LINE.test(trimmed)) continue;
    if (/^(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}$/.test(trimmed)) continue;
    if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed)) continue;
    if (/^(?:₱|php)?\s*[\d,]+(?:\.\d{1,2})?\s*(?:pesos?)?$/i.test(trimmed)) continue;
    if (result.dimensions && trimmed.toLowerCase() === result.dimensions.toLowerCase()) continue;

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
    const trimmed = stripChatNoise(line);
    if (!trimmed || PURE_CHAT_FILLER_LINE.test(trimmed)) continue;
    if (trimmed === result.location || trimmed === result.company || trimmed === result.attention) continue;
    if (result.dimensions && trimmed.toLowerCase() === result.dimensions.toLowerCase()) continue;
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

  // Build quotation line item if service, dimensions, or amount is detected
  if (result.service || result.amount || result.dimensions) {
    result.lineItems.push({
      desc: result.service || result.project || 'Septic Tank Siphoning & Plumbing Works',
      loc: result.location ? result.location.slice(0, 80) : 'Main Site / Tank',
      qty: result.qty || '1',
      unit: result.unit || 'lot',
      unitDesc: result.dimensions || result.certQty || '-',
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
  if (result.dimensions) result.filledFields.push('Dimensions');
  if (result.qty) result.filledFields.push('Quantity');
  if (result.amount) result.filledFields.push('Amount');
  if (result.paymentMethod) result.filledFields.push('Payment Method');

  return result;
}

/**
 * Smart auto-filter when pasting directly into any individual input box.
 * - If the pasted text contains 2+ distinct client fields (e.g. a Messenger block),
 *   returns { mode: 'multi', parsed } so all matching paperwork boxes auto-fill at once.
 * - Otherwise strips unrelated labels ("Name:", "Location:", "Amount:") and chat noise
 *   ("Good morning po", "Thank you") so only the clean value for that box is inserted.
 */
export function cleanSingleFieldPaste(fieldId: string, rawText: string, allowMultiFill = true): SingleFieldPasteResult {
  const raw = String(rawText || '').trim();
  if (!raw) return { mode: 'single', value: '', cleaned: false };

  // Detect multi-field paste (2+ lines or 2+ labeled key:value pairs)
  if (allowMultiFill) {
    const nonEmptyLines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const labelHits = raw.match(INLINE_LABEL_BOUNDARY);
    const looksMulti = nonEmptyLines.length >= 2 || (labelHits !== null && labelHits.length >= 2);
    if (looksMulti) {
      const parsed = parseClientText(raw);
      // Count truly distinct fields (ignore company/attention mirror counted as 2)
      const distinctCount = [
        parsed.company || parsed.attention,
        parsed.location,
        parsed.project || parsed.service,
        parsed.date,
        parsed.amount,
        parsed.qty || parsed.dimensions,
        parsed.phone,
        parsed.email,
        parsed.paymentMethod,
      ].filter(Boolean).length;
      if (distinctCount >= 2) {
        return { mode: 'multi', parsed };
      }
    }
  }

  let val = stripChatNoise(raw);
  const hadLabel = GENERIC_LABEL_PREFIX.test(val);
  val = val.replace(GENERIC_LABEL_PREFIX, '').trim();

  // Field-specific cleanup so unrelated words are filtered out
  if (fieldId === 'bwDate' || fieldId === 'bwCertDate' || fieldId === 'mbDate') {
    const iso = normalizeIsoDate(val);
    if (iso) return { mode: 'single', value: iso, cleaned: iso !== raw };
  }

  if (fieldId === 'bwRecAmount' || fieldId === 'bwRecQuoted' || fieldId === 'qfield-amount') {
    const amt = parsePesoAmount(val);
    if (amt) return { mode: 'single', value: amt, cleaned: amt !== raw };
  }

  if (fieldId === 'mbPhone') {
    const ph = val.match(/(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/);
    if (ph) {
      const formatted = ph[0].replace(/\s+/g, '-');
      return { mode: 'single', value: formatted, cleaned: formatted !== raw };
    }
  }

  if (fieldId === 'mbEmail') {
    const em = val.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (em) return { mode: 'single', value: em[0].toLowerCase(), cleaned: em[0].toLowerCase() !== raw };
  }

  if (fieldId === 'bwCompany' || fieldId === 'bwAttention' || fieldId === 'bwRecRep' || fieldId === 'mbName') {
    // Strip trailing phone numbers or emails accidentally copied alongside the name
    val = val
      .replace(/(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/g, '')
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
      .replace(/[\s\-|/,:]+$/, '')
      .replace(/^[\s\-|/,:]+/, '')
      .trim();
  }

  if (fieldId === 'bwLocation' || fieldId === 'mbAddress') {
    val = val
      .replace(/(?:\+?63|0)9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/g, '')
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/[\s\-|/,]+$/, '')
      .trim();
  }

  if (fieldId === 'bwQuoteValidDays') {
    const days = val.match(/\d+/);
    if (days) val = days[0];
  }

  const finalVal = val || raw;
  return {
    mode: 'single',
    value: finalVal,
    cleaned: hadLabel || finalVal !== raw,
  };
}
