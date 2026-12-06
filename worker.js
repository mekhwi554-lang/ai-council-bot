// AI 회의실: 텔레그램 봇 하나가 OpenRouter로 여러 AI에게 동시에 묻고 토론시킨다.
// Cloudflare Worker (ES module). 비밀값: TELEGRAM_TOKEN, OPENROUTER_KEY, ALLOWED_CHAT_ID
// 선택 변수: MODELS (쉼표로 구분한 "이름=모델ID"), CHAIR (정리 담당 모델ID)

export const DEFAULT_MODELS = [
  ['🟢 GPT', 'openai/gpt-5.6-terra'],
  ['🟠 Claude', 'anthropic/claude-sonnet-5.5'],
  ['🔵 Gemini', 'google/gemini-4-carbon'],
  ['⚫ Grok', 'x-ai/grok-4.7'],
];
export const DEFAULT_CHAIR = 'anthropic/claude-sonnet-5.5';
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

const SYS = '너는 여러 AI가 함께 의견을 내는 회의에 참여한 조언자다. 한국어로, 핵심만 간결하게 답한다. 확실하지 않은 건 확실하지 않다고 말한다. 텔레그램에 그대로 표시되므로 마크다운 표나 # 제목은 쓰지 말고 짧은 목록으로 쓴다.';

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
      { role: 'user', content: `질문: ${ask}\n\n다른 참여자들의 답:\n\n${all}\n\n너(${name})의 처음 답은 위에 있다. 다른 답에서 틀렸거나 빠진 점을 짚고, 생각이 바뀌었으면 고친 결론을 5줄 이내로 말해라.` },
    ])));
  for (let i = 0; i < models.length; i++) await send(`${models[i][0]} (2라운드)\n\n${r2[i]}`);

  // 최종 정리
  const debate = models.map((m, i) => `[${m[0]} 1라운드]\n${r1[i]}\n\n[${m[0]} 2라운드]\n${r2[i]}`).join('\n\n');
  const final = await call(env.CHAIR || DEFAULT_CHAIR, [
    { role: 'system', content: SYS },
    { role: 'user', content: `질문: ${ask}\n\n토론 내용:\n\n${debate}\n\n의장으로서 정리해라. 형식:\n1) 선택지별 장단점\n2) 의견이 갈린 지점\n3) 추천과 이유 (최종 결정은 사용자가 한다)` },
  ]);
  await send(`📋 최종 정리\n\n${final}`);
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
    return { chatId, reply: '그냥 질문을 보내면 토론 모드(답 → 서로 검토 → 정리)로 진행해요.\n/ask 질문 : 한 번씩만 답하는 빠른 모드\n/models : 참여 AI 보기' };
  if (text === '/models')
    return { chatId, reply: parseModels(env.MODELS).map(m => `${m[0]}: ${m[1]}`).join('\n') + `\n정리 담당: ${env.CHAIR || DEFAULT_CHAIR}\n바꾸려면 Cloudflare에서 MODELS 변수를 수정하세요.` };
  const quick = text.startsWith('/ask');
  if (!quick && text.startsWith('/')) return { chatId, reply: '모르는 명령이에요. /help 를 보내 보세요.' };
  const ask = quick ? text.replace(/^\/ask(@\w+)?\s*/, '') : text;
  if (!ask) return { chatId, reply: '질문을 같이 적어 주세요. 예: /ask 오늘 점심 뭐 먹지?' };
  return { chatId, ask, quick };
}

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'POST') return new Response('AI 회의실 봇이 동작 중이에요.');
    // 웹훅 주소를 아는 사람만 보낼 수 있게 텔레그램 비밀 헤더를 확인 (설정했을 때만)
    if (env.WEBHOOK_SECRET && req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET)
      return new Response('forbidden', { status: 403 });
    const job = route(await req.json().catch(() => ({})), env);
    if (job) {
      const send = t => tgSend(env, job.chatId, t);
      ctx.waitUntil(job.reply ? send(job.reply)
        : runCouncil({ env, ask: job.ask, quick: job.quick, send, call: (m, msgs) => callModel(env, m, msgs) })
            .catch(e => send(`(오류: ${e.message})`)));
    }
    return new Response('ok'); // 텔레그램에는 바로 응답, 토론은 백그라운드로
  },
};
