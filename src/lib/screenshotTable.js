function clusterPixels(positions) {
  const clusters = [];
  positions.forEach(position => {
    const last = clusters[clusters.length - 1];
    if (last && position <= last.end + 1) last.end = position;
    else clusters.push({ start: position, end: position });
  });
  return clusters.map(({ start, end }) => Math.round((start + end) / 2));
}

export function detectScreenshotGrid(canvas) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not inspect screenshot table boundaries.');
  const { data } = context.getImageData(0, 0, width, height);
  const isGridPixel = (x, y) => {
    const offset = (y * width + x) * 4;
    const max = Math.max(data[offset], data[offset + 1], data[offset + 2]);
    const min = Math.min(data[offset], data[offset + 1], data[offset + 2]);
    return max < 180 && max - min < 30;
  };
  const verticalPixels = [];
  const top = Math.round(height * 0.08);
  const bottom = Math.round(height * 0.92);
  for (let x = 0; x < width; x += 1) {
    let count = 0;
    for (let y = top; y < bottom; y += 1) {
      if (isGridPixel(x, y)) count += 1;
    }
    if (count / (bottom - top) > 0.75) verticalPixels.push(x);
  }
  const vertical = clusterPixels(verticalPixels).filter(x => x < width * 0.98);
  // This board has 15 columns; the comment column may end at the image edge.
  if (vertical.length !== 15 || vertical[0] > width * 0.02) return null;
  const horizontalPixels = [];
  const left = vertical[0] + 1;
  const right = vertical[14];
  for (let y = 0; y < height; y += 1) {
    let count = 0;
    for (let x = left; x < right; x += 1) {
      if (isGridPixel(x, y)) count += 1;
    }
    if (count / (right - left) > 0.8) horizontalPixels.push(y);
  }
  const horizontal = clusterPixels(horizontalPixels);
  if (horizontal.length < 4) return null;
  const gaps = horizontal.slice(1).map((y, index) => y - horizontal[index]);
  const rowHeight = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  const rows = horizontal.slice(1).flatMap((y, index) => {
    const previous = horizontal[index];
    return y - previous >= rowHeight * 0.8 && y - previous <= rowHeight * 1.2
      ? [{ top: previous, bottom: y }]
      : [];
  });
  return rows.length >= 2 ? { columns: [...vertical, width], rows } : null;
}

export async function recognizeScreenshotEquipment(worker, canvas) {
  const normalizeCode = text => {
    const raw = text.trim().toUpperCase().replace(/[\s.]/g, '');
    // The tiny colored cell confuses look-alike glyphs. "FV" (flatbed/stepdeck hazmat)
    // is read as "FZ"/"E" (V->Z, and the F dropped); map those back. V53 is a van.
    const code = { V53: 'V', FZ: 'FV', E: 'FV' }[raw] || raw;
    return { code: /^(VZ|VE|RE|VR|VT|VM|RZ|R|F|FV|FH|SD|VAN|V)$/.test(code) ? code : '', raw };
  };
  await worker.setParameters({
    tessedit_pageseg_mode: '8',
    // Include H so FH reads; F and V cover FV.
    tessedit_char_whitelist: 'VEZRFSADNMT53H'
  });
  const { data } = await worker.recognize(canvas);
  const reads = [data.text];
  const first = normalizeCode(data.text);
  if (first.code) return first.code;

  // Small colored glyphs can disappear during OCR even though they are legible.
  // Retry a high-contrast copy without guessing an equipment code.
  const monochrome = document.createElement('canvas');
  monochrome.width = canvas.width;
  monochrome.height = canvas.height;
  const context = monochrome.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not improve screenshot equipment contrast.');
  await worker.setParameters({ tessedit_pageseg_mode: '7' });
  for (const threshold of [180, 130]) {
    context.drawImage(canvas, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let offset = 0; offset < pixels.data.length; offset += 4) {
      const value = (pixels.data[offset] + pixels.data[offset + 1] + pixels.data[offset + 2]) / 3 < threshold ? 0 : 255;
      pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = value;
    }
    context.putImageData(pixels, 0, 0);
    const { data: retryData } = await worker.recognize(monochrome);
    reads.push(retryData.text);
    const retryCode = normalizeCode(retryData.text);
    if (retryCode.code) return retryCode.code;
  }
  // Nothing matched. Remember what OCR saw so the skip message can show it.
  recognizeScreenshotEquipment.lastRead = reads.map(text => String(text || '').trim()).filter(Boolean).join(' / ');
  return '';
}

