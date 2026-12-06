// 실행: node ai-council/test.mjs  (실제 모델 호출: LIVE=1 OPENROUTER_KEY=... node ai-council/test.mjs "질문")
import assert from 'node:assert';
import { route, runCouncil, splitText, parseModels, callModel } from './worker.js';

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
console.log('unit tests ok');

if (process.env.LIVE) {
  const live = { OPENROUTER_KEY: process.env.OPENROUTER_KEY || 'proxy-injected' };
  await runCouncil({ env: live, ask: process.argv[2] || '하루 2시간 공부 시간이 있을 때 영어와 코딩 중 무엇을 먼저 하는 게 좋을까?',
    quick: false, send: async t => console.log('\n-----\n' + t), call: (m, msgs) => callModel(live, m, msgs) });
}
