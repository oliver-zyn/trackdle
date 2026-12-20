// Responde pedidos com Range (o Safari exige para tocar audio).
function sendAudio(req, res, buffer, maxAge) {
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
  const ranges = req.headers.range ? req.range(buffer.length) : null;
  if (ranges === -1) {
    res.setHeader('Content-Range', `bytes */${buffer.length}`);
    return res.status(416).end();
  }
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const { start, end } = ranges[0];
    res.setHeader('Content-Range', `bytes ${start}-${end}/${buffer.length}`);
    return res.status(206).end(buffer.subarray(start, end + 1));
  }
  res.send(buffer);
}

module.exports = { sendAudio };
