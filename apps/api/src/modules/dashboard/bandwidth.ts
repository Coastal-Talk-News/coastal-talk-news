import type { Database } from '@coastal-talk-news/db';
import type { Env } from '../../config/env.js';

const minute = 60_000;
const hour = 60 * minute;
const week = 168 * hour;

interface Totals {
  incoming: number;
  outgoing: number;
}
type Sample = { timestamp: string; value: number | null };
type Measurement = { name: string; units: string; dataPoints: Sample[] };

// Atlas reports rates. Require continuous coverage to avoid treating gaps as zero.
export function integrate(samples: Sample[], end: number) {
  const points = samples
    .filter(
      (p) =>
        Date.parse(p.timestamp) >= end - week && Date.parse(p.timestamp) <= end,
    )
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  if (
    points.length < 168 ||
    Date.parse(points[0]!.timestamp) > end - week + hour ||
    Date.parse(points.at(-1)!.timestamp) < end - hour
  )
    throw new Error('Incomplete Atlas history');
  let total = 0;
  for (const [i, p] of points.entries()) {
    if (
      p.value === null ||
      !Number.isFinite(p.value) ||
      p.value < 0 ||
      (i &&
        Date.parse(p.timestamp) - Date.parse(points[i - 1]!.timestamp) !== hour)
    )
      throw new Error('Missing Atlas rate');
    total += p.value;
  }
  return Math.round(((total / points.length) * week) / 1000);
}

async function atlas(env: Env, now: number) {
  const {
    ATLAS_PROJECT_ID: project,
    ATLAS_CLIENT_ID: id,
    ATLAS_CLIENT_SECRET: secret,
    ATLAS_PROCESS_IDS: hosts,
  } = env;
  if (!project || !id || !secret || !hosts) return null;
  const signal = AbortSignal.timeout(6000);
  const auth = await fetch('https://cloud.mongodb.com/api/oauth/token', {
    method: 'POST',
    signal,
    headers: {
      Authorization:
        'Basic ' + Buffer.from(id + ':' + secret).toString('base64'),
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  if (!auth.ok) return null;
  const { access_token: token } = (await auth.json()) as {
    access_token: string;
  };
  const params = new URLSearchParams({ period: 'P7D', granularity: 'PT1H' });
  for (const name of ['NETWORK_BYTES_IN', 'NETWORK_BYTES_OUT'])
    params.append('m', name);
  const processes = [
    ...new Set(
      hosts
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  if (!processes.length) return null;
  const totals = await Promise.all(
    processes.map(async (host) => {
      const url =
        'https://cloud.mongodb.com/api/atlas/v2/groups/' +
        encodeURIComponent(project) +
        '/processes/' +
        encodeURIComponent(host) +
        '/measurements?' +
        params;
      const response = await fetch(url, {
        signal,
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/vnd.atlas.2025-02-19+json',
        },
      });
      if (!response.ok) throw new Error('Atlas metrics unavailable');
      const { measurements } = (await response.json()) as {
        measurements: Measurement[];
      };
      const bytes = (name: string) => {
        const metric = measurements.find((m) => m.name === name);
        if (metric?.units !== 'BYTES_PER_SECOND')
          throw new Error('Unexpected Atlas unit');
        return integrate(metric.dataPoints, now);
      };
      return {
        incoming: bytes('NETWORK_BYTES_IN'),
        outgoing: bytes('NETWORK_BYTES_OUT'),
      };
    }),
  );
  return {
    source: 'atlas' as const,
    incoming: totals.reduce((n, t) => n + t.incoming, 0),
    outgoing: totals.reduce((n, t) => n + t.outgoing, 0),
  };
}

// Approximate payloads only. Never retain query parameters, documents or credentials.
function size(value: unknown) {
  try {
    return Buffer.byteLength(
      JSON.stringify(value, (_, v: unknown) =>
        typeof v === 'bigint' ? String(v) : v,
      ) ?? '',
    );
  } catch {
    return 0;
  }
}

export function monitorBandwidth(db: Database, env: Env) {
  const buckets = new Map<number, Totals>();
  const client = db.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        const result = await query(args);
        const time = Math.floor(Date.now() / minute) * minute;
        const bucket = buckets.get(time) ?? { incoming: 0, outgoing: 0 };
        bucket.incoming += size({ model, operation, args });
        bucket.outgoing += size(result);
        buckets.set(time, bucket);
        return result;
      },
    },
  }) as unknown as Database;

  // Use the original client for accounting, so recording a sample cannot create another.
  let lastCleanup = 0;
  let flushing: Promise<void> | undefined;
  async function persist() {
    const now = Date.now();
    const cutoff = new Date(now - week);
    for (const [time, bucket] of buckets) {
      if (time < cutoff.getTime()) {
        buckets.delete(time);
        continue;
      }
      const { incoming, outgoing } = bucket;
      const id = new Date(time).toISOString();
      await db.bandwidthMinute.upsert({
        where: { id },
        create: { id, incoming, outgoing },
        update: {
          incoming: { increment: incoming },
          outgoing: { increment: outgoing },
        },
      });
      bucket.incoming -= incoming;
      bucket.outgoing -= outgoing;
      if (!bucket.incoming && !bucket.outgoing) buckets.delete(time);
    }
    if (now - lastCleanup >= hour) {
      await db.bandwidthMinute.deleteMany({
        where: { id: { lt: cutoff.toISOString() } },
      });
      lastCleanup = now;
    }
  }
  function flush() {
    flushing ??= persist().finally(() => {
      flushing = undefined;
    });
    return flushing;
  }
  async function read() {
    const now = Date.now();
    const measured = await atlas(env, now).catch(() => null);
    if (measured) return measured;
    await flush();
    const totals = await db.bandwidthMinute.aggregate({
      where: {
        id: {
          gte: new Date(now - week).toISOString(),
          lte: new Date(now).toISOString(),
        },
      },
      _sum: { incoming: true, outgoing: true },
    });
    const { incoming, outgoing } = totals._sum;
    if (incoming === null || outgoing === null) return null;
    return { source: 'app' as const, incoming, outgoing };
  }
  let cached: ReturnType<typeof read> | undefined;
  let expires = 0;
  function get() {
    if (!cached || Date.now() >= expires) {
      expires = Date.now() + minute;
      cached = read().catch(() => null);
    }
    return cached;
  }
  const timer = setInterval(() => {
    void flush().catch(() => undefined);
  }, minute);
  timer.unref();
  return {
    client,
    get,
    async close() {
      clearInterval(timer);
      await flush().catch(() => undefined);
    },
  };
}
