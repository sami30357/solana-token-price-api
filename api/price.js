// Solana Token Price API — x402 paid endpoint for vAPI Call listing.
// GET /api/price?mint=<solana-mint-address> -> live price data from DexScreener.
// Price: 0.005 USDC on Base (eip155:8453), paid directly to the payout wallet.

const PAY_TO = "0x4A248BB8F721F9987CdfD7D95B681CD3635E1693";
const FACILITATOR = "https://x402.org/facilitator";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, PAYMENT-SIGNATURE",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS, ...extra },
  });
}

function offerFor(origin) {
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: `${origin}/api/price`,
      description:
        "Live Solana token price: USD price, 24h change, liquidity and market cap for any mint address. Query: ?mint=<address>",
      mimeType: "application/json",
      serviceName: "Solana Token Price API",
    },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount: "5000",
        asset: USDC_BASE,
        payTo: PAY_TO,
        maxTimeoutSeconds: 120,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
  };
}

async function tokenPrice(mint) {
  const r = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mint}`, {
    headers: { accept: "application/json" },
  });
  if (!r.ok) return null;
  const pairs = await r.json();
  if (!Array.isArray(pairs) || pairs.length === 0) return null;
  const p = pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  return {
    mint,
    symbol: p.baseToken?.symbol ?? null,
    name: p.baseToken?.name ?? null,
    priceUsd: p.priceUsd ? Number(p.priceUsd) : null,
    priceChange24hPct: p.priceChange?.h24 ?? null,
    liquidityUsd: p.liquidity?.usd ?? null,
    marketCapUsd: p.marketCap ?? p.fdv ?? null,
    volume24hUsd: p.volume?.h24 ?? null,
    dex: p.dexId ?? null,
    pairAddress: p.pairAddress ?? null,
    source: "dexscreener",
    asOf: new Date().toISOString(),
  };
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET(request) {
  const url = new URL(request.url);
  const offer = offerFor(url.origin);
  const encoded = request.headers.get("PAYMENT-SIGNATURE");
  if (!encoded) {
    return json(offer, 402, { "PAYMENT-REQUIRED": btoa(JSON.stringify(offer)) });
  }
  let payment;
  try {
    payment = JSON.parse(atob(encoded));
  } catch {
    return json({ error: "Invalid payment" }, 400);
  }
  const body = {
    x402Version: 2,
    paymentPayload: payment,
    paymentRequirements: offer.accepts[0],
  };
  const headers = { "content-type": "application/json" };
  const verify = await fetch(`${FACILITATOR}/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const verified = await verify.json().catch(() => ({}));
  if (!verify.ok || !verified.isValid) {
    return json({ error: "Payment verification failed" }, 402);
  }
  const settle = await fetch(`${FACILITATOR}/settle`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const settlement = await settle.json().catch(() => ({}));
  if (!settle.ok || !settlement.success) {
    return json({ error: "Payment settlement failed" }, 502);
  }
  const mint = url.searchParams.get("mint");
  if (!mint) {
    return json({ error: "Missing ?mint=<address>" }, 400, {
      "PAYMENT-RESPONSE": btoa(JSON.stringify(settlement)),
    });
  }
  const data = await tokenPrice(mint);
  if (!data) {
    return json({ error: "No trading pair found for this mint" }, 404, {
      "PAYMENT-RESPONSE": btoa(JSON.stringify(settlement)),
    });
  }
  return json(data, 200, { "PAYMENT-RESPONSE": btoa(JSON.stringify(settlement)) });
}
