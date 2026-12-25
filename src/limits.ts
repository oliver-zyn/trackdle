// Limite de pedidos por IP. Cada rota tem os seus contadores, e so conta o que vai ao
// Deezer: o que ja esta guardado nao gasta limite de ninguem.
import { isIPv6 } from 'node:net';

const WINDOW_MS = 60000;

// Os 8 grupos de um IPv6 valido; o final em IPv4 (::ffff:203.0.113.9) vale por dois.
function ipv6Groups(ip: string): number[] {
  const text = ip.replace(/%.*$/, '').replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, ...p) => {
    const [a, b, c, d] = p.slice(0, 4).map(Number);
    return `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
  });
  const [head, tail = []] = text.split('::').map(part => (part ? part.split(':').map(g => parseInt(g, 16)) : []));
  return [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

// Quem conta como um so no limite: o IPv4 inteiro ou a rede /64 do IPv6, porque uma
// conexao domestica recebe a /64 inteira e pode trocar de endereco a cada pedido.
export function clientKey(ip: string | undefined): string {
  if (!ip || !isIPv6(ip)) return ip || '';
  const g = ipv6Groups(ip);
  // IPv4 visto por um socket IPv6: sem isto, todos os IPv4 cairiam na mesma rede.
  if (g.slice(0, 5).every(n => n === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
  }
  return `${g.slice(0, 4).map(n => n.toString(16)).join(':')}::/64`;
}

export interface RateLimit {
  // Conta mais um pedido; false quando o IP passou do limite da janela.
  allow: (ip: string | undefined) => boolean;
  // Esquece os IPs cuja janela ja passou; devolve quantos ficaram.
  prune: () => number;
}

export function createRateLimit(max: number, now: () => number, windowMs: number = WINDOW_MS): RateLimit {
  const entries = new Map<string, { start: number; count: number }>();
  return {
    allow(ip) {
      const key = clientKey(ip);
      const time = now();
      const entry = entries.get(key);
      if (!entry || time - entry.start >= windowMs) {
        entries.set(key, { start: time, count: 1 });
        return true;
      }
      if (entry.count >= max) return false;
      entry.count++;
      return true;
    },
    prune() {
      const time = now();
      for (const [key, entry] of entries) {
        if (time - entry.start >= windowMs) entries.delete(key);
      }
      return entries.size;
    },
  };
}
