import { inflate, ungzip } from "pako";

const fileInput = document.getElementById("fileInput");
const fileMeta = document.getElementById("fileMeta");

const overviewContent = document.getElementById("overviewContent");
const textContent = document.getElementById("textContent");
const hexContent = document.getElementById("hexContent");
const decodedContent = document.getElementById("decodedContent");
const hexWriterInput = document.getElementById("hexWriterInput");
const hexWriterContent = document.getElementById("hexWriterContent");
const findHighlightsBtn = document.getElementById("findHighlightsBtn");
const gotoHighlightBtn = document.getElementById("gotoHighlightBtn");

const tabs = document.getElementById("tabs");

let currentBytes = null;

fileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  fileMeta.textContent = `${file.name} • ${(file.size / 1024).toFixed(1)} KB`;

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  currentBytes = bytes;

  renderOverview(bytes, file);
  renderRawText(bytes);
  renderHex(bytes);
  renderDecoded(bytes);
});

tabs.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-tab]");
  if (!btn) return;

  const tabName = btn.dataset.tab;
  document
    .querySelectorAll(".tab")
    .forEach((b) => b.classList.toggle("active", b === btn));

  document
    .querySelectorAll(".panel")
    .forEach((panel) =>
      panel.classList.toggle("active", panel.id === tabName)
    );
});

let lastHighlightIndex = -1;

if (findHighlightsBtn) {
  findHighlightsBtn.addEventListener("click", () => {
    if (!currentBytes) return;
    const highlights = findDateOffsets(currentBytes);
    renderHex(currentBytes, highlights);
    lastHighlightIndex = -1; // reset navigation when we recalculate highlights
  });
}

if (gotoHighlightBtn) {
  gotoHighlightBtn.addEventListener("click", () => {
    const container = hexContent;
    if (!container) return;
    const nodes = container.querySelectorAll(".highlight-text");
    if (!nodes.length) return;

    lastHighlightIndex = (lastHighlightIndex + 1) % nodes.length;
    const node = nodes[lastHighlightIndex];
    node.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  });
}

 // Hex Writer live update
if (hexWriterInput && hexWriterContent) {
  const encoder = new TextEncoder();

  const updateHexWriter = () => {
    const text = hexWriterInput.value || "";
    const bytes = encoder.encode(text);
    // Hex writer uses plain text formatting without HTML highlighting
    hexWriterContent.textContent = formatHexView(bytes);
  };

  hexWriterInput.addEventListener("input", updateHexWriter);
  // initial empty state
  hexWriterContent.textContent = "";
}

function renderOverview(bytes, file) {
  const len = bytes.length;

  const printableRatio = getPrintableRatio(bytes);
  const likelyText = printableRatio > 0.8;
  const likelyBinary = printableRatio < 0.4;

  const sigs = detectSignatures(bytes);
  const compressionGuess = sigs.includes("gzip") || sigs.includes("zlib");
  const utf8Sample = safeDecode(bytes.slice(0, 1024));
  const snippet =
    utf8Sample.trim().slice(0, 200).replace(/\s+/g, " ") || "<no readable text>";

  let overview = "";
  overview += `File:  ${file.name}\n`;
  overview += `Size:  ${len} bytes (${(len / 1024).toFixed(1)} KB)\n`;
  overview += `\nContent type guess:\n`;
  overview += `  • Printable chars: ${(printableRatio * 100).toFixed(1)}%\n`;
  overview += `  • Likely text:      ${likelyText ? "yes" : "no"}\n`;
  overview += `  • Likely binary:    ${likelyBinary ? "yes" : "no"}\n`;
  overview += `\nDetected signatures:\n`;
  overview += sigs.length ? `  • ${sigs.join(", ")}\n` : "  • none\n";
  overview += `\nCompression guess:\n`;
  overview += `  • gzip / zlib: ${compressionGuess ? "possibly" : "unlikely"}\n`;
  overview += `\nUTF‑8 preview:\n  ${snippet}\n`;

  overviewContent.textContent = overview;
}

function renderRawText(bytes) {
  const text = safeDecode(bytes);
  textContent.textContent = text || "<no readable UTF‑8 text>";
}

