import auth from '../_lib/auth.cjs';
import tutor from '../_lib/tutor.cjs';

const MAX_QUERY_LENGTH = 600;
const MAX_CACHED_PASSAGES = 8;

export function onRequestOptions({ request, env }) {
  const headers = auth.withCors(
    {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Accept, Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
      'Cache-Control': 'public, max-age=86400',
    },
    request,
    env,
  );
  return new Response(null, { status: 204, headers });
}

export async function onRequestPost({ request, env = {}, localRetriever = null, fetcher = fetch, llmStreamFn = null }) {
  const baseHeaders = auth.withCors(
    {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
    request,
    env,
  );
  const jsonReply = (body, status = 200) => {
    const h = new Headers(baseHeaders);
    h.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(body), { status, headers: h });
  };

  if (!auth.originAllowed(request, env)) {
    return jsonReply({ error: 'Origin not allowed.' }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonReply({ error: 'Invalid JSON request body.' }, 400);
  }

  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query || query.length > MAX_QUERY_LENGTH) {
    return jsonReply(
      { error: `Query must be between 1 and ${MAX_QUERY_LENGTH} characters.` },
      400,
    );
  }

  const deckId = typeof body?.deckId === 'string' && body.deckId.trim() ? body.deckId.trim() : null;
  const topK = Math.max(1, Math.min(Number(body?.topK) || 8, 16));
  const clientCachedPassages = Array.isArray(body?.cachedPassages)
    ? body.cachedPassages.slice(0, MAX_CACHED_PASSAGES)
    : [];

  let retrieval;
  try {
    if (localRetriever) {
      retrieval = localRetriever.retrieve(query, { topK, filterDeckId: deckId });
    } else if (env.SUPABASE_URL && (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY)) {
      retrieval = await tutor.retrieveHybridFromSupabase({
        query,
        deckId,
        topK,
        env,
        fetcher,
      });
    } else {
      return jsonReply(
        {
          error: 'Online tutor retrieval is not configured yet. Switch to offline local BM25 search.',
          code: 'TUTOR_UNCONFIGURED',
        },
        503,
      );
    }
  } catch (err) {
    return jsonReply(
      {
        error: err && err.message ? err.message : 'Tutor retrieval failed.',
        code: 'TUTOR_RETRIEVAL_ERROR',
      },
      503,
    );
  }

  const stream = tutor.createTutorSseStream({
    query,
    retrieval,
    clientCachedPassages,
    env,
    fetcher,
    llmStreamFn,
  });

  const sseHeaders = new Headers(baseHeaders);
  sseHeaders.set('Content-Type', 'text/event-stream; charset=utf-8');
  sseHeaders.set('Connection', 'keep-alive');
  sseHeaders.set('X-Accel-Buffering', 'no');
  sseHeaders.set('X-Tutor-Grounded', retrieval.grounded ? '1' : '0');

  return new Response(stream, { status: 200, headers: sseHeaders });
}
