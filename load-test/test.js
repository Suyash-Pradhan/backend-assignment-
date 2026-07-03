import { randomUUID } from 'crypto';
import dotenv from 'dotenv';
dotenv.config();

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const PRODUCT_ID = process.env.PRODUCT_ID || 'REPLACE_WITH_SEED_OUTPUT_ID';
const BASE_URL   = process.env.BASE_URL   || 'http://localhost:3000';
const CONCURRENCY = 50;   // simultaneous in-flight requests
const TOTAL       = 200;  // total requests to fire
// ─────────────────────────────────────────────────────────────────────────────

if (PRODUCT_ID === 'REPLACE_WITH_SEED_OUTPUT_ID') {
  console.error('ERROR: Set PRODUCT_ID before running.');
  console.error('  Run: npm run seed  and copy the printed ID.');
  process.exit(1);
}

async function getStock() {
  const res  = await fetch(`${BASE_URL}/reserve/stock/${PRODUCT_ID}`);
  const data = await res.json();
  return data.stock;
}

// Fire requests in batches of CONCURRENCY, capped at TOTAL
async function runLoadTest() {
  const results = { '2xx': 0, '4xx': 0, '5xx': 0, errors: 0 };
  const latencies = [];
  let completed = 0;

  async function fireOne(index) {
    const start = Date.now();
    try {
      const res = await fetch(`${BASE_URL}/reserve`, {
        method:  'POST',
        headers: {
          'Content-Type':    'application/json',
          // Unique per request — tests raw concurrent correctness, not idempotency dedup
          'Idempotency-Key': randomUUID(),
          // Unique user per request — avoids rate-limiter 429s skewing the results
          'X-User-Id':       `user-${index}`,
        },
        body: JSON.stringify({ productId: PRODUCT_ID, quantity: 1 }),
      });
      const bucket = `${Math.floor(res.status / 100)}xx`;
      results[bucket] = (results[bucket] || 0) + 1;
      latencies.push(Date.now() - start);
    } catch {
      results.errors++;
    }
    completed++;
    if (completed % 50 === 0) process.stdout.write(`  sent ${completed}/${TOTAL}\r`);
  }

  // Sliding window of CONCURRENCY promises
  const queue = [];
  for (let i = 0; i < TOTAL; i++) {
    const p = fireOne(i).then(() => queue.splice(queue.indexOf(p), 1));
    queue.push(p);
    if (queue.length >= CONCURRENCY) await Promise.race(queue);
  }
  await Promise.all(queue);

  return { results, latencies };
}

// ─── MAIN ────────────────────────────────────────────────────────────────────
const stockBefore = await getStock();
console.log(`\n📦 Stock before : ${stockBefore} units`);
console.log(`🔫 Firing ${TOTAL} requests (${CONCURRENCY} concurrent)...\n`);

const start = Date.now();
const { results, latencies } = await runLoadTest();
const elapsed = ((Date.now() - start) / 1000).toFixed(1);

const stockAfter = await getStock();
const sold = stockBefore - stockAfter;

latencies.sort((a, b) => a - b);
const avg = (latencies.reduce((s, v) => s + v, 0) / latencies.length).toFixed(1);
const p99 = latencies[Math.floor(latencies.length * 0.99)];

// ─── REPORT ──────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(60));
console.log('LOAD TEST RESULTS');
console.log('─'.repeat(60));
console.log(`Total requests       : ${TOTAL}`);
console.log(`Elapsed              : ${elapsed}s  (${(TOTAL / elapsed).toFixed(0)} req/s)`);
console.log(`Latency avg / p99    : ${avg} ms / ${p99} ms`);
console.log('');
console.log(`✅ 2xx (reserved)    : ${results['2xx'] || 0}`);
console.log(`⚡ 4xx (conflict/RL) : ${results['4xx'] || 0}`);
console.log(`❌ 5xx (errors)      : ${results['5xx'] || 0}`);
console.log(`💥 Network errors    : ${results.errors}`);
console.log('');
console.log(`📦 Stock before      : ${stockBefore}`);
console.log(`📦 Stock after       : ${stockAfter}`);
console.log(`🛒 Units sold        : ${sold}`);
console.log('─'.repeat(60));

// Correctness assertions
const oversold  = sold > stockBefore;
const negative  = stockAfter < 0;
const countMismatch = (results['2xx'] || 0) !== sold;

if (!oversold && !negative && !countMismatch) {
  console.log('✅ CORRECTNESS PASSED');
  console.log(`   - Stock never went negative`);
  console.log(`   - 2xx count (${results['2xx'] || 0}) matches units sold (${sold})`);
} else {
  if (oversold)      console.log('❌ OVERSOLD: sold more than available stock!');
  if (negative)      console.log('❌ STOCK WENT NEGATIVE!');
  if (countMismatch) console.log(`❌ MISMATCH: ${results['2xx'] || 0} 2xx responses but ${sold} units sold`);
  process.exit(1);
}
console.log('─'.repeat(60) + '\n');