// A load number read with one digit too many or too few ("22096422" for 2296422, Daniel 2026-12-11:
// that one row kept Para's whole list from removing old loads) is the account's load whose number is
// one digit away, when exactly one is. knownIds: the account's 7-digit load numbers.
export function fixReadLoadNumber(digits, knownIds = []) {
  const read = String(digits || '');
  if (/^\d{7}$/.test(read) || !/^\d{6,8}$/.test(read)) return read;
  const close = [...new Set(knownIds.map(String).filter(id => /^\d{7}$/.test(id)))].filter(id => {
    const [longer, shorter] = read.length > id.length ? [read, id] : [id, read];
    for (let at = 0; at < longer.length; at += 1) if (longer.slice(0, at) + longer.slice(at + 1) === shorter) return true;
    return false;
  });
  return close.length === 1 ? close[0] : read;
}

// A mostly read number that is far from every load of the account (3+ digits different): a new load,
// not one already here, so it cannot be a load that a removal would wrongly take off.
const digitDistance = (a, b) => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return previous[b.length];
};
export function isNewLoadNumber(digits, knownIds = []) {
  const read = String(digits || '');
  if (!/^\d{6,8}$/.test(read)) return false;
  return knownIds.map(String).filter(id => /^\d{7}$/.test(id)).every(id => digitDistance(read, id) >= 3);
}

