/**
 * ============================================================================
 * G-DEEP ULTRA · CLOUDFLARE WORKER (FREE TIER — 0đ / 100,000 req/day)
 * ============================================================================
 * Nhiệm vụ:
 * 1. Xác thực License Key (accountCode + authToken) trực tiếp với Apps Script.
 * 2. Cache kết quả xác thực hợp lệ ở Edge Cache / KV (120s) để phản hồi <20ms.
 * 3. Tách và tải động phần lõi G-Deep Ultra (Swarm 30, TPM Coordinator, Prompts)
 *    chỉ khi License hợp lệ (chặn F12 / Ctrl+S lấy cắp lõi Ultra).
 * 4. Route /vps-sync (KV + Bearer Auth + E2E AES-256-GCM) đồng bộ động URL & Token từ Kaggle GPU VPS.
 * ============================================================================
 */

const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbzE7RqHuRJj9P7W4Wz_C2OHk9Iusgs20OOIzvY2RYZqTQSPomGPSMMj5Vpvfr5yqXe2/exec';

const LICENSE_CACHE_TTL_SEC = 120;

const ULTRA_CORE_PAYLOAD = Object.freeze({
  version: '2026.12.2-autonomous-24x7',
  swarm: Object.freeze({
    ULTRA_ONLY: true,
    EXCLUDE_TIERS: ['gdeep-pro-tier', 'gdeep-lite-tier'],
    TOTAL_AGENTS: 30,
    PASS_SCORE_REQUIRED: 100,
    MAX_REWORK_ROUNDS: 4,
    MAX_SPEED_CONCURRENCY: 15,
    ZERO_WASTE_DISCUSSION: true,
    STRICT_GATE_STOP_ON_FAIL: true,
    MAIN_MODEL_FINAL_SYNTHESIS: true,
    ENABLE_WORKER_DISCUSSION: true,
    WORKER_THINKING_LEVEL: 'high',
    WORKER_MODEL: 'gemini-3.5-flash-lite',
    AUDITOR_MODEL: 'gemini-decision-1',
    MAIN_MODEL_MAP: {
      low: 'gemini-3.5-flash-lite',
      medium: 'gemini-3.6-flash',
      high: 'gemini-3.8-flash',
      xhigh: 'gemini-4-hydrogen',
    },
  }),
  tpmCoordinator: Object.freeze({
    AG_FREE_TIER_TPM_LIMIT: 92000,
    TPM_WINDOW_MS: 60000,
    MAX_AG_BATCH_FILE_CHARS: 22000,
    MAX_AG_INLINE_IMAGES: 4,
    MAX_PRIOR_TOKENS: 32000,
    AG_RECENT_BUDGET: 24000,
    TPM_WAVE_FLOOR_MS: 24000,
    MAX_IMMORTAL_WAVES: 3,
    MAX_TOOL_RESULT_CHARS: 24000,
    MAX_BATCH_RESULT_CHARS: 48000,
  }),
  prompts: Object.freeze({
    claudeCodeEngine: [
      'NGUYÊN TẮC TỰ TRỊ CLAUDE CODE (ULTRA CORE):',
      '1. Explore -> Plan -> Execute -> Verify -> Self-Heal: Luôn đọc & kiểm tra tệp/môi trường/API thực tế trước khi sửa hoặc kết luận; tuyệt đối không đoán đường dẫn hoặc dữ liệu.',
      '2. Chỉnh sửa phẫu thuật & Kiểm chứng thực tế: Sau khi tạo hoặc sửa mã, BẮT BUỘC chạy test/linter/python/node hoặc kiểm tra lại tệp/HTTP endpoint để chứng minh kết quả hoạt động 100%. Nếu lỗi, tự đọc stderr/status, sửa tận gốc và kiểm chứng lại.',
      '3. Không hỏi xác nhận vụn vặt: Tự chủ hoàn thành trọn vẹn từ đầu đến cuối trước khi báo cáo. Chỉ các thao tác CRITICAL (xóa file, phần cứng, HTTP ghi dữ liệu, mật khẩu) mới qua cổng xác nhận Hellgate.',
    ].join('\n'),
    realTimeAdaptive:
      'TỰ DO LỰA CHỌN CÔNG CỤ REAL-TIME: Toàn bộ hệ sinh thái công cụ (Code Execution, Google Search, URL Context, Sandbox Filesystem, Browser Bridge, Code Intelligence, Terminal, Sub-Agent Swarm 30, Isolated Browser Test, Image Gen, HTTP API, MCP, Memory) đều đã mở sẵn. Bạn TỰ QUYẾT ĐỊNH theo thời gian thực xem tác vụ hiện tại có cần gọi công cụ nào hay không.',
    deepReasoning:
      'Thực hiện suy luận có hệ thống trước khi trả lời. Vận dụng trực tiếp năng lực thực thi mã, đọc/ghi tệp trong /workspace/, tìm kiếm web và các công cụ cầu nối nội tại của G-Deep Ultra để kiểm chứng kết quả thực tế. TUYỆT ĐỐI KHÔNG in thẻ <think> ra câu trả lời chính thức.',
    oneClickWorkflows: {
      pdf_multi:
        '/plan /swarm /research Hãy kích hoạt quy trình Tự Trị phân tích nhiều file PDF/tài liệu: (1) Kiểm tra toàn bộ file đã đính kèm hoặc trong /workspace/uploads/ và thư mục cục bộ đang gắn; (2) Dùng Python/Sandbox tách trích xuất toàn văn có cấu trúc, giữ nguyên số liệu & trích dẫn nguồn; (3) Điều phối Swarm đối chiếu chéo thông tin giữa các tài liệu, phát hiện điểm mâu thuẫn và tổng hợp thành báo cáo phân tích hoàn chỉnh kèm bảng so sánh và file kết quả trong /workspace/.',
      teacher_lesson:
        '/plan /swarm /doc Hãy kích hoạt quy trình Tự Trị soạn giáo án & ngân hàng đề thi chuẩn sư phạm: (1) Đọc tài liệu/chương trình nguồn đính kèm (nếu có) hoặc hỏi nhanh môn học/khối lớp nếu chưa cung cấp; (2) Xây dựng giáo án chi tiết theo mục tiêu năng lực, tiến trình lên lớp, hoạt động tương tác; (3) Tạo bộ đề thi/câu hỏi trắc nghiệm & tự luận phân hóa 4 mức độ (Nhận biết - Thông hiểu - Vận dụng - Vận dụng cao) kèm đáp án giải thích chi tiết và xuất file hoàn chỉnh trong /workspace/.',
      code_audit:
        '/plan /architect /debug /review /test Hãy kích hoạt quy trình Tự Trị kiểm chứng code đa tệp: (1) Quét toàn bộ cấu trúc tệp trong /workspace/uploads/ hoặc thư mục cục bộ đang gắn; (2) Kiểm tra cú pháp (node --check / python3 -m py_compile), rà soát lỗ hổng bảo mật, lỗi logic, memory leak và xung đột luồng dữ liệu giữa các tệp; (3) Tự chạy test kiểm chứng, đề xuất hoặc thực hiện bản vá phẫu thuật và xuất báo cáo kiểm thử chi tiết 100/100.',
    },
  }),
});

function buildCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const rawAllowed = String(env?.ALLOWED_ORIGINS || '*').trim();
  let allowOrigin = '*';
  if (rawAllowed !== '*') {
    const allowedList = rawAllowed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    allowOrigin = allowedList.includes(origin) ? origin : allowedList[0] || '*';
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-GDeep-Account, X-GDeep-Token, X-Sync-Token',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonOut(data, status = 200, corsHeaders = {}, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

async function parsePayload(request) {
  const url = new URL(request.url);
  let body = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch (_) {
      body = {};
    }
  }
  const accountCode = String(
    body.accountCode ||
      url.searchParams.get('accountCode') ||
      request.headers.get('X-GDeep-Account') ||
      ''
  )
    .trim()
    .toUpperCase();
  const authToken = String(
    body.authToken ||
      url.searchParams.get('authToken') ||
      request.headers.get('X-GDeep-Token') ||
      ''
  ).trim();
  const pendingRef = String(body.pendingRef || url.searchParams.get('pendingRef') || '')
    .trim()
    .toUpperCase();
  return { accountCode, authToken, pendingRef };
}

async function verifyLicenseWithAppsScript(accountCode, authToken, pendingRef, env, ctx) {
  const cleanCode = String(accountCode || '').trim().toUpperCase();
  if (!cleanCode || cleanCode.length < 4 || !/^[A-Z0-9_]+$/.test(cleanCode)) {
    return {
      ok: false,
      isValid: false,
      isWhitelisted: false,
      error: 'INVALID_ACCOUNT_CODE',
      message: 'Mã tài khoản không hợp lệ.',
    };
  }

  // 1. Kiểm tra Edge Cache (Cloudflare Cache API - miễn phí 100%)
  const cacheKeyUrl = `https://cache.gdeep.internal/license/${encodeURIComponent(cleanCode)}/${encodeURIComponent(authToken || 'anon')}`;
  const cacheReq = new Request(cacheKeyUrl, { method: 'GET' });
  const edgeCache = caches.default;

  if (!pendingRef) {
    try {
      const cachedRes = await edgeCache.match(cacheReq);
      if (cachedRes) {
        const cachedData = await cachedRes.json();
        if (cachedData && cachedData.isValid && (!cachedData.expireTimestamp || cachedData.expireTimestamp > Date.now())) {
          return { ...cachedData, cacheHit: true };
        }
      }
    } catch (_) {}
  }

  // 2. Gọi xác thực trực tiếp tới Google Apps Script
  const appsScriptUrl = String(env?.APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const qs = new URLSearchParams({
    action: 'check',
    accountCode: cleanCode,
    authToken: authToken || '',
    _t: String(Date.now()),
  });
  if (pendingRef) qs.set('pendingRef', pendingRef);

  const upstreamRes = await fetch(`${appsScriptUrl}?${qs.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!upstreamRes.ok) {
    return {
      ok: false,
      isValid: false,
      error: 'UPSTREAM_ERROR',
      status: upstreamRes.status,
      message: `Apps Script trả về HTTP ${upstreamRes.status}`,
    };
  }

  const rawData = await upstreamRes.json();
  const isValid = Boolean(rawData?.isValid || rawData?.active || rawData?.isWhitelisted);
  const isAuthorized = rawData?.isAuthorized !== false;

  const result = {
    ok: Boolean(rawData?.ok !== false),
    accountCode: cleanCode,
    isValid: Boolean(isValid && isAuthorized),
    isWhitelisted: Boolean(rawData?.isWhitelisted),
    isAuthorized,
    plan: rawData?.plan || (isValid ? 'Ultra' : 'Free'),
    expireTimestamp: Number(rawData?.expireTimestamp || 0),
    renewalCount: Number(rawData?.renewalCount || 0),
    token: isAuthorized ? String(rawData?.token || '') : '',
    pendingPromo: rawData?.pendingPromo || null,
    verifiedAt: Date.now(),
    cacheHit: false,
  };

  // Chỉ cache khi License hợp lệ để tránh giữ trạng thái hết hạn
  if (result.isValid && ctx && typeof ctx.waitUntil === 'function') {
    const cacheResp = new Response(JSON.stringify(result), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${LICENSE_CACHE_TTL_SEC}`,
      },
    });
    ctx.waitUntil(edgeCache.put(cacheReq, cacheResp).catch(() => {}));
  }

  return result;
}


