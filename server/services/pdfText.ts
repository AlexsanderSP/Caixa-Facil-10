import zlib from 'node:zlib';

/**
 * Pure-Node PDF text extractor for common uncompressed and FlateDecode PDF streams.
 */
export function extractTextFromPdfBuffer(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const chunks: string[] = [];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBody = match[1];
    const startIdx = match.index;
    const headerSlice = raw.slice(Math.max(0, startIdx - 300), startIdx);
    const isFlate = /\/Filter\s*\/FlateDecode/i.test(headerSlice) || /FlateDecode/i.test(headerSlice);

    let decoded = streamBody;
    if (isFlate) {
      try {
        const compressed = Buffer.from(streamBody, 'latin1');
        decoded = zlib.inflateSync(compressed).toString('latin1');
      } catch {
        try {
          const compressed = Buffer.from(streamBody.trim(), 'latin1');
          decoded = zlib.inflateSync(compressed).toString('latin1');
        } catch {
          decoded = streamBody;
        }
      }
    }

    extractOperators(decoded, chunks);
  }

  if (chunks.length === 0) {
    extractOperators(raw, chunks);
  }

  return chunks
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractOperators(content: string, out: string[]): void {
  // Match literal strings inside (...) Tj or [...] TJ
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  let m: RegExpExecArray | null;
  while ((m = tjArrayRegex.exec(content)) !== null) {
    const inner = m[1];
    const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let s: RegExpExecArray | null;
    const parts: string[] = [];
    while ((s = strRegex.exec(inner)) !== null) {
      parts.push(unescapePdfString(s[1]));
    }
    if (parts.length > 0) out.push(parts.join(''));
  }

  const tjSingleRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  while ((m = tjSingleRegex.exec(content)) !== null) {
    const txt = unescapePdfString(m[1]).trim();
    if (txt) out.push(txt);
  }
}

function unescapePdfString(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}