// 🔎 Second reader (Daniel 2026-12-11: "When I import into P it's still missing some loads and it's not
// removing the old loads"). A row whose load number or equipment the picture reader cannot make out
// (#2296422 came out as "22096422" on every import, so the load never got in) is cut out of the
// picture and read a second way (the TMS server's AI reader, `rescue` below). Its answer is taken only
// when it agrees with what was read: a 7-digit number within two digits of the partial read, not on
// another row, and starting like the list's other numbers. Tested in screenshotTableFix.test.js.
const EQUIPMENT_CODE = /^(VZ|VE|RE|VR|VT|VM|RZ|R|F|FV|FH|SD|VAN|V)$/;
const rescuedEquipment = value => {
  const raw = String(value || '').toUpperCase().split(/[,;:/]/)[0].replace(/[^A-Z0-9]/g, '');
  const code = { V53: 'V' }[raw] || raw;
  return EQUIPMENT_CODE.test(code) ? code : '';
};
// What the cut-out rows are, in words, for the AI reader (api/_lib/readScreenshot.js).
export function rowStripInstructions(count) {
  return [
    `This picture is ${count} row${count === 1 ? '' : 's'} cut out of a load list, one under the other, top to bottom.`,
    'Each row shows two cells: first the equipment code (letters such as VZ, VE, RE, RZ, FV; when the code ends with dots, copy only the letters before the dots), then the order number (7 digits; white digits on a red background are an order number too).',
    `Return exactly ${count} load${count === 1 ? '' : 's'}, in the same order, top to bottom: loadId = the order number exactly as shown, equipment = the equipment code. Leave every other field empty.`,
    'If a number cannot be read with certainty, return an empty loadId for that row. Never guess a digit.'
  ].join(' ');
}
// -> { id, equipment } when the second reading can be trusted, else null.
// ocrDigits: what the picture reader made of the number; ocrEquipment: its equipment code ('' = none);
// answer: { loadId, equipment } from the second reader; takenIds: numbers of the other rows;
// prefix: how the list's other numbers start ("22"), '' when unknown.
export function acceptRescuedRow({ ocrDigits = '', ocrEquipment = '', answer = null, takenIds = new Set(), prefix = '' } = {}) {
  const equipment = (EQUIPMENT_CODE.test(ocrEquipment) ? ocrEquipment : '') || rescuedEquipment(answer?.equipment);
  if (!equipment) return null;
  const read = String(ocrDigits || '');
  // The number was read; only the equipment was missing.
  if (/^\d{7}$/.test(read)) return { id: read, equipment };
  const id = String(answer?.loadId || '').replace(/\D/g, '');
  if (!/^\d{7}$/.test(id) || takenIds.has(id)) return null;
  if (/^\d{5,9}$/.test(read) ? digitDistance(id, read) > 2 : Boolean(prefix) && !id.startsWith(prefix)) return null;
  return { id, equipment };
}
// How most of the numbers start (their first two digits), '' when there are too few to say.
export function commonNumberPrefix(ids) {
  const counts = new Map();
  [...ids].map(String).filter(id => /^\d{7}$/.test(id)).forEach(id => counts.set(id.slice(0, 2), (counts.get(id.slice(0, 2)) || 0) + 1));
  const [best] = [...counts].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= 3 ? best[0] : '';
}
// The equipment and order cells of one row, enlarged.
function cutRowStrip(canvas, grid, row) {
  const left = Math.max(0, grid.columns[0]);
  const width = grid.columns[2] - left;
  const height = row.bottom - row.top;
  const strip = document.createElement('canvas');
  strip.width = width * 2;
  strip.height = height * 2;
  const context = strip.getContext('2d');
  if (!context) throw new Error('Could not cut a screenshot row.');
  context.drawImage(canvas, left, row.top, width, height, 0, 0, strip.width, strip.height);
  return strip;
}
// The cut rows one under the other on a white sheet -> { data (base64), mediaType }.
function stackRowStrips(strips) {
  const gap = 24;
  const sheet = document.createElement('canvas');
  sheet.width = Math.max(...strips.map(strip => strip.width)) + gap * 2;
  sheet.height = strips.reduce((sum, strip) => sum + strip.height, 0) + gap * (strips.length + 1);
  const context = sheet.getContext('2d');
  if (!context) throw new Error('Could not prepare the rows for a second reading.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, sheet.width, sheet.height);
  let y = gap;
  strips.forEach(strip => { context.drawImage(strip, gap, y); y += strip.height + gap; });
  const url = sheet.toDataURL('image/png');
  return { data: url.slice(url.indexOf(',') + 1), mediaType: 'image/png' };
}

// rescue: async ({ data, mediaType, rows }) => [{ loadId, equipment }, ...] (one per row, in order),
// the second reader for rows this one cannot read; without it those rows are skipped as before.
export async function readScreenshotGrid(worker, canvas, grid, onProgress, sourceImage, { knownIds = [], rescue = null } = {}) {
  const lines = [];
  const skippedRows = [];
  const pending = [];
  const padding = 16;
  const nativeCanvas = document.createElement('canvas');
  nativeCanvas.width = sourceImage.width;
  nativeCanvas.height = sourceImage.height;
  const nativeContext = nativeCanvas.getContext('2d', { willReadFrequently: true });
  if (!nativeContext) throw new Error('Could not prepare the original screenshot.');
  nativeContext.drawImage(sourceImage, 0, 0);
  const scaleX = canvas.width / nativeCanvas.width;
  const scaleY = canvas.height / nativeCanvas.height;
  for (const [index, row] of grid.rows.entries()) {
    onProgress(`Reading load row ${index + 1} of ${grid.rows.length}...`);
    const inset = Math.max(1, Math.round(canvas.width / 1202));
    const top = row.top + inset;
    const height = row.bottom - row.top - inset * 2;
    const rowCanvas = document.createElement('canvas');
    rowCanvas.width = canvas.width + padding * 2;
    rowCanvas.height = height + padding * 2;
    const context = rowCanvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Could not prepare a screenshot load row.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, rowCanvas.width, rowCanvas.height);
    context.drawImage(canvas, 0, top, canvas.width, height, padding, padding, canvas.width, height);
    grid.columns.forEach(x => context.fillRect(padding + x - inset, padding, inset * 2 + 1, height));
    const orderLeft = grid.columns[1] + inset;
    const orderWidth = grid.columns[2] - grid.columns[1] - inset * 2;
    const pixels = context.getImageData(padding + orderLeft, padding, orderWidth, height);
    let redCount = 0;
    for (let offset = 0; offset < pixels.data.length; offset += 4) {
      if (pixels.data[offset] > 180 && pixels.data[offset + 1] < 100 && pixels.data[offset + 2] < 100) {
        redCount += 1;
      }
    }
    const highlighted = redCount > orderWidth * height * 0.2;
    if (highlighted) {
      for (let offset = 0; offset < pixels.data.length; offset += 4) {
        // Preserve antialiased digit edges while turning red backgrounds white.
        const value = 255 - Math.min(pixels.data[offset + 1], pixels.data[offset + 2]);
        pixels.data[offset] = value;
        pixels.data[offset + 1] = value;
        pixels.data[offset + 2] = value;
        pixels.data[offset + 3] = 255;
      }
      context.putImageData(pixels, padding + orderLeft, padding);
    }
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
    const { data } = await worker.recognize(rowCanvas, {}, { blocks: true });
    const words = (data.blocks || []).flatMap(block =>
      block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words))
    ).map(word => ({
      ...word,
      bbox: {
        x0: word.bbox.x0 - padding,
        x1: word.bbox.x1 - padding,
        y0: word.bbox.y0 - padding + top,
        y1: word.bbox.y1 - padding + top
      }
    }));
    const nativeLeft = Math.floor(grid.columns[1] / scaleX) + 1;
    const nativeTop = Math.floor(row.top / scaleY) + 1;
    const nativeWidth = Math.floor(grid.columns[2] / scaleX) - nativeLeft - 1;
    const nativeHeight = Math.floor(row.bottom / scaleY) - nativeTop - 1;
    const nativeOrder = document.createElement('canvas');
    nativeOrder.width = nativeWidth;
    nativeOrder.height = nativeHeight;
    const nativeOrderContext = nativeOrder.getContext('2d');
    if (!nativeOrderContext) throw new Error('Could not prepare the original load number.');
    const nativePixels = nativeContext.getImageData(nativeLeft, nativeTop, nativeWidth, nativeHeight);
    if (highlighted) {
      for (let offset = 0; offset < nativePixels.data.length; offset += 4) {
        const value = 255 - Math.min(nativePixels.data[offset + 1], nativePixels.data[offset + 2]);
        nativePixels.data[offset] = nativePixels.data[offset + 1] = nativePixels.data[offset + 2] = value;
      }
    }
    nativeOrderContext.putImageData(nativePixels, 0, 0);
    const orderCanvas = document.createElement('canvas');
    orderCanvas.width = (highlighted ? nativeWidth * 3 : orderWidth) + padding * 2;
    orderCanvas.height = (highlighted ? nativeHeight * 3 : height) + padding * 2;
    const orderContext = orderCanvas.getContext('2d');
    if (!orderContext) throw new Error('Could not read a screenshot load number.');
    orderContext.fillStyle = '#fff';
    orderContext.fillRect(0, 0, orderCanvas.width, orderCanvas.height);
    if (highlighted) {
      orderContext.drawImage(nativeOrder, padding, padding, nativeWidth * 3, nativeHeight * 3);
    } else {
      orderContext.drawImage(rowCanvas, padding + orderLeft, padding, orderWidth, height, padding, padding, orderWidth, height);
    }
    await worker.setParameters({ tessedit_char_whitelist: '0123456789' });
    const { data: orderData } = await worker.recognize(orderCanvas);
    const digits = fixReadLoadNumber(orderData.text.replace(/\s/g, ''), knownIds);
    const numberRead = /^\d{7}$/.test(digits);
    const numberProblem = `Row ${index + 1}: load number cut off or unreadable${digits ? ` (${digits}…)` : ''}${isNewLoadNumber(digits, knownIds) ? ' - a new load, add it by hand' : ''}`;
    if (!numberRead && !rescue) {
      skippedRows.push(numberProblem);
      continue;
    }
    const equipmentLeft = Math.floor(grid.columns[0] / scaleX) + 1;
    const equipmentWidth = Math.floor(grid.columns[1] / scaleX) - equipmentLeft;
    const equipmentTop = Math.floor(row.top / scaleY) + 2;
    const equipmentHeight = Math.floor(row.bottom / scaleY) - equipmentTop - 1;
    const equipmentCanvas = document.createElement('canvas');
    equipmentCanvas.width = equipmentWidth * 5 + padding * 2;
    equipmentCanvas.height = equipmentHeight * 5 + padding * 2;
    const equipmentContext = equipmentCanvas.getContext('2d');
    if (!equipmentContext) throw new Error('Could not read screenshot equipment.');
    equipmentContext.fillStyle = '#fff';
    equipmentContext.fillRect(0, 0, equipmentCanvas.width, equipmentCanvas.height);
    equipmentContext.drawImage(
      nativeCanvas, equipmentLeft, equipmentTop, equipmentWidth, equipmentHeight,
      padding, padding, equipmentWidth * 5, equipmentHeight * 5
    );
    recognizeScreenshotEquipment.lastRead = '';
    let equipmentCode = await recognizeScreenshotEquipment(worker, equipmentCanvas);
    if (!equipmentCode) {
      // The tiny colored cell sometimes will not OCR. Fall back to the equipment text
      // already read from the row's words (the same column), so FV/FH/etc. still import.
      // word.bbox.x is in rowCanvas space (offset by -padding); grid.columns are canvas x.
      const cellText = words
        .filter(word => {
          const center = (word.bbox.x0 + word.bbox.x1) / 2 + padding;
          return center >= grid.columns[0] && center < grid.columns[1];
        })
        .map(word => word.text).join(' ')
        .toUpperCase().replace(/[\s.]/g, '');
      const fromText = { V53: 'V', FZ: 'FV', E: 'FV' }[cellText] || cellText;
      if (/^(VZ|VE|RE|VR|VT|VM|RZ|R|F|FV|FH|SD|VAN|V)$/.test(fromText)) equipmentCode = fromText;
    }
    const equipmentRead = EQUIPMENT_CODE.test(equipmentCode);
    const saw = recognizeScreenshotEquipment.lastRead ? ` (OCR saw "${recognizeScreenshotEquipment.lastRead}")` : '';
    const equipmentProblem = `Row ${index + 1}: equipment unreadable for load ${digits}${saw}`;
    const line = {
      text: data.text,
      words,
      bbox: { x0: 0, x1: canvas.width, y0: top, y1: row.bottom - inset },
      verifiedOrderId: digits,
      verifiedEquipmentCode: equipmentCode,
      orderNumberHighlighted: highlighted,
      screenshotColumns: grid.columns.map(x => x / canvas.width)
    };
    if (numberRead && equipmentRead) {
      lines.push(line);
      continue;
    }
    if (!rescue) {
      skippedRows.push(equipmentProblem);
      continue;
    }
    pending.push({ line, digits, numberRead, equipmentCode: equipmentRead ? equipmentCode : '', problem: numberRead ? equipmentProblem : numberProblem, strip: cutRowStrip(canvas, grid, row) });
  }
  // 🔎 The rows this reader could not make out, read a second way; an answer that does not hold up
  // (or no answer) leaves the row skipped, exactly as before.
  const rescuedIds = [];
  if (pending.length) {
    onProgress(`Reading ${pending.length} hard row${pending.length === 1 ? '' : 's'} a second way...`);
    let answers = null;
    try {
      answers = await rescue({ ...stackRowStrips(pending.map(item => item.strip)), rows: pending.length });
    } catch {
      answers = null;
    }
    const takenIds = new Set(lines.map(item => item.verifiedOrderId));
    const prefix = commonNumberPrefix(takenIds);
    pending.forEach((item, at) => {
      const accepted = Array.isArray(answers) && answers.length === pending.length
        ? acceptRescuedRow({ ocrDigits: item.digits, ocrEquipment: item.equipmentCode, answer: answers[at], takenIds, prefix })
        : null;
      if (!accepted) {
        skippedRows.push(item.problem);
        return;
      }
      takenIds.add(accepted.id);
      rescuedIds.push(accepted.id);
      lines.push({ ...item.line, verifiedOrderId: accepted.id, verifiedEquipmentCode: accepted.equipment });
    });
    lines.sort((a, b) => a.bbox.y0 - b.bbox.y0);
  }
  await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  lines.skippedRows = skippedRows;
  lines.rescuedIds = rescuedIds;
  return lines;
}