const AUTONOMOUS_REPORT_CACHE_URL = 'https://cache.gdeep.internal/autonomous/latest-report-v1';
const AUTONOMOUS_REPORT_TTL_SEC = 3600;

async function runAutonomousWorkerCycle(env, ctx, triggerSource = 'manual') {
  const appsScriptUrl = String(env?.APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const startedAt = Date.now();
  let statsData = null;
  let upstreamOk = false;
  let upstreamError = '';

  try {
    const res = await fetch(`${appsScriptUrl}?action=autonomous_stats&_t=${startedAt}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      statsData = await res.json();
      upstreamOk = Boolean(statsData?.ok);
      if (!upstreamOk) upstreamError = String(statsData?.error || 'STATS_NOT_OK');
    } else {
      upstreamError = `HTTP_${res.status}`;
    }
  } catch (err) {
    upstreamError = err?.message || 'FETCH_FAILED';
  }

  const funnel = statsData?.funnel || {
    totalAccounts: 0,
    activeUltra: 0,
    activeTrials: 0,
    paidUsers: 0,
    expiring24h: 0,
    expiredWinback: 0,
    withContact: 0,
    zaloQueueCount: 0,
    conversionRate: 0,
  };

  const insights = [];
  if (!upstreamOk) {
    insights.push(`Cảnh báo: Chưa đọc được autonomous_stats từ Apps Script (${upstreamError || 'chưa deploy bản .gs mới'}).`);
  } else {
    if (funnel.expiring24h > 0) {
      insights.push(`Có ${funnel.expiring24h} tài khoản dùng thử sắp hết hạn <24h — cần ưu tiên nhắc gia hạn.`);
    }
    if (funnel.zaloQueueCount > 0) {
      insights.push(`Có ${funnel.zaloQueueCount} Lead trong hàng đợi Zalo Queue đang chờ chăm sóc.`);
    }
    if (funnel.expiredWinback > 0) {
      insights.push(`Có ${funnel.expiredWinback} tài khoản hết hạn dùng thử chưa mua (đủ điều kiện mã WELCOME15).`);
    }
    if (funnel.totalAccounts > 0 && funnel.withContact < Math.ceil(funnel.totalAccounts * 0.3)) {
      insights.push(`Tỷ lệ để lại Zalo/Email còn thấp (${funnel.withContact}/${funnel.totalAccounts}) — tiếp tục giữ thanh nhắc Lead.`);
    }
    if (insights.length === 0) {
      insights.push('Hệ thống ổn định 24/7. Phễu chưa có điểm nghẽn khẩn cấp.');
    }
  }

  const report = {
    ok: true,
    service: 'gdeep-ultra-worker',
    version: ULTRA_CORE_PAYLOAD.version,
    triggerSource,
    upstreamOk,
    upstreamError: upstreamError || null,
    latencyMs: Date.now() - startedAt,
    generatedAt: Date.now(),
    generatedAtIso: new Date().toISOString(),
    funnel,
    recentQueue: Array.isArray(statsData?.recentQueue) ? statsData.recentQueue : [],
    insights,
  };

  try {
    const cacheReq = new Request(AUTONOMOUS_REPORT_CACHE_URL, { method: 'GET' });
    const cacheResp = new Response(JSON.stringify(report), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${AUTONOMOUS_REPORT_TTL_SEC}`,
      },
    });
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(caches.default.put(cacheReq, cacheResp).catch(() => {}));
    } else {
      await caches.default.put(cacheReq, cacheResp).catch(() => {});
    }
  } catch (_) {}

  return report;
}

