export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get('q');

    if (!query) {
      return Response.json({ error: 'Type a card name first.' }, { status: 400 });
    }

    const token = process.env.PRICECHARTING_TOKEN;

    if (!token) {
      return Response.json({ error: 'Missing PRICECHARTING_TOKEN in Vercel Environment Variables.' }, { status: 500 });
    }

    const url = new URL('https://www.pricecharting.com/api/product');
    url.searchParams.set('t', token);
    url.searchParams.set('q', query);

    const res = await fetch(url, { cache: 'no-store' });
    const data = await res.json();

    const product = data?.products?.[0] || data;

    if (!product || product.status === 'error') {
      return Response.json({ error: 'Card not found. Try adding set name or card number.' }, { status: 404 });
    }

    const usd = (v) => {
      const n = Number(v || 0);
      return n > 0 ? Math.round((n / 100) * 100) / 100 : 0;
    };

    return Response.json({
      name: product['product-name'] || query,
      set: product['console-name'] || '',
      raw: usd(product['loose-price']),
      psa9: usd(product['graded-price']),
      psa10: usd(product['manual-only-price']),
      yearlySales: product['sales-volume'] || ''
    });
  } catch (err) {
    return Response.json({ error: 'Scanner error. Try again.' }, { status: 500 });
  }
}
