/**
 * Streaming multipart/form-data parser (zero dependencies).
 *
 * Used by the tools endpoint for APK/keystore uploads. Files are streamed
 * straight to temp files; field values are capped. The whole request is
 * bounded by a hard byte cap enforced while parsing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export class MultipartError extends Error {}

/**
 * Extract the boundary from a Content-Type header value.
 * @param {string | undefined} contentType
 * @returns {string | null}
 */
export function extractBoundary(contentType) {
  if (!contentType) return null;
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  return boundary ? boundary.trim() : null;
}

/**
 * Parse a multipart request body into fields and files.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {{
 *   boundary: string,
 *   tempDir: string,
 *   maxBytes: number,
 *   fieldMaxBytes: number,
 *   maxParts: number,
 * }} options
 * @returns {Promise<{ fields: Record<string, string>, files: Array<{ field: string, filename: string, path: string, bytes: number }> }>}
 */
export async function parseMultipart(req, { boundary, tempDir, maxBytes, fieldMaxBytes, maxParts }) {
  const fields = {};
  /** @type {Array<{ field: string, filename: string, path: string, bytes: number }>} */
  const files = [];

  const delimiter = Buffer.from(`--${boundary}`);
  const delimiterWithCrlf = Buffer.from(`\r\n--${boundary}`);

  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });

  let buffer = Buffer.alloc(0);
  let state = 'preamble'; // preamble -> headers -> content
  let current = null; // active part: { field, filename, stream, fieldBuffer, bytes }
  let totalBytes = 0;
  let partCount = 0;
  /** @type {Promise<void>[]} flush promises for finished file streams */
  const writes = [];

  /**
   * Find the next delimiter in `buf` starting at `from`.
   * @param {Buffer} buf
   * @param {number} from
   * @returns {number} index or -1
   */
  const findDelimiter = (buf, from) => buf.indexOf(delimiterWithCrlf, from);

  /**
   * Finalize the active part (write field value or close file).
   */
  const finalizePart = () => {
    if (current === null) return;
    partCount += 1;
    if (partCount > maxParts) {
      throw new MultipartError(`too many parts (max ${maxParts})`);
    }
    if (current.filename === null) {
      fields[current.field] = current.fieldBuffer.toString('utf8');
    } else {
      const done = new Promise((resolve) => {
        current.stream.on('close', resolve);
      });
      writes.push(done);
      current.stream.end();
      files.push({
        field: current.field,
        filename: current.filename,
        path: current.path,
        bytes: current.bytes,
      });
    }
    current = null;
  };

  const handleChunk = (chunk) => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);

    while (true) {
      if (state === 'preamble') {
        const idx = buffer.indexOf(delimiter);
        if (idx === -1) {
          // Keep only the tail that could be a partial delimiter.
          if (buffer.length > delimiter.length) {
            buffer = buffer.subarray(buffer.length - delimiter.length);
          }
          return;
        }
        buffer = buffer.subarray(idx + delimiter.length);
        state = 'headers';
      }

      if (state === 'headers') {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) {
          return;
        }
        const headerBlock = buffer.subarray(0, headerEnd).toString('utf8');
        buffer = buffer.subarray(headerEnd + 4);

        let field = null;
        let filename = null;
        for (const line of headerBlock.split('\r\n')) {
          const cd = /^content-disposition:\s*form-data;(.*)$/i.exec(line.trim());
          if (cd) {
            const nameMatch = /name="([^"]*)"/i.exec(cd[1]);
            const fileMatch = /filename="([^"]*)"/i.exec(cd[1]);
            field = nameMatch ? nameMatch[1] : null;
            filename = fileMatch ? fileMatch[1] : null;
          }
        }
        if (!field) {
          throw new MultipartError('part without a form field name');
        }

        if (filename === null) {
          current = { field, filename: null, fieldBuffer: Buffer.alloc(0), bytes: 0 };
        } else {
          const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '_');
          const tempPath = path.join(
            tempDir,
            `part-${partCount}-${randomBytes(8).toString('hex')}-${safeName || 'file'}`,
          );
          current = {
            field,
            filename,
            path: tempPath,
            stream: fs.createWriteStream(tempPath, { mode: 0o600 }),
            fieldBuffer: Buffer.alloc(0),
            bytes: 0,
          };
        }
        state = 'content';
      }

      if (state === 'content') {
        const idx = findDelimiter(buffer, 0);
        if (idx === -1) {
          // No delimiter yet: keep a tail for a partial delimiter.
          const keep = delimiterWithCrlf.length;
          if (buffer.length > keep) {
            const consumable = buffer.subarray(0, buffer.length - keep);
            consume(consumable);
            if (consumable.length === 0) return;
            buffer = buffer.subarray(buffer.length - keep);
            return;
          }
          return;
        }
        consume(buffer.subarray(0, idx));
        buffer = buffer.subarray(idx + delimiterWithCrlf.length);
        finalizePart();
        // After the delimiter: `--` marks end, otherwise expect CRLF then headers.
        if (buffer.length >= 2 && buffer[0] === 0x2d && buffer[1] === 0x2d) {
          buffer = buffer.subarray(2);
          state = 'done';
          return;
        }
        state = 'headers';
      }

      if (state === 'done') {
        return;
      }
    }
  };

  /**
   * Push bytes into the active part, enforcing the caps.
   * @param {Buffer} chunk
   */
  const consume = (chunk) => {
    if (chunk.length === 0 || current === null) return;
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new MultipartError(`request body exceeds the ${maxBytes} byte cap`);
    }
    if (current.filename === null) {
      const next = Buffer.concat([current.fieldBuffer, chunk]);
      if (next.length > fieldMaxBytes) {
        throw new MultipartError(`field "${current.field}" exceeds the size cap`);
      }
      current.fieldBuffer = next;
      current.bytes = next.length;
    } else {
      current.bytes += chunk.length;
      current.stream.write(chunk);
    }
  };

  await new Promise((resolve, reject) => {
    req.on('data', (chunk) => {
      try {
        handleChunk(chunk);
      } catch (error) {
        reject(error);
      }
    });
    req.on('end', async () => {
      try {
        if (state === 'content' && current !== null) {
          finalizePart();
        }
        if (state !== 'done') {
          throw new MultipartError('incomplete multipart body');
        }
        await Promise.all(writes);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });

  return { fields, files };
}

/**
 * Recursively remove a temp directory.
 * @param {string} dir
 */
export function cleanupTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
}