async function getLatestAutonomousReport(env, ctx) {
  try {
    const cacheReq = new Request(AUTONOMOUS_REPORT_CACHE_URL, { method: 'GET' });
    const cached = await caches.default.match(cacheReq);
    if (cached) {
      const data = await cached.json();
      if (data && data.ok) return { ...data, cacheHit: true };
    }
  } catch (_) {}
  return await runAutonomousWorkerCycle(env, ctx, 'on_demand');
}


// ============================================================================
// ANTI-429 GEMINI API KEY POOL & EXPONENTIAL BACKOFF PROXY (OPTIONAL)
// Cấu hình Secret trên Cloudflare: GEMINI_API_KEYS="key1,key2,key3"
// ============================================================================
async function handleGeminiProxy(request, env, cors) {
  if (request.method !== 'POST') {
    return jsonOut({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, cors);
  }
  const rawKeys = String(env?.GEMINI_API_KEYS || env?.GEMINI_API_KEY || '').trim();
  const keyPool = rawKeys.split(',').map(k => k.trim()).filter(Boolean);
  if (keyPool.length === 0) {
    return jsonOut({ ok: false, error: 'NO_SERVER_KEYS_CONFIGURED', message: 'Chưa cấu hình GEMINI_API_KEYS trên Cloudflare Secrets.' }, 503, cors);
  }
  let payload = {};
  try {
    payload = await request.json();
  } catch (_) {
    return jsonOut({ ok: false, error: 'INVALID_JSON' }, 400, cors);
  }
  const model = String(payload.model || 'gemini-2.5-flash').replace(/[^a-zA-Z0-9._-]/g, '');
  const body = payload.body || payload.contents ? { contents: payload.contents, ...(payload.generationConfig ? { generationConfig: payload.generationConfig } : {}) } : null;
  if (!body) {
    return jsonOut({ ok: false, error: 'MISSING_BODY' }, 400, cors);
  }

  const startIdx = Math.floor(Math.random() * keyPool.length);
  let lastStatus = 500;
  let lastText = '';

  for (let attempt = 0; attempt < Math.min(keyPool.length * 2, 6); attempt++) {
    const apiKey = keyPool[(startIdx + attempt) % keyPool.length];
    const targetUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const data = await res.json();
        return jsonOut({ ok: true, model, attempt: attempt + 1, data }, 200, cors);
      }
      lastStatus = res.status;
      lastText = await res.text();
      if (res.status === 429 || res.status === 503) {
        const backoffMs = Math.min(300 * Math.pow(2, attempt) + Math.floor(Math.random() * 150), 2500);
        await new Promise(r => setTimeout(r, backoffMs));
        continue;
      }
      break;
    } catch (err) {
      lastStatus = 502;
      lastText = err?.message || 'UPSTREAM_FETCH_ERROR';
    }
  }
  return jsonOut({ ok: false, error: 'GEMINI_UPSTREAM_FAILED', status: lastStatus, detail: lastText.slice(0, 400) }, lastStatus === 429 ? 429 : 502, cors);
}


// ============================================================================
// REAL-TIME VPS AUTO-SYNC ROUTE (/vps-sync & /api/vps-sync)
// Cấu hình trên Cloudflare Worker:
//   - KV Binding (khuyên dùng): GDEEP_VPS_SYNC_KV (hoặc VPS_SYNC_KV)
//   - Secret (bắt buộc):        GDEEP_SYNC_AUTH_TOKEN="<chuoi-bi-mat-manh>"
// Hỗ trợ:
//   - PUT / POST: Kaggle tự đẩy { endpoint, token, ... } hoặc payload E2E { encrypted, salt, iv, ct }
//   - GET:        G-Deep Ultra tự kéo về theo thời gian thực để khớp URL & Token động
//   - ?channel=<id>: Cô lập kênh đồng bộ theo tenant (mặc định: "default")
// ============================================================================
const VPS_SYNC_MAX_BYTES = 32 * 1024;
const VPS_SYNC_CACHE_TTL_SEC = 86400 * 7;

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function extractSyncAuthToken(request) {
  const auth = String(request.headers.get('Authorization') || '').trim();
  if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim();
  if (auth) return auth;
  return String(
    request.headers.get('X-Sync-Token') ||
      request.headers.get('X-GDeep-Token') ||
      ''
  ).trim();
}

function sanitizeSyncChannel(raw) {
  const clean = String(raw || 'default').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return clean ? clean.slice(0, 64) : 'default';
}

function getSyncKvBinding(env) {
  if (env?.GDEEP_VPS_SYNC_KV && typeof env.GDEEP_VPS_SYNC_KV.get === 'function') {
    return env.GDEEP_VPS_SYNC_KV;
  }
  if (env?.VPS_SYNC_KV && typeof env.VPS_SYNC_KV.get === 'function') {
    return env.VPS_SYNC_KV;
  }
  return null;
}

