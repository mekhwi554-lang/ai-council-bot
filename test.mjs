// Run: node test.mjs   (live: LIVE=1 OPENROUTER_KEY=... node test.mjs "question"; LIVE=btc / LIVE=check "claim")
import assert from 'node:assert';
import { route, tvAlert, runCouncil, runMarket, runCheck, splitText, parseModels, callModel } from './worker.js';
import { parseDeribit, parseOkx, maxPain, summarize, formatSnapshot, fetchMarket } from './market.js';

const env = { ALLOWED_CHAT_ID: '42' };
const upd = (id, text) => ({ message: { chat: { id }, text } });

// 잠금: 허용되지 않은 chat은 토론을 돌리지 않는다
assert.ok(!route(upd(7, 'hi'), env).ask);
assert.equal(route(upd(42, '점심 뭐 먹지'), env).ask, '점심 뭐 먹지');
assert.deepEqual(route(upd(42, '/ask 점심?'), env), { chatId: '42', ask: '점심?', quick: true });
assert.ok(route(upd(42, '/ask'), env).reply);
assert.ok(route(upd(42, '/weird'), env).reply);
assert.equal(route({}, env), null);
assert.equal(splitText('a'.repeat(9000)).length, 3);
assert.deepEqual(parseModels('A=x/y, z/w'), [['A', 'x/y'], ['w', 'z/w']]);

// 토론 흐름 (가짜 모델): 4명 x 2라운드 + 정리
const sent = [];
await runCouncil({ env, ask: 'Q', quick: false, send: async t => sent.push(t), call: async m => `답:${m}` });
assert.equal(sent.length, 1 + 4 + 1 + 4 + 1);
assert.ok(sent.at(-1).startsWith('📋 최종 정리'));
const quick = [];
await runCouncil({ env, ask: 'Q', quick: true, send: async t => quick.push(t), call: async m => 'x' });
assert.equal(quick.length, 5);

// commands
assert.deepEqual(route(upd(42, '/btc'), env), { chatId: '42', market: true });
assert.equal(route(upd(42, '/check DJT margin call'), env).claim, 'DJT margin call');
assert.ok(route(upd(42, '/check'), env).reply);
assert.ok(!route(upd(7, '/btc'), env).market); // locked chats stay locked

// TradingView webhook
const tvEnv = { TV_SECRET: 's3', ALLOWED_CHAT_ID: '42, 43' };
const at = new Date('2026-12-07T10:07:05Z'); // 19:07:05 KST
assert.deepEqual(tvAlert('https://w.dev/tv?key=s3', 'BTC x5.2', tvEnv, at), { chatIds: ['42', '43'], text: '🔔 [19:07:05 수신] BTC x5.2' });
assert.equal(tvAlert('https://w.dev/tv?key=bad', 'x', tvEnv), null);
assert.equal(tvAlert('https://w.dev/tv?key=', 'x', { ALLOWED_CHAT_ID: '42' }), null); // no TV_SECRET = off
assert.equal(tvAlert('https://w.dev/tv?key=s3', 'a'.repeat(9000), tvEnv, at).text.length, '🔔 [19:07:05 수신] '.length + 4000);

// market math
const d = parseDeribit([{ instrument_name: 'BTC-5DEC26-50000-P', open_interest: 10 }]);
assert.deepEqual(d, [{ exp: '261205', strike: 50000, type: 'P', oi: 10 }]);
assert.deepEqual(parseOkx([{ instId: 'BTC-USD-261225-60000-C', oiCcy: '2.5' }]), [{ exp: '261225', strike: 60000, type: 'C', oi: 2.5 }]);
const R = (exp, strike, type, oi) => ({ exp, strike, type, oi });
assert.equal(maxPain([R('x', 10, 'C', 100), R('x', 20, 'P', 100), R('x', 15, 'C', 10), R('x', 15, 'P', 10)]), 15);
const rows = [R('261204', 40000, 'P', 999), R('261211', 40000, 'P', 50), R('261211', 60000, 'C', 30),
  R('261225', 50000, 'P', 400), R('261225', 70000, 'C', 500), R('261225', 45000, 'P', 100)];
const s = summarize(rows, 45000, '261205');
assert.equal(s.totalOi, 1080);                       // expired 261204 row dropped
assert.equal(s.puts[0].strike, 50000);
assert.equal(s.calls[0].strike, 70000);
assert.deepEqual(s.expiries.map(e => e.exp), ['261211', '261225']);
assert.ok(Math.abs(s.putCall - 550 / 530) < 1e-9);
assert.match(formatSnapshot(s), /Put walls: \$50k 400 BTC \(\+11\.1%\)/);

// /btc and /check flows with fake data and fake model
const out = [];
await runMarket({ env, send: async t => out.push(t), call: async (m, msgs) => `${m}|${msgs[1].content.split('\n')[0]}`, market: async () => s });
assert.ok(out[0].startsWith('📊 BTC index $45,000'));
assert.ok(out[1].includes('x-ai/grok-4.7|BTC index'));
const chk = [];
await runCheck({ env, claim: 'c', send: async t => chk.push(t), call: async m => m });
assert.ok(chk[1].endsWith('x-ai/grok-4.7:online'));
console.log('unit tests ok');

const live = { OPENROUTER_KEY: process.env.OPENROUTER_KEY || 'proxy-injected' };
const print = async t => console.log('\n-----\n' + t);
const liveCall = (m, msgs) => callModel(live, m, msgs);
if (process.env.LIVE === 'btc') await runMarket({ env: live, send: print, call: liveCall });
else if (process.env.LIVE === 'check') await runCheck({ env: live, claim: process.argv[2], send: print, call: liveCall });
else if (process.env.LIVE) {
  await runCouncil({ env: live, ask: process.argv[2] || '하루 2시간 공부 시간이 있을 때 영어와 코딩 중 무엇을 먼저 하는 게 좋을까?',
    quick: false, send: print, call: liveCall });
}
