const PROJECT_URL = Deno.env.get('SUPABASE_URL') || 'https://uukhkvbcfjpspatabsbx.supabase.co';
const SECRET_KEY = Deno.env.get('YDZ_SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY') || '';
const attempts = new Map<string, { started: number; count: number }>();

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,apikey,x-client-info',
  'Access-Control-Max-Age': '86400'
};

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
function ok(data: Record<string, unknown> = {}) { return json(200, { ok: true, ...data }); }
function fail(status: number, message: string) { return json(status, { ok: false, message }); }

async function db(path: string, init: RequestInit = {}) {
  if (!SECRET_KEY) throw new Error('YDZ_SECRET_KEY is not configured');
  const headers = new Headers(init.headers || {});
  headers.set('apikey', SECRET_KEY);
  headers.set('Authorization', `Bearer ${SECRET_KEY}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${PROJECT_URL}/rest/v1${path}`, { ...init, headers });
  const text = await response.text();
  let data: any = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!response.ok) throw new Error(`Database request failed: ${response.status} ${text.slice(0, 300)}`);
  return data;
}

async function body(req: Request) {
  const length = Number(req.headers.get('content-length') || 0);
  if (length > 65536) throw Object.assign(new Error('请求内容过大'), { status: 413 });
  try { return await req.json(); }
  catch { throw Object.assign(new Error('请求格式不正确'), { status: 400 }); }
}

function hex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer)).map(x => x.toString(16).padStart(2, '0')).join('');
}
async function sha256(text: string) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function derive(password: string, salt: string, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations }, key, 256);
  return hex(bits);
}
async function makePassword(password: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  return { salt, iterations: 100000, hash: await derive(password, salt, 100000) };
}
async function verifyPassword(password: unknown, record: any) {
  if (typeof password !== 'string' || !record?.salt || !record?.hash) return false;
  const actual = await derive(password, record.salt, Number(record.iterations) || 100000);
  let diff = actual.length ^ String(record.hash).length;
  for (let i = 0; i < Math.max(actual.length, String(record.hash).length); i++) diff |= (actual.charCodeAt(i) || 0) ^ (String(record.hash).charCodeAt(i) || 0);
  return diff === 0;
}

