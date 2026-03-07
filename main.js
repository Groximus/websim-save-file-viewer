import { inflate, ungzip } from "pako";

const fileInput = document.getElementById("fileInput");
const fileMeta = document.getElementById("fileMeta");

const overviewContent = document.getElementById("overviewContent");
const textContent = document.getElementById("textContent");
const hexContent = document.getElementById("hexContent");
const decodedContent = document.getElementById("decodedContent");
const hexWriterInput = document.getElementById("hexWriterInput");
const hexWriterContent = document.getElementById("hexWriterContent");

const tabs = document.getElementById("tabs");

fileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  fileMeta.textContent = `${file.name} • ${(file.size / 1024).toFixed(1)} KB`;

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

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

// Hex Writer live update
if (hexWriterInput && hexWriterContent) {
  const encoder = new TextEncoder();

  const updateHexWriter = () => {
    const text = hexWriterInput.value || "";
    const bytes = encoder.encode(text);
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

function renderHex(bytes) {
  hexContent.textContent = formatHexView(bytes);
}

function formatHexView(bytes) {
  const rows = [];
  const width = 16;

  for (let i = 0; i < bytes.length; i += width) {
    const slice = bytes.slice(i, i + width);
    const offset = i.toString(16).padStart(8, "0");

    const hexCols = [];
    const asciiCols = [];

    for (let j = 0; j < width; j++) {
      const b = slice[j];
      if (b === undefined) {
        hexCols.push("  ");
        asciiCols.push(" ");
        continue;
      }
      hexCols.push(b.toString(16).padStart(2, "0"));
      asciiCols.push(isPrintable(b) ? String.fromCharCode(b) : ".");
    }

    rows.push(
      `${offset}  ${hexCols.join(" ")}  │${asciiCols.join("")}│`
    );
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