function renderHex(bytes, highlights = null) {
  const effectiveHighlights = highlights || new Set();
  hexContent.innerHTML = formatHexView(bytes, effectiveHighlights, true);
}

function formatHexView(bytes, highlightOffsets = null, asHtml = false) {
  const rows = [];
  const width = 16;

  for (let i = 0; i < bytes.length; i += width) {
    const slice = bytes.slice(i, i + width);
    const offset = i.toString(16).padStart(8, "0");

    const hexCols = [];
    const asciiCols = [];

    for (let j = 0; j < width; j++) {
      const b = slice[j];
      const globalIndex = i + j;

      if (b === undefined) {
        if (asHtml) {
          hexCols.push("&nbsp;&nbsp;");
          asciiCols.push("&nbsp;");
        } else {
          hexCols.push("  ");
          asciiCols.push(" ");
        }
        continue;
      }

      let hex = b.toString(16).padStart(2, "0");
      const asciiChar = isPrintable(b) ? String.fromCharCode(b) : ".";

      if (asHtml) {
        if (highlightOffsets && highlightOffsets.has(globalIndex)) {
          hex = `<span class="highlight-text">${hex}</span>`;
        } else {
          hex = escapeHtml(hex);
        }
        hexCols.push(hex);
        asciiCols.push(escapeHtml(asciiChar));
      } else {
        hexCols.push(hex);
        asciiCols.push(asciiChar);
      }
    }

    if (asHtml) {
      const offsetHtml = escapeHtml(offset);
      rows.push(
        `${offsetHtml}&nbsp;&nbsp;${hexCols.join(" ")}&nbsp;&nbsp;│${asciiCols.join("")}│`
      );
    } else {
      rows.push(
        `${offset}  ${hexCols.join(" ")}  │${asciiCols.join("")}│`
      );
    }
  }

  return rows.join("\n");
}

function renderDecoded(bytes) {
  let out = "";

  const attempts = [];

  attempts.push(tryDecode("UTF‑8 text", () => safeDecode(bytes)));

  attempts.push(
    tryDecode("gzip‑decoded UTF‑8", () =>
      safeDecode(ungzip(bytes, { to: "uint8array" }))
    )
  );

  attempts.push(
    tryDecode("zlib‑decoded UTF‑8", () =>
      safeDecode(inflate(bytes, { to: "uint8array" }))
    )
  );

  const jsonCandidates = attempts.filter(
    (a) => a.success && looksLikeJson(a.result)
  );

  for (const a of attempts) {
    out += `== ${a.label} ==\n`;
    if (!a.success) {
      out += `  [failed: ${a.error}]\n\n`;
      continue;
    }

    if (looksLikeJson(a.result)) {
      const pretty = tryPrettyJson(a.result);
      out += pretty ? pretty : a.result;
    } else {
      out += a.result.slice(0, 8000) || "<empty>";
    }
    out += "\n\n";
  }

  if (!out.trim()) out = "<no decodable content>";
  decodedContent.textContent = out;
}

function tryDecode(label, fn) {
  try {
    const result = fn();
    if (!result) throw new Error("empty result");
    return { label, success: true, result };
  } catch (err) {
    return {
      label,
      success: false,
      error: err?.message || String(err),
    };
  }
}

function safeDecode(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return "";
  }
}

function isPrintable(b) {
  return b >= 32 && b <= 126;
}

function getPrintableRatio(bytes) {
  if (!bytes.length) return 0;
  let count = 0;
  for (const b of bytes) {
    if (isPrintable(b) || b === 9 || b === 10 || b === 13) count++;
  }
  return count / bytes.length;
}

function detectSignatures(bytes) {
  const sigs = [];
  if (bytes.length >= 2) {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) sigs.push("gzip");
    if (bytes[0] === 0x78 && [0x01, 0x9c, 0xda].includes(bytes[1]))
      sigs.push("zlib");
  }
  if (bytes.length >= 4) {
    const s =
      String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (s === "OggS") sigs.push("Ogg");
    if (s === "PK\u0003\u0004") sigs.push("ZIP");
  }
  return sigs;
}

