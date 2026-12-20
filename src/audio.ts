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
