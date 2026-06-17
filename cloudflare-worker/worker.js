// Cloudflare Worker — прокси для эмбеддингов KeyBalance
// Обходит региональные блокировки OpenAI/OpenRouter с серверов в РФ

export default {
  async fetch(request) {
    // Разрешаем только POST
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Proxy-Key',
        }
      });
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
    }

    // Простая проверка ключа (чтобы никто посторонний не использовал ваш прокси)
    const proxyKey = request.headers.get('X-Proxy-Key');
    if (proxyKey !== 'kb-embed-2024-secret') {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }

    try {
      const body = await request.text();
      const authHeader = request.headers.get('Authorization');

      // Пересылаем запрос в OpenRouter от имени Cloudflare (не из РФ)
      const response = await fetch('https://openrouter.ai/api/v1/embeddings', {
        method: 'POST',
        headers: {
          'Authorization': authHeader,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://keybalance.site',
          'X-Title': 'KeyBalance Agent'
        },
        body: body
      });

      const data = await response.text();
      
      return new Response(data, {
        status: response.status,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
};
