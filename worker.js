// AI Council: one Telegram bot asks several AIs in parallel via OpenRouter, lets them debate, and Grok chairs.
// Cloudflare Worker (ES module). Secrets: TELEGRAM_TOKEN, OPENROUTER_KEY, ALLOWED_CHAT_ID, WEBHOOK_SECRET
// Optional vars: MODELS ("Name=model_id,..."), CHAIR (model id), GROK_MODEL (model for /btc and /check)
import { fetchMarket, formatSnapshot } from './market.js';

export const DEFAULT_MODELS = [
  ['🟢 GPT', 'openai/gpt-5.6-terra'],
  ['🟠 Claude', 'anthropic/claude-sonnet-5.5'],
  ['🔵 Gemini', 'google/gemini-4-carbon'],
  ['⚫ Grok', 'x-ai/grok-4.7'],
];
export const DEFAULT_CHAIR = 'x-ai/grok-4.7';
export const DEFAULT_GROK = 'x-ai/grok-4.7';
const MAX_TOKENS = 1500; // 답 하나의 길이 상한 (비용 상한). 생각(reasoning) 토큰도 여기 포함된다
const TG_LIMIT = 4000;  // 텔레그램 메시지 길이 한도(4096)보다 조금 작게

export function parseModels(s) {
  if (!s) return DEFAULT_MODELS;
  return s.split(',').map(x => x.trim()).filter(Boolean).map(x => {
    const [name, id] = x.includes('=') ? x.split('=') : [x.split('/').pop(), x];
    return [name.trim(), id.trim()];
  });
}

export async function callModel(env, model, messages, fetchFn = fetch) {
  const r = await fetchFn('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${env.OPENROUTER_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, max_tokens: MAX_TOKENS, reasoning: { effort: 'low', exclude: true } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return `(오류: ${j.error?.message || r.status})`;
  const c = j.choices?.[0];
  return c?.message?.content?.trim() || (c?.finish_reason === 'length' ? '(답이 길이 한도에 걸려 비어 있음)' : '(빈 답)');
}

const SYS = 'You are an advisor in a council of AIs. Answer in the same language as the question, briefly and to the point. Say so when you are not sure. Output is shown as plain Telegram text: no markdown tables or # headings, use short lists.';

// 토론 진행. ask: 질문, quick: true면 1라운드만. send(text)로 결과를 올린다.
export async function runCouncil({ env, ask, quick, send, call }) {
  const models = parseModels(env.MODELS);
  await send(`🧠 ${models.map(m => m[0]).join(', ')}에게 묻는 중...`);

  // 1라운드: 각자 답
  const r1 = await Promise.all(models.map(([, id]) =>
    call(id, [{ role: 'system', content: SYS }, { role: 'user', content: ask }])));
  for (let i = 0; i < models.length; i++) await send(`${models[i][0]}\n\n${r1[i]}`);
  if (quick) return;

  // 2라운드: 다른 AI 답을 보고 반박·보완
  const all = models.map((m, i) => `[${m[0]}]\n${r1[i]}`).join('\n\n');
  await send('🔁 2라운드: 서로의 답을 검토하는 중...');
  const r2 = await Promise.all(models.map(([name, id], i) =>
    call(id, [
      { role: 'system', content: SYS },
      { role: 'user', content: `Question: ${ask}\n\nAll participants' answers:\n\n${all}\n\nYour (${name}) first answer is above. Point out what the others got wrong or missed, and if you changed your mind, give your revised conclusion in 5 lines or fewer.` },
    ])));
  for (let i = 0; i < models.length; i++) await send(`${models[i][0]} (2라운드)\n\n${r2[i]}`);

  // 최종 정리
  const debate = models.map((m, i) => `[${m[0]} 1라운드]\n${r1[i]}\n\n[${m[0]} 2라운드]\n${r2[i]}`).join('\n\n');
  const final = await call(env.CHAIR || DEFAULT_CHAIR, [
    { role: 'system', content: SYS },
    { role: 'user', content: `Question: ${ask}\n\nDebate:\n\n${debate}\n\nAs the chair, summarize in this format:\n1) Pros and cons of each option\n2) Where the council disagreed\n3) Recommendation and why (the user makes the final call)` },
  ]);
  await send(`📋 최종 정리\n\n${final}`);
}

const MARKET_SYS = 'You are a crypto derivatives analyst. You get a live BTC options open-interest snapshot (Deribit + OKX). In the language of the request (default English), write a short brief: where price sits between the biggest put and call walls, what the nearest large expiry and its max pain imply, and what the put/call ratio says about positioning. Mention that walls can act as support or as acceleration points depending on dealer positioning, which this data cannot show. Plain text, short lists, no markdown tables. End with: Not financial advice.';
const CHECK_SYS = 'You are a fact-checker for fast-moving market rumors. Search the web and X-linked news, separate what primary sources (filings, official statements, on-chain or exchange data) confirm from what is unconfirmed, and give a verdict: confirmed / partly confirmed / unconfirmed / false. Answer in the language of the claim. Plain text, short lists, list source URLs at the end.';

// /btc: live options snapshot -> Grok brief
export async function runMarket({ env, send, call, market = () => fetchMarket() }) {
  const snap = formatSnapshot(await market());
  await send(`📊 ${snap}`);
  const brief = await call(env.GROK_MODEL || DEFAULT_GROK, [
    { role: 'system', content: MARKET_SYS }, { role: 'user', content: snap }]);
  await send(`⚫ Grok\n\n${brief}`);
}

// /check <claim>: Grok with web search (OpenRouter ':online')
export async function runCheck({ env, claim, send, call }) {
  await send('🔎 Grok is checking sources...');
  const out = await call(`${env.GROK_MODEL || DEFAULT_GROK}:online`, [
    { role: 'system', content: CHECK_SYS }, { role: 'user', content: claim }]);
  await send(`⚫ Grok fact-check\n\n${out}`);
}

export function splitText(t, n = TG_LIMIT) {
  const out = [];
  for (let i = 0; i < t.length; i += n) out.push(t.slice(i, i + n));
  return out.length ? out : [''];
}

async function tgSend(env, chatId, text) {
  for (const part of splitText(text)) {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: part }),
    });
  }
}

