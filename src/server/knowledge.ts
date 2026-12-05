import { KnowledgeEntry } from '../shared/types.js';

function tokenize(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
  for (const w of words) {
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return counts;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, v] of a) normA += v * v;
  for (const [, v] of b) normB += v * v;
  for (const [k, v] of a) {
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class KnowledgeBase {
  private entries: KnowledgeEntry[] = [];

  constructor() {
    this.seedInitialEntries();
  }

  public seedInitialEntries(): void {
    const now = Date.now();
    this.entries = [
      {
        id: 'kb-seed-1',
        incidentId: 'INC-089A',
        title: 'Order Service worker CPU saturation under burst load',
        rootCauseService: 'order-service',
        symptoms: 'order-service cpuPct > 92%, latencyP95 > 450ms, event-loop saturation warnings',
        diagnosis: 'Thread/event-loop saturation in order-service due to stuck batch worker task.',
        actionTaken: 'restart_container on order-service',
        outcome: 'RESOLVED',
        resolutionTimeSec: 18,
        createdAt: now - 1000 * 60 * 60 * 26,
      },
      {
        id: 'kb-seed-2',
        incidentId: 'INC-094C',
        title: 'Payment Service HTTP 500 regression after bad release',
        rootCauseService: 'payment-service',
        symptoms: 'payment-service errorRate > 35%, KeyError in logs immediately following deploy',
        diagnosis: 'Schema mismatch in new release tag causing unhandled exceptions on checkout.',
        actionTaken: 'rollback_deploy on payment-service to previous known-good tag',
        outcome: 'RESOLVED',
        resolutionTimeSec: 42,
        createdAt: now - 1000 * 60 * 60 * 14,
      },
      {
        id: 'kb-seed-3',
        incidentId: 'INC-101F',
        title: 'PostgreSQL connection pool exhaustion causing upstream 503 cascade',
        rootCauseService: 'postgres',
        symptoms: 'postgres dbConnections=100, remaining connection slots reserved, payment-service and order-service 503 timeouts',
        diagnosis: 'Connection leak exhausted max_connections=100 on postgres, cascading to payment-service and api-gateway.',
        actionTaken: 'reset_db_pool on postgres',
        outcome: 'RESOLVED',
        resolutionTimeSec: 29,
        createdAt: now - 1000 * 60 * 60 * 5,
      },
    ];
  }

  public list(): KnowledgeEntry[] {
    return [...this.entries].sort((a, b) => b.createdAt - a.createdAt);
  }

  public add(entry: KnowledgeEntry): void {
    const existingIdx = this.entries.findIndex((e) => e.incidentId === entry.incidentId);
    if (existingIdx >= 0) {
      this.entries[existingIdx] = entry;
    } else {
      this.entries.unshift(entry);
    }
  }

  public querySimilar(queryText: string, topK = 3): KnowledgeEntry[] {
    const qVec = tokenize(queryText);
    return this.entries
      .map((entry) => {
        const docText = `${entry.title} ${entry.rootCauseService} ${entry.symptoms} ${entry.diagnosis} ${entry.actionTaken}`;
        const score = cosineSimilarity(qVec, tokenize(docText));
        return { ...entry, similarityScore: Number(score.toFixed(3)) };
      })
      .filter((e) => (e.similarityScore || 0) > 0.08)
      .sort((a, b) => (b.similarityScore || 0) - (a.similarityScore || 0))
      .slice(0, topK);
  }
}