async function handleVpsSync(request, env, ctx, cors, url) {
  const expectedToken = String(env?.GDEEP_SYNC_AUTH_TOKEN || env?.VPS_SYNC_TOKEN || '').trim();
  if (!expectedToken) {
    return jsonOut(
      {
        ok: false,
        error: 'SYNC_TOKEN_NOT_CONFIGURED',
        message: 'Chưa cấu hình Secret GDEEP_SYNC_AUTH_TOKEN trên Cloudflare Worker.',
      },
      503,
      cors
    );
  }

  const providedToken = extractSyncAuthToken(request);
  if (!providedToken || !timingSafeEqualStr(providedToken, expectedToken)) {
    return jsonOut(
      {
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Thiếu hoặc sai Bearer Token đồng bộ VPS (GDEEP_SYNC_AUTH_TOKEN).',
      },
      401,
      cors
    );
  }

  const channel = sanitizeSyncChannel(url.searchParams.get('channel'));
  const kvKey = `vps_sync:${channel}`;
  const kv = getSyncKvBinding(env);
  const storage = kv ? 'kv' : 'edge_cache';
  const cacheReq = new Request(`https://cache.gdeep.internal/vps-sync/${encodeURIComponent(channel)}`, { method: 'GET' });

  if (request.method === 'GET') {
    let rawJson = null;
    try {
      if (kv) {
        rawJson = await kv.get(kvKey, 'text');
      } else if (typeof caches !== 'undefined' && caches.default) {
        const cached = await caches.default.match(cacheReq);
        if (cached) rawJson = await cached.text();
      }
    } catch (_) {
      rawJson = null;
    }

    if (!rawJson) {
      return jsonOut(
        {
          ok: false,
          error: 'NO_SYNC_DATA',
          channel,
          storage,
          message: 'Chưa có thông tin Endpoint/Token nào được đẩy lên kênh này.',
        },
        404,
        cors
      );
    }

    return new Response(rawJson, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-GDeep-Sync-Channel': channel,
        'X-GDeep-Sync-Storage': storage,
        ...cors,
      },
    });
  }

  if (request.method === 'PUT' || request.method === 'POST') {
    const rawBody = await request.text();
    if (!rawBody || rawBody.length > VPS_SYNC_MAX_BYTES) {
      return jsonOut(
        {
          ok: false,
          error: rawBody ? 'PAYLOAD_TOO_LARGE' : 'EMPTY_BODY',
          message: rawBody ? 'Payload vượt quá giới hạn 32KB.' : 'Nội dung JSON trống.',
        },
        rawBody ? 413 : 400,
        cors
      );
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (_) {
      return jsonOut({ ok: false, error: 'INVALID_JSON', message: 'Body không phải JSON hợp lệ.' }, 400, cors);
    }

    if (!payload || typeof payload !== 'object') {
      return jsonOut({ ok: false, error: 'INVALID_PAYLOAD' }, 400, cors);
    }

    let toStoreObj = null;
    let isEncrypted = false;
    const now = Date.now();

    if (payload.encrypted === true) {
      if (
        typeof payload.iv !== 'string' || !payload.iv.trim() ||
        typeof payload.ct !== 'string' || !payload.ct.trim() ||
        (payload.salt !== undefined && typeof payload.salt !== 'string')
      ) {
        return jsonOut(
          { ok: false, error: 'INVALID_ENCRYPTED_PAYLOAD', message: 'Thiếu trường iv/ct hợp lệ cho payload E2E.' },
          400,
          cors
        );
      }
      isEncrypted = true;
      toStoreObj = {
        encrypted: true,
        ...(payload.salt ? { salt: payload.salt } : {}),
        iv: payload.iv,
        ct: payload.ct,
        updatedAt: Number(payload.updatedAt || now),
        serverUpdatedAt: now,
      };
    } else {
      const endpoint = String(payload.endpoint || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\/[a-zA-Z0-9._-]+(?::\d+)?(?:\/.*)?$/.test(endpoint)) {
        return jsonOut(
          { ok: false, error: 'INVALID_ENDPOINT', message: 'Trường endpoint phải là URL http(s):// hợp lệ.' },
          400,
          cors
        );
      }
      const token = String(payload.token || '').trim();
      if (!token) {
        return jsonOut(
          { ok: false, error: 'MISSING_TOKEN', message: 'Thiếu trường token (Bearer Token của VPS).' },
          400,
          cors
        );
      }
      toStoreObj = {
        name: String(payload.name || 'Kaggle GPU VPS').trim().slice(0, 80),
        endpoint,
        token,
        role: String(payload.role || 'gpu').trim().slice(0, 32),
        ...(payload.port ? { port: Number(payload.port) } : {}),
        ...(payload.authHeader ? { authHeader: String(payload.authHeader).trim().slice(0, 48) } : {}),
        updatedAt: Number(payload.updatedAt || now),
        serverUpdatedAt: now,
      };
    }

    const storedStr = JSON.stringify(toStoreObj);

    if (kv) {
      await kv.put(kvKey, storedStr);
    } else if (typeof caches !== 'undefined' && caches.default) {
      const cacheResp = new Response(storedStr, {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${VPS_SYNC_CACHE_TTL_SEC}`,
        },
      });
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(caches.default.put(cacheReq, cacheResp).catch(() => {}));
      } else {
        await caches.default.put(cacheReq, cacheResp).catch(() => {});
      }
    }

    return jsonOut(
      {
        ok: true,
        channel,
        storage,
        encrypted: isEncrypted,
        updatedAt: toStoreObj.updatedAt,
        serverUpdatedAt: now,
        ...(isEncrypted ? {} : { endpoint: toStoreObj.endpoint, name: toStoreObj.name }),
      },
      200,
      cors
    );
  }

  return jsonOut({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, cors);
}


// ============================================================================
// VPS 24/7 KEEP-ALIVE PINGER & KAGGLE AUTO-WAKE (/vps-wake & Cron)
// Secrets tùy chọn để tự động gọi Kaggle API (kernels/push) khi GPU VPS ngủ:
//   - KAGGLE_USERNAME         : tên đăng nhập Kaggle
//   - KAGGLE_KEY              : API token Kaggle (kaggle.json -> key)
//   - KAGGLE_KERNEL_SLUG      : dạng "username/ten-notebook"
//   - GDEEP_WAKE_COOLDOWN_SEC : mặc định 900s (15 phút)
// ============================================================================
const VPS_WAKE_BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function readVpsSyncRecord(env, channel) {
  const kvKey = `vps_sync:${channel}`;
  const kv = getSyncKvBinding(env);
  const cacheReq = new Request(`https://cache.gdeep.internal/vps-sync/${encodeURIComponent(channel)}`, { method: 'GET' });
  let rawJson = null;
  try {
    if (kv) rawJson = await kv.get(kvKey, 'text');
    else if (typeof caches !== 'undefined' && caches.default) {
      const cached = await caches.default.match(cacheReq);
      if (cached) rawJson = await cached.text();
    }
  } catch (_) {}
  if (!rawJson) return null;
  try { return JSON.parse(rawJson); } catch (_) { return null; }
}

async function readVpsHealthRecord(env, channel) {
  const kv = getSyncKvBinding(env);
  const kvKey = `vps_health:${channel}`;
  const cacheReq = new Request(`https://cache.gdeep.internal/vps-health/${encodeURIComponent(channel)}`, { method: 'GET' });
  try {
    let raw = null;
    if (kv) raw = await kv.get(kvKey, 'text');
    else if (typeof caches !== 'undefined' && caches.default) {
      const cached = await caches.default.match(cacheReq);
      if (cached) raw = await cached.text();
    }
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

async function writeVpsHealthRecord(env, ctx, channel, data) {
  const payload = JSON.stringify(data);
  const kv = getSyncKvBinding(env);
  const kvKey = `vps_health:${channel}`;
  const cacheReq = new Request(`https://cache.gdeep.internal/vps-health/${encodeURIComponent(channel)}`, { method: 'GET' });
  try {
    if (kv) {
      await kv.put(kvKey, payload, { expirationTtl: 86400 * 7 });
    } else if (typeof caches !== 'undefined' && caches.default) {
      const resp = new Response(payload, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } });
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(caches.default.put(cacheReq, resp).catch(() => {}));
      else await caches.default.put(cacheReq, resp).catch(() => {});
    }
  } catch (_) {}
}

function getKaggleWakeConfig(env) {
  const username = String(env?.KAGGLE_USERNAME || '').trim();
  const key = String(env?.KAGGLE_KEY || '').trim();
  const slug = String(env?.KAGGLE_KERNEL_SLUG || '').trim();
  const cooldownSec = Math.max(120, Math.min(3600, Number(env?.GDEEP_WAKE_COOLDOWN_SEC) || 900));
  return { configured: Boolean(username && key && slug), username, key, slug, cooldownSec };
}

async function triggerKaggleKernelWake(env) {
  const cfg = getKaggleWakeConfig(env);
  if (!cfg.configured) {
    return { ok: false, skipped: true, reason: 'KAGGLE_API_NOT_CONFIGURED', message: 'Chưa cấu hình KAGGLE_USERNAME, KAGGLE_KEY, KAGGLE_KERNEL_SLUG trên Worker.' };
  }
  const isBearerToken = /^KGAT_/i.test(cfg.key);
  const authScheme = isBearerToken ? 'bearer' : 'basic';
  const auth = isBearerToken ? `Bearer ${cfg.key}` : ('Basic ' + btoa(`${cfg.username}:${cfg.key}`));
  const parts = cfg.slug.split('/');
  const owner = parts.length > 1 ? parts[0] : cfg.username;
  const kernelSlug = parts.length > 1 ? parts[1] : parts[0];

  // Pull existing kernel source so we NEVER overwrite the user's real notebook
  let text = '';
  let language = 'python';
  let kernelType = 'notebook';
  let title = '';
  try {
    const pullUrl = `https://www.kaggle.com/api/v1/kernels/pull?userName=${encodeURIComponent(owner)}&kernelSlug=${encodeURIComponent(kernelSlug)}`;
    const pullRes = await fetch(pullUrl, {
      method: 'GET',
      headers: { Authorization: auth, Accept: 'application/json', 'User-Agent': VPS_WAKE_BROWSER_UA },
    });
    if (!pullRes.ok) {
      return { ok: false, step: 'pull', authScheme, status: pullRes.status, error: (await pullRes.text()).slice(0, 240) };
    }
    const pulled = await pullRes.json();
    const blob = pulled?.blob || pulled;
    text = String(blob?.source || pulled?.source || '').trim();
    if (pulled?.metadata?.language) language = String(pulled.metadata.language).toLowerCase();
    if (pulled?.metadata?.kernelType) kernelType = String(pulled.metadata.kernelType).toLowerCase();
    if (pulled?.metadata?.title) title = String(pulled.metadata.title);
    if (!text) {
      return { ok: false, step: 'pull', authScheme, error: 'EMPTY_KERNEL_SOURCE' };
    }
  } catch (err) {
    return { ok: false, step: 'pull', authScheme, error: String(err?.message || err) };
  }

  try {
    const pushBody = {
      slug: `${owner}/${kernelSlug}`,
      text,
      language,
      kernelType,
      enableGpu: true,
      enableInternet: true,
      machineShape: 'NvidiaTeslaT4',
      isPrivate: true,
    };
    if (title) pushBody.newTitle = title;
    const pushRes = await fetch('https://www.kaggle.com/api/v1/kernels/push', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': VPS_WAKE_BROWSER_UA },
      body: JSON.stringify(pushBody),
    });
    const pushText = await pushRes.text();
    let pushJson = null;
    try { pushJson = JSON.parse(pushText); } catch (_) {}
    if (!pushRes.ok) {
      return { ok: false, step: 'push', authScheme, status: pushRes.status, error: pushText.slice(0, 240) };
    }
    return { ok: true, step: 'push', authScheme, status: pushRes.status, slug: `${owner}/${kernelSlug}`, versionNumber: pushJson?.versionNumber || null, url: pushJson?.url || null };
  } catch (err) {
    return { ok: false, step: 'push', authScheme, error: String(err?.message || err) };
  }
}

async function runVpsKeepAliveAndWake(env, ctx, options = {}) {
  const channel = sanitizeSyncChannel(options.channel || 'default');
  const forceWake = Boolean(options.forceWake);
  const allowWake = options.allowWake !== false;
  const triggerSource = String(options.triggerSource || 'manual');
  const now = Date.now();
  const prev = (await readVpsHealthRecord(env, channel)) || {};
  const rec = await readVpsSyncRecord(env, channel);
  const kCfg = getKaggleWakeConfig(env);

  let endpoint = '';
  let encrypted = false;
  if (rec) {
    if (rec.encrypted) {
      encrypted = true;
    } else if (typeof rec.endpoint === 'string' && /^https?:\/\//i.test(rec.endpoint)) {
      endpoint = rec.endpoint.replace(/\/+$/, '');
    }
  }

  let online = false;
  let latencyMs = null;
  let probeStatus = null;
  let probeError = null;
  if (endpoint) {
    const t0 = Date.now();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
    try {
      const res = await fetch(`${endpoint}/ping`, {
        method: 'GET',
        headers: { 'User-Agent': VPS_WAKE_BROWSER_UA, Accept: 'application/json' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      probeStatus = res.status;
      latencyMs = Date.now() - t0;
      online = res.ok;
    } catch (err) {
      probeError = String(err?.message || err);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } else {
    probeError = encrypted ? 'E2E_ENCRYPTED_NO_PLAINTEXT_ENDPOINT' : 'NO_SYNC_ENDPOINT';
  }

  let wakeResult = null;
  let lastWakeAt = Number(prev.lastWakeAt || 0);
  let lastWakeStatus = prev.lastWakeStatus || null;
  const consecutiveFailures = online ? 0 : (Number(prev.consecutiveFailures || 0) + 1);
  const cooldownMs = kCfg.cooldownSec * 1000;
  const canWakeByCooldown = forceWake || (now - lastWakeAt >= cooldownMs);

  if (!online && allowWake && kCfg.configured && (forceWake || consecutiveFailures >= 1) && canWakeByCooldown) {
    wakeResult = await triggerKaggleKernelWake(env);
    lastWakeAt = now;
    lastWakeStatus = wakeResult.ok ? 'woken' : (wakeResult.error || wakeResult.reason || 'wake_failed');
  }

  const health = {
    ok: true,
    channel,
    triggerSource,
    online,
    status: online ? 'online' : (encrypted ? 'encrypted_unknown' : 'sleeping'),
    endpoint: endpoint || null,
    probeStatus,
    probeError,
    latencyMs,
    consecutiveFailures,
    lastSyncUpdatedAt: rec?.updatedAt || null,
    autoWakeConfigured: kCfg.configured,
    wakeCooldownSec: kCfg.cooldownSec,
    lastWakeAt: lastWakeAt || null,
    lastWakeStatus,
    wakeResult,
    checkedAt: now,
  };
  await writeVpsHealthRecord(env, ctx, channel, health);
  return health;
}

async function handleVpsWake(request, env, ctx, cors, url) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const expectedToken = String(env?.GDEEP_SYNC_AUTH_TOKEN || env?.VPS_SYNC_TOKEN || '').trim();
  if (!expectedToken) {
    return jsonOut({ ok: false, error: 'SYNC_TOKEN_NOT_CONFIGURED', message: 'Chưa cấu hình Secret GDEEP_SYNC_AUTH_TOKEN trên Cloudflare Worker.' }, 503, cors);
  }
  const providedToken = extractSyncAuthToken(request);
  if (!providedToken || !timingSafeEqualStr(providedToken, expectedToken)) {
    return jsonOut({ ok: false, error: 'UNAUTHORIZED', message: 'Thiếu hoặc sai Bearer Token (GDEEP_SYNC_AUTH_TOKEN).' }, 401, cors);
  }
  const channel = sanitizeSyncChannel(url.searchParams.get('channel'));
  if (request.method === 'GET') {
    const cached = await readVpsHealthRecord(env, channel);
    const live = await runVpsKeepAliveAndWake(env, ctx, { channel, allowWake: false, triggerSource: 'get_status' });
    return jsonOut({ ...live, previousCheckAt: cached?.checkedAt || null }, 200, cors);
  }
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (_) {}
    const health = await runVpsKeepAliveAndWake(env, ctx, {
      channel,
      allowWake: true,
      forceWake: Boolean(body?.force),
      triggerSource: 'manual_wake',
    });
    return jsonOut(health, health.online ? 200 : (health.wakeResult?.ok ? 202 : 503), cors);
  }
  return jsonOut({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, cors);
}

export default {

  async fetch(request, env, ctx) {
    const cors = buildCorsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/api/health') {
      return jsonOut(
        {
          ok: true,
          service: 'gdeep-ultra-worker',
          version: ULTRA_CORE_PAYLOAD.version,
          endpoints: ['/api/health', '/api/verify-license', '/api/ultra-core', '/api/autonomous-report', '/api/autonomous-cycle', '/api/gemini-proxy', '/vps-sync', '/vps-wake'],
          timestamp: Date.now(),
        },
        200,
        cors
      );
    }

    if (path === '/api/verify-license') {
      const { accountCode, authToken, pendingRef } = await parsePayload(request);
      const verification = await verifyLicenseWithAppsScript(accountCode, authToken, pendingRef, env, ctx);
      const status = verification.ok ? 200 : verification.error === 'INVALID_ACCOUNT_CODE' ? 400 : 502;
      return jsonOut(verification, status, cors);
    }

    if (path === '/api/ultra-core') {
      const { accountCode, authToken, pendingRef } = await parsePayload(request);
      const verification = await verifyLicenseWithAppsScript(accountCode, authToken, pendingRef, env, ctx);

      if (!verification.ok) {
        return jsonOut(
          {
            ok: false,
            error: verification.error || 'VERIFY_FAILED',
            message: verification.message || 'Không thể xác thực tài khoản.',
          },
          verification.error === 'INVALID_ACCOUNT_CODE' ? 400 : 502,
          cors
        );
      }

      if (!verification.isValid) {
        return jsonOut(
          {
            ok: false,
            isValid: false,
            error: 'ULTRA_LICENSE_REQUIRED',
            message: 'Tài khoản chưa kích hoạt gói G-Deep Ultra hoặc đã hết hạn.',
            verification,
          },
          403,
          cors
        );
      }

      return jsonOut(
        {
          ok: true,
          isValid: true,
          verification,
          ultraCore: {
            ...ULTRA_CORE_PAYLOAD,
            issuedAt: Date.now(),
            leaseTtlMs: LICENSE_CACHE_TTL_SEC * 1000,
          },
        },
        200,
        cors
      );
    }

    if (path === '/api/autonomous-report') {
      const report = await getLatestAutonomousReport(env, ctx);
      return jsonOut(report, 200, cors);
    }

    if (path === '/api/gemini-proxy') {
      return await handleGeminiProxy(request, env, cors);
    }

    if (path === '/vps-sync' || path === '/api/vps-sync') {
      return await handleVpsSync(request, env, ctx, cors, url);
    }

    if (path === '/vps-wake' || path === '/api/vps-wake') {
      return await handleVpsWake(request, env, ctx, cors, url);
    }

    if (path === '/api/autonomous-cycle') {
      const report = await runAutonomousWorkerCycle(env, ctx, 'manual_trigger');
      return jsonOut(report, 200, cors);
    }

    return jsonOut({ ok: false, error: 'NOT_FOUND', path }, 404, cors);
  },

  async scheduled(event, env, ctx) {
    const src = `cron:${event?.cron || 'scheduled'}`;
    ctx.waitUntil(Promise.allSettled([
      runAutonomousWorkerCycle(env, ctx, src),
      runVpsKeepAliveAndWake(env, ctx, { channel: 'default', allowWake: true, triggerSource: src }),
    ]));
  },
};