function looksLikeJson(str) {
  const trimmed = str.trim();
  return (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  );
}

function tryPrettyJson(str) {
  try {
    const parsed = JSON.parse(str);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return null;
  }
}

/**
 * Escape text for safe HTML insertion.
 */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Heuristically find byte offsets that are likely month (11) or year (1) fields.
 * Looks for integer encodings near date-related words and for textual date patterns.
 */
function findDateOffsets(bytes) {
  const highlights = new Set();
  if (!bytes || !bytes.length) return highlights;

  const text = safeDecode(bytes);
  const lowerText = text.toLowerCase();

  const keywords = ["month", "months", "mon", "year", "years", "yr", "date", "day"];
  const candidateValues = [
    { value: 11, label: "month" },
    { value: 1, label: "year" },
  ];

  const hasNearbyKeyword = (byteIndex, length) => {
    const charIndex = byteIndex; // assume mostly 1:1 mapping for ASCII-ish saves
    const window = 64;
    const start = Math.max(0, charIndex - window);
    const end = Math.min(lowerText.length, charIndex + length + window);
    const context = lowerText.slice(start, end);
    return keywords.some((k) => context.includes(k));
  };

  const addPatternOffsets = (idx, len) => {
    for (let k = 0; k < len; k++) {
      highlights.add(idx + k);
    }
  };

  // Scan for binary integer patterns near date-related words
  for (let i = 0; i < bytes.length; i++) {
    for (const { value } of candidateValues) {
      // single-byte value
      if (bytes[i] === value && hasNearbyKeyword(i, 1)) {
        addPatternOffsets(i, 1);
      }

      // 16-bit little-endian
      if (
        i + 1 < bytes.length &&
        bytes[i] === value &&
        bytes[i + 1] === 0x00 &&
        hasNearbyKeyword(i, 2)
      ) {
        addPatternOffsets(i, 2);
      }

      // 32-bit little-endian
      if (
        i + 3 < bytes.length &&
        bytes[i] === value &&
        bytes[i + 1] === 0x00 &&
        bytes[i + 2] === 0x00 &&
        bytes[i + 3] === 0x00 &&
        hasNearbyKeyword(i, 4)
      ) {
        addPatternOffsets(i, 4);
      }
    }
  }

  // Regexes for textual date patterns
  const dateRegexes = [
    // yyyy-mm-dd, yyyy/mm/dd, yyyy.mm.dd
    /(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/g,
    // dd-mm-yyyy, dd/mm/yyyy, dd.mm.yyyy
    /(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/g,
  ];

  const markGroupDigits = (match, groupIndex) => {
    const full = match[0];
    const group = match[groupIndex];
    if (!group) return;
    const startInFull = full.indexOf(group);
    if (startInFull === -1) return;

    const start = match.index + startInFull;
    for (let i = 0; i < group.length; i++) {
      const ch = group[i];
      if (!/\d/.test(ch)) continue;
      const charIndex = start + i;
      if (charIndex >= 0 && charIndex < bytes.length) {
        highlights.add(charIndex);
      }
    }
  };

  for (const rx of dateRegexes) {
    let m;
    while ((m = rx.exec(text)) !== null) {
      if (m.length < 4) continue;

      if (rx === dateRegexes[0]) {
        // yyyy-mm-dd
        const yearStr = m[1];
        const monthStr = m[2];
        const yearVal = parseInt(yearStr, 10);
        const monthVal = parseInt(monthStr, 10);

        if (monthVal === 11) {
          markGroupDigits(m, 2);
        }
        if (yearVal === 1) {
          markGroupDigits(m, 1);
        }
      } else {
        // dd-mm-yyyy
        const monthStr = m[2];
        const yearStr = m[3];
        const monthVal = parseInt(monthStr, 10);
        const yearVal = parseInt(yearStr, 10);

        if (monthVal === 11) {
          markGroupDigits(m, 2);
        }
        if (yearVal === 1) {
          markGroupDigits(m, 3);
        }
      }
    }
  }

  return highlights;
}