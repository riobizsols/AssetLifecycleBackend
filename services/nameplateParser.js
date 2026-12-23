/**
 * Parse OCR text from a nameplate / sticker into draft asset fields.
 * Values are candidates only. The user must confirm before save.
 */

function clean(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^[:#\-\s]+/, '')
    .trim();
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && match[1]) return clean(match[1]);
  }
  return null;
}

function parseNameplateText(rawText) {
  const text = String(rawText || '');
  const compact = text.replace(/\r/g, '\n');

  const serial_number = firstMatch(compact, [
    /(?:serial(?:\s*(?:no|number|#))?|s\/n|sn)\s*[:#-]?\s*([A-Z0-9][A-Z0-9._\/-]{2,40})/i,
  ]);
  const model = firstMatch(compact, [
    /(?:model(?:\s*(?:no|number|#))?|type)\s*[:#-]?\s*([A-Z0-9][A-Z0-9._\/ -]{1,40})/i,
  ]);
  const brand = firstMatch(compact, [
    /(?:make|brand|manufacturer|mfr|mfg)\s*[:#-]?\s*([A-Z][A-Z0-9 .,&-]{1,40})/i,
  ]);
  const voltage = firstMatch(compact, [
    /(?:voltage|volt|v(?:ac|dc)?)\s*[:#-]?\s*([0-9]{2,4}(?:\s*[-/]\s*[0-9]{2,4})?\s*V(?:AC|DC)?)/i,
    /\b([0-9]{2,4}\s*V(?:AC|DC)?)\b/i,
  ]);
  const power = firstMatch(compact, [
    /(?:power|rating|output)\s*[:#-]?\s*([0-9.]+\s*(?:kW|KW|W|HP|hp))/i,
    /\b([0-9.]+\s*(?:kW|KW|HP))\b/,
  ]);
  const frequency = firstMatch(compact, [
    /(?:frequency|freq)\s*[:#-]?\s*([0-9]{2}\s*Hz)/i,
    /\b([0-9]{2}\s*Hz)\b/i,
  ]);
  const year = firstMatch(compact, [
    /(?:year|mfg(?:\s*date)?|manufactured)\s*[:#-]?\s*((?:19|20)\d{2})/i,
  ]);

  const fields = {
    serial_number,
    model,
    brand,
    voltage,
    power,
    frequency,
    year,
  };

  const filled = Object.entries(fields)
    .filter(([, value]) => value)
    .map(([key, value]) => ({ key, value }));

  return {
    raw_text: compact.trim(),
    fields,
    filled,
    needs_confirm: true,
  };
}

module.exports = { parseNameplateText };
