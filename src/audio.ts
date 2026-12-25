import type { Request, Response } from 'express';

// Responde pedidos com Range (o Safari exige para tocar audio).
export function sendAudio(req: Request, res: Response, buffer: Buffer, maxAge: number): void {
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
  const ranges = req.headers.range ? req.range(buffer.length) : null;
  if (ranges === -1) {
    res.setHeader('Content-Range', `bytes */${buffer.length}`);
    res.status(416).end();
    return;
  }
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const { start, end } = ranges[0];
    res.setHeader('Content-Range', `bytes ${start}-${end}/${buffer.length}`);
    res.status(206).end(buffer.subarray(start, end + 1));
    return;
  }
  res.send(buffer);
}

export interface AudioCache {
  get: (key: string) => Buffer | undefined;
  set: (key: string, audio: Buffer) => void;
  clear: () => void;
  // Total guardado, em bytes.
  bytes: () => number;
}

// Audios ate um total de bytes: quando passa, sai o que esta ha mais tempo sem uso.
export function createAudioCache(maxBytes: number): AudioCache {
  // O Map guarda a ordem de entrada: o usado sai e volta para o fim.
  const items = new Map<string, Buffer>();
  let total = 0;
  function remove(key: string): void {
    total -= items.get(key)?.length ?? 0;
    items.delete(key);
  }
  return {
    get(key) {
      const audio = items.get(key);
      if (audio) {
        items.delete(key);
        items.set(key, audio);
      }
      return audio;
    },
    set(key, audio) {
      remove(key);
      if (audio.length > maxBytes) return;
      items.set(key, audio);
      total += audio.length;
      for (const oldest of items.keys()) {
        if (total <= maxBytes) break;
        remove(oldest);
      }
    },
    clear() {
      items.clear();
      total = 0;
    },
    bytes: () => total,
  };
}