// 텔레그램 업데이트 하나를 처리할 일로 바꾼다. 허용되지 않은 chat이면 null.
export function route(update, env) {
  const msg = update.message || update.edited_message;
  const text = msg?.text?.trim();
  if (!text) return null;
  const chatId = String(msg.chat.id);
  const allowed = String(env.ALLOWED_CHAT_ID || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(chatId)) return { chatId, reply: `이 봇은 잠겨 있어요. 이 대화의 ID: ${chatId}` };
  if (text === '/start' || text === '/help')
    return { chatId, reply: '그냥 질문을 보내면 토론 모드(답 → 서로 검토 → 정리)로 진행해요.\n/ask 질문 : 한 번씩만 답하는 빠른 모드\n/btc : 비트코인 옵션 지도 + Grok 브리핑\n/check 소문 : Grok이 출처를 찾아 사실 확인\n/models : 참여 AI 보기' };
  if (text === '/btc' || text.startsWith('/btc@')) return { chatId, market: true };
  if (text.startsWith('/check')) {
    const claim = text.replace(/^\/check(@\w+)?\s*/, '');
    return claim ? { chatId, claim } : { chatId, reply: '확인할 내용을 같이 적어 주세요. 예: /check 트럼프 미디어가 마진콜로 2500만 달러를 넣었다' };
  }
  if (text === '/models')
    return { chatId, reply: parseModels(env.MODELS).map(m => `${m[0]}: ${m[1]}`).join('\n') + `\n정리 담당: ${env.CHAIR || DEFAULT_CHAIR}\n바꾸려면 Cloudflare에서 MODELS 변수를 수정하세요.` };
  const quick = text.startsWith('/ask');
  if (!quick && text.startsWith('/')) return { chatId, reply: '모르는 명령이에요. /help 를 보내 보세요.' };
  const ask = quick ? text.replace(/^\/ask(@\w+)?\s*/, '') : text;
  if (!ask) return { chatId, reply: '질문을 같이 적어 주세요. 예: /ask 오늘 점심 뭐 먹지?' };
  return { chatId, ask, quick };
}

// TradingView alert webhook: POST /tv?key=TV_SECRET, body = alert message. null = reject.
export function tvAlert(url, body, env, now = new Date()) {
  const key = new URL(url).searchParams.get('key');
  if (!env.TV_SECRET || key !== env.TV_SECRET) return null;
  const chatIds = String(env.ALLOWED_CHAT_ID || '').split(',').map(s => s.trim()).filter(Boolean);
  // time the Worker received it (KST), to compare against TradingView's own push
  const t = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour12: false });
  return { chatIds, text: `🔔 [${t} 수신] ` + String(body || '(빈 알람)').slice(0, 4000) };
}

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'POST') return new Response('AI 회의실 봇이 동작 중이에요.');
    if (new URL(req.url).pathname === '/tv') {
      const a = tvAlert(req.url, await req.text(), env);
      if (!a) return new Response('forbidden', { status: 403 });
      ctx.waitUntil(Promise.all(a.chatIds.map(id => tgSend(env, id, a.text))));
      return new Response('ok');
    }
    // 웹훅 주소를 아는 사람만 보낼 수 있게 텔레그램 비밀 헤더를 확인 (설정했을 때만)
    if (env.WEBHOOK_SECRET && req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET)
      return new Response('forbidden', { status: 403 });
    const job = route(await req.json().catch(() => ({})), env);
    if (job) {
      const send = t => tgSend(env, job.chatId, t);
      const call = (m, msgs) => callModel(env, m, msgs);
      ctx.waitUntil(job.reply ? send(job.reply)
        : (job.market ? runMarket({ env, send, call })
          : job.claim ? runCheck({ env, claim: job.claim, send, call })
          : runCouncil({ env, ask: job.ask, quick: job.quick, send, call }))
            .catch(e => send(`(오류: ${e.message})`)));
    }
    return new Response('ok'); // 텔레그램에는 바로 응답, 토론은 백그라운드로
  },
  // Daily brief: enable with [triggers] crons in wrangler.toml
  async scheduled(event, env, ctx) {
    const call = (m, msgs) => callModel(env, m, msgs);
    for (const chatId of String(env.ALLOWED_CHAT_ID || '').split(',').map(s => s.trim()).filter(Boolean))
      ctx.waitUntil(runMarket({ env, send: t => tgSend(env, chatId, t), call }).catch(e => tgSend(env, chatId, `(오류: ${e.message})`)));
  },
};