async function settings() {
  const rows = await db('/ydz_settings?id=eq.true&select=*');
  return rows[0];
}
type AccessCode = { id: string; code: string; note: string; max: number; uses: number; off: boolean; at: string; last: string | null };
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function codeList(config: any): AccessCode[] {
  const list = config?.access_password?.codes;
  return Array.isArray(list) ? list : [];
}
function normCode(value: unknown) {
  return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
}
function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const raw = Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}
async function saveCodes(config: any, codes: AccessCode[]) {
  const merged = { ...config.access_password, codes };
  await db('/ydz_settings?id=eq.true', { method: 'PATCH', body: JSON.stringify({ access_password: merged, updated_at: new Date().toISOString() }) });
  return merged;
}
async function issueSession(type: 'user' | 'admin') {
  const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  const expires = new Date(Date.now() + (type === 'admin' ? 2 : 24) * 60 * 60 * 1000).toISOString();
  await db('/ydz_sessions', { method: 'POST', body: JSON.stringify({ token_hash: await sha256(token), session_type: type, expires_at: expires }) });
  return token;
}
async function sessionType(req: Request) {
  const match = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!match) return '';
  const hash = await sha256(match[1]);
  const rows = await db(`/ydz_sessions?token_hash=eq.${hash}&select=session_type,expires_at&limit=1`);
  if (!rows[0] || new Date(rows[0].expires_at).getTime() < Date.now()) return '';
  return rows[0].session_type as string;
}
function limited(req: Request, scope: string) {
  const key = `${scope}:${req.headers.get('x-forwarded-for') || 'local'}`;
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || now - current.started > 60000) { attempts.set(key, { started: now, count: 1 }); return false; }
  current.count += 1;
  return current.count > 12;
}
function validId(id: string) { return /^[A-Za-z0-9_-]{6,40}$/.test(id); }
function publicResult(item: any) {
  return { quizId: item.quiz_id, answers: item.answers, choices: item.choices, resultLabel: item.result_label, createdAt: item.created_at };
}
function viewResult(item: any) {
  return { id: item.id, quizId: item.quiz_id, answers: item.answers, choices: item.choices, resultLabel: item.result_label, createdAt: item.created_at, rating: item.rating, feedback: item.feedback, ratedAt: item.rated_at };
}
function validateResult(input: any) {
  if (!input || typeof input.quizId !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(input.quizId)) return '测评编号不正确';
  if (!Array.isArray(input.answers) || input.answers.length !== 6 || !input.answers.every((x: unknown) => ['string', 'number'].includes(typeof x) && String(x).length <= 32)) return '答案格式不正确';
  if (input.choices !== undefined && (!Array.isArray(input.choices) || input.choices.length !== 6 || !input.choices.every((x: unknown) => Number.isInteger(x) && Number(x) >= 0 && Number(x) <= 10))) return '选项格式不正确';
  if (typeof input.resultLabel !== 'string' || !input.resultLabel.trim() || input.resultLabel.length > 200) return '结果标题不正确';
  return '';
}
function csvCell(value: unknown) { return `"${String(value ?? '').replaceAll('"', '""')}"`; }

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const pathname = new URL(req.url).pathname;
  const marker = pathname.indexOf('/api/');
  const route = marker >= 0 ? pathname.slice(marker) : pathname;
  const url = new URL(req.url);
  try {
    if (req.method === 'GET' && route === '/api/health') return ok({ service: 'youdianzhun-supabase', configured: Boolean(SECRET_KEY), time: new Date().toISOString() });

    if (req.method === 'POST' && route === '/api/unlock') {
      if (limited(req, 'unlock')) return fail(429, '尝试次数较多，请稍后再试');
      const input = await body(req);
      const config = await settings();
      const codes = codeList(config);
      const typed = normCode(input.password);
      const hit = typed ? codes.find(item => normCode(item.code) === typed) : undefined;
      if (hit) {
        if (hit.off) return fail(403, '这个登录码已被停用，请联系卖家');
        if (hit.uses >= hit.max) return fail(403, '这个登录码的使用次数已用完，请联系卖家');
        hit.uses += 1;
        hit.last = new Date().toISOString();
        await saveCodes(config, codes);
        return ok({ token: await issueSession('user'), remaining: Math.max(0, hit.max - hit.uses) });
      }
      if (!await verifyPassword(input.password, config.access_password)) return fail(401, '登录码或密码不正确，请检查后重试');
      return ok({ token: await issueSession('user') });
    }
    if (req.method === 'GET' && route === '/api/auth/check') {
      if (await sessionType(req) !== 'user') return fail(401, '登录状态已失效');
      return ok();
    }
    if (req.method === 'POST' && route === '/api/results') {
      if (await sessionType(req) !== 'user') return fail(401, '请先输入访问密码');
      const input = await body(req);
      const error = validateResult(input);
      if (error) return fail(400, error);
      const publicId = Array.from(crypto.getRandomValues(new Uint8Array(9))).map(x => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[x % 64]).join('');
      const inserted = await db('/ydz_results', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ id: publicId, quiz_id: input.quizId, answers: input.answers, choices: input.choices || [], result_label: input.resultLabel.trim() }) });
      return json(201, { ok: true, id: inserted[0].id, path: `/r/${inserted[0].id}` });
    }

    const resultMatch = route.match(/^\/api\/results\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'GET' && resultMatch) {
      if (!validId(resultMatch[1])) return fail(400, '结果编号不正确');
      const rows = await db(`/ydz_results?id=eq.${resultMatch[1]}&select=*&limit=1`);
      if (!rows[0]) return fail(404, '结果不存在或已删除');
      return ok({ result: publicResult(rows[0]) });
    }
    const ratingMatch = route.match(/^\/api\/results\/([A-Za-z0-9_-]+)\/rating$/);
    if (req.method === 'POST' && ratingMatch) {
      const input = await body(req);
      if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) return fail(400, '评分须为 1 至 5 星');
      if (typeof input.feedback !== 'string' || input.feedback.length > 1000) return fail(400, '反馈最多 1000 字');
      const updated = await db(`/ydz_results?id=eq.${ratingMatch[1]}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ rating: input.rating, feedback: input.feedback.trim(), rated_at: new Date().toISOString() }) });
      if (!updated[0]) return fail(404, '结果不存在或已删除');
      const config = await settings();
      return ok({ unlocked: input.rating >= 4, reward: { rewardTitle: config.reward_title, rewardText: config.reward_text } });
    }

    if (req.method === 'POST' && route === '/api/admin/login') {
      if (limited(req, 'admin-login')) return fail(429, '尝试次数较多，请稍后再试');
      const input = await body(req);
      const config = await settings();
      if (input.username !== config.admin_username || !await verifyPassword(input.password, config.admin_password)) return fail(401, '管理账号或密码不正确');
      return ok({ token: await issueSession('admin'), username: config.admin_username });
    }

    if (route.startsWith('/api/admin/')) {
      if (await sessionType(req) !== 'admin') return fail(401, '请先登录管理后台');
      if (req.method === 'GET' && route === '/api/admin/settings') {
        const config = await settings();
        return ok({ settings: { adminUsername: config.admin_username, rewardTitle: config.reward_title, rewardText: config.reward_text } });
      }
      if (req.method === 'GET' && route === '/api/admin/overview') {
        const rows = await db('/ydz_results?select=quiz_id,rating,created_at&limit=100000');
        const rated = rows.filter((x: any) => Number.isInteger(x.rating));
        const byQuiz: Record<string, number> = {};
        const today = new Date().toISOString().slice(0, 10);
        for (const item of rows) byQuiz[item.quiz_id] = (byQuiz[item.quiz_id] || 0) + 1;
        return ok({ overview: { total: rows.length, today: rows.filter((x: any) => x.created_at.slice(0, 10) === today).length, ratings: rated.length, averageRating: rated.length ? Math.round(rated.reduce((sum: number, x: any) => sum + x.rating, 0) / rated.length * 10) / 10 : 0, byQuiz } });
      }
      if (req.method === 'GET' && route === '/api/admin/results') {
        const quizId = url.searchParams.get('quizId') || '';
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 200));
        const filter = quizId && /^[a-z0-9_-]{1,40}$/i.test(quizId) ? `&quiz_id=eq.${quizId}` : '';
        const rows = await db(`/ydz_results?select=*&order=created_at.desc&limit=${limit}${filter}`);
        return ok({ results: rows.map(viewResult) });
      }
      if (req.method === 'PUT' && route === '/api/admin/settings') {
        const input = await body(req);
        if (input.accessPassword !== undefined && (typeof input.accessPassword !== 'string' || input.accessPassword.length < 4 || input.accessPassword.length > 64)) return fail(400, '访问密码须为 4 至 64 位');
        if (typeof input.rewardTitle !== 'string' || !input.rewardTitle.trim() || input.rewardTitle.length > 80) return fail(400, '礼物标题须为 1 至 80 字');
        if (typeof input.rewardText !== 'string' || !input.rewardText.trim() || input.rewardText.length > 500) return fail(400, '礼物说明须为 1 至 500 字');
        const current = await settings();
        const patch: Record<string, unknown> = { reward_title: input.rewardTitle.trim(), reward_text: input.rewardText.trim(), updated_at: new Date().toISOString() };
        if (input.accessPassword) patch.access_password = { ...(await makePassword(input.accessPassword)), codes: codeList(current) };
        await db('/ydz_settings?id=eq.true', { method: 'PATCH', body: JSON.stringify(patch) });
        const config = await settings();
        return ok({ settings: { adminUsername: config.admin_username, rewardTitle: config.reward_title, rewardText: config.reward_text }, message: '设置已保存' });
      }
      if (req.method === 'GET' && route === '/api/admin/codes') {
        const config = await settings();
        const codes = codeList(config);
        return ok({
          codes,
          stats: {
            total: codes.length,
            available: codes.filter(item => !item.off && item.uses < item.max).length,
            used: codes.filter(item => item.uses > 0).length,
            disabled: codes.filter(item => item.off).length
          }
        });
      }
      if (req.method === 'POST' && route === '/api/admin/codes') {
        const input = await body(req);
        const count = Math.min(200, Math.max(1, Math.floor(Number(input.count) || 1)));
        const max = Math.min(1000, Math.max(1, Math.floor(Number(input.maxUses) || 1)));
        const note = typeof input.note === 'string' ? input.note.trim().slice(0, 60) : '';
        const config = await settings();
        const codes = codeList(config);
        const taken = new Set(codes.map(item => normCode(item.code)));
        const created: AccessCode[] = [];
        let guard = 0;
        while (created.length < count && guard < count * 30) {
          guard += 1;
          const code = newCode();
          if (taken.has(code)) continue;
          taken.add(code);
          created.push({ id: crypto.randomUUID().replaceAll('-', '').slice(0, 12), code, note, max, uses: 0, off: false, at: new Date().toISOString(), last: null });
        }
        await saveCodes(config, [...created, ...codes]);
        return ok({ created });
      }
      if (req.method === 'GET' && route === '/api/admin/codes/export.csv') {
        const config = await settings();
        const codes = codeList(config);
        const header = ['登录码', '备注', '已用次数', '可用上限', '状态', '创建时间', '最后使用'];
        const rows = codes.map(item => [item.code, item.note, item.uses, item.max, item.off ? '已停用' : item.uses >= item.max ? '已用完' : '可用', item.at, item.last || '']);
        const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
        return new Response('\uFEFF' + csv, { headers: { ...cors, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="youdianzhun-codes.csv"', 'Cache-Control': 'no-store' } });
      }
      const codeMatch = route.match(/^\/api\/admin\/codes\/([A-Za-z0-9_-]{4,40})$/);
      if (codeMatch && req.method === 'PATCH') {
        const input = await body(req);
        const config = await settings();
        const codes = codeList(config);
        const target = codes.find(item => item.id === codeMatch[1]);
        if (!target) return fail(404, '登录码不存在');
        if (typeof input.disabled === 'boolean') target.off = input.disabled;
        if (Number.isInteger(input.maxUses) && input.maxUses >= 1 && input.maxUses <= 1000) target.max = input.maxUses;
        await saveCodes(config, codes);
        return ok({ code: target, message: '已更新' });
      }
      if (codeMatch && req.method === 'DELETE') {
        const config = await settings();
        const codes = codeList(config);
        const rest = codes.filter(item => item.id !== codeMatch[1]);
        if (rest.length === codes.length) return fail(404, '登录码不存在');
        await saveCodes(config, rest);
        return ok({ message: '登录码已删除' });
      }
      if (req.method === 'PUT' && route === '/api/admin/account') {
        const input = await body(req);
        if (typeof input.newPassword !== 'string' || input.newPassword.length < 8 || input.newPassword.length > 128) return fail(400, '新管理密码须为 8 至 128 位');
        const config = await settings();
        if (!await verifyPassword(input.currentPassword, config.admin_password)) return fail(401, '当前管理密码不正确');
        await db('/ydz_settings?id=eq.true', { method: 'PATCH', body: JSON.stringify({ admin_password: await makePassword(input.newPassword), updated_at: new Date().toISOString() }) });
        await db('/ydz_sessions?session_type=eq.admin', { method: 'DELETE' });
        return ok({ message: '管理密码已更新，请重新登录' });
      }
      if (req.method === 'GET' && route === '/api/admin/export.csv') {
        const rows = await db('/ydz_results?select=*&order=created_at.desc&limit=100000');
        const header = ['结果ID', '测评编号', '结果', '提交时间', '评分', '反馈', '答案', '选项'];
        const csv = [header, ...rows.map((x: any) => [x.id, x.quiz_id, x.result_label, x.created_at, x.rating || '', x.feedback, x.answers.join('|'), x.choices.join('|')])].map(row => row.map(csvCell).join(',')).join('\r\n');
        return new Response('\uFEFF' + csv, { headers: { ...cors, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="youdianzhun-results.csv"', 'Cache-Control': 'no-store' } });
      }
      const deleteMatch = route.match(/^\/api\/admin\/results\/([A-Za-z0-9_-]+)$/);
      if (req.method === 'DELETE' && deleteMatch) {
        await db(`/ydz_results?id=eq.${deleteMatch[1]}`, { method: 'DELETE' });
        return ok({ message: '结果已删除' });
      }
    }
    return fail(404, '接口不存在');
  } catch (error) {
    console.error(error);
    return fail((error as any).status || 500, (error as any).status ? (error as Error).message : '服务器暂时无法处理请求');
  }
});
