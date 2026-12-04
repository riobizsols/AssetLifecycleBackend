const zlib = require("zlib");
const { getObjectStream } = require("./documentStorage");

const MAX_CHARS = 900;

const streamToBuffer = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
};

const decodePdfLiteral = (raw) =>
  raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, " ")
    .replace(/\\t/g, " ")
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

const piecesFromPdfContent = (content) => {
  const pieces = [];
  const pattern = /\((?:\\.|[^\\)]){2,}\)/g;
  const matches = String(content || "").match(pattern) || [];
  matches.forEach((item) => {
    const text = decodePdfLiteral(item.slice(1, -1))
      .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length >= 2) pieces.push(text);
  });
  return pieces;
};

const inflateStream = (data) => {
  const attempts = [() => zlib.inflateSync(data), () => zlib.unzipSync(data), () => zlib.inflateRawSync(data)];
  for (const attempt of attempts) {
    try {
      return attempt();
    } catch (error) {
      // Try the next decoder. Some invoice PDFs use raw deflate.
    }
  }
  return null;
};

const extractPdfText = (buffer) => {
  const source = buffer.toString("latin1");
  const pieces = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let match;
  let seen = 0;
  while ((match = streamRe.exec(source)) && seen < 40) {
    seen += 1;
    const dictStart = source.lastIndexOf("<<", match.index);
    const dict = dictStart >= 0 ? source.slice(dictStart, match.index) : "";
    let data = Buffer.from(match[1], "latin1");
    if (data.length > 1 && data[data.length - 1] === 0x0a) data = data.subarray(0, data.length - 1);
    if (data.length > 1 && data[data.length - 1] === 0x0d) data = data.subarray(0, data.length - 1);
    if (/FlateDecode/.test(dict)) {
      const inflated = inflateStream(data);
      if (!inflated) continue;
      data = inflated;
    }
    const text = data.toString("latin1");
    if (text.includes("Tj") || text.includes("TJ") || text.includes("(")) {
      pieces.push(...piecesFromPdfContent(text));
    }
  }
  if (!pieces.length) pieces.push(...piecesFromPdfContent(source));
  return pieces.join(" ").replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
};

const readInvoiceContent = async (filePath, fileName) => {
  if (!filePath) return "";
  const stream = await getObjectStream(filePath);
  const buffer = await streamToBuffer(stream);
  if (!buffer.length) return "";
  const name = String(fileName || filePath).toLowerCase();
  if (buffer.subarray(0, 5).toString("utf8") === "%PDF-" || name.endsWith(".pdf")) {
    return extractPdfText(buffer);
  }
  if (name.endsWith(".txt") || name.endsWith(".csv")) {
    return buffer.toString("utf8").replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
  }
  return "";
};

module.exports = { readInvoiceContent };
