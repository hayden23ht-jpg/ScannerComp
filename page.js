'use client';

import { useEffect, useMemo, useState } from 'react';

function money(v) {
  return Number(v || 0).toLocaleString(undefined, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  });
}

function score(ask, raw, psa10) {
  if (!ask || !raw) return { word: 'READY', cls: 'maybe', note: 'Type a card and seller price.' };
  const ratio = ask / raw;
  const psaSpread = psa10 && raw ? psa10 / raw : 0;

  if (ratio <= 0.6) return { word: 'BUY', cls: 'buy', note: 'Great deal. Under 60% of market.' };
  if (ratio <= 0.75) return { word: 'BUY', cls: 'buy', note: 'Good margin. Buy if condition is clean.' };
  if (ratio <= 0.9 && psaSpread >= 2.5) return { word: 'GRADE?', cls: 'maybe', note: 'Only buy if it looks like a PSA 10.' };
  if (ratio <= 0.9) return { word: 'MAYBE', cls: 'maybe', note: 'Thin margin. Try to negotiate lower.' };
  return { word: 'PASS', cls: 'pass', note: 'Too close to market. Skip unless bundled.' };
}

export default function Page() {
  const [q, setQ] = useState('');
  const [ask, setAsk] = useState('');
  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const h = localStorage.getItem('scanguard-simple-history');
    if (h) setHistory(JSON.parse(h));
  }, []);

  useEffect(() => {
    localStorage.setItem('scanguard-simple-history', JSON.stringify(history));
  }, [history]);

  const askNum = Number(ask || 0);
  const decision = score(askNum, card?.raw, card?.psa10);

  const stats = useMemo(() => {
    const raw = card?.raw || 0;
    const profit = raw - askNum;
    const target = raw * .7;
    return { profit, target };
  }, [card, askNum]);

  async function scan() {
    setErr('');
    setCard(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/pricecharting?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Not found');
      setCard(data);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  function save() {
    if (!card) return;
    setHistory([{
      id: Date.now(),
      name: card.name,
      ask: askNum,
      raw: card.raw,
      profit: stats.profit,
      score: decision.word
    }, ...history].slice(0, 10));
  }

  return (
    <main className="screen">
      <div className="app">
        <div className="top">
          <div className="brand">ScanGuard</div>
          <div>Show Mode</div>
        </div>

        <section className="panel">
          <h1>Scan. Decide. Buy.</h1>
          <p className="sub">Fast PriceCharting deal checks for your phone.</p>

          <div className="field">
            <label>Card</label>
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && scan()}
              placeholder="Charizard ex 199/165"
              autoCapitalize="words"
            />
          </div>

          <div className="field">
            <label>Seller Wants</label>
            <input
              className="ask"
              inputMode="decimal"
              value={ask}
              onChange={e => setAsk(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="$"
            />
          </div>

          <button className="scan" onClick={scan} disabled={loading}>
            {loading ? 'SCANNING...' : 'SCAN DEAL'}
          </button>

          {err && <div className="error">{err}</div>}

          {card && (
            <div className="result">
              <p className="cardname">{card.name}</p>
              <p className="set">{card.set || 'Pokémon Card'}</p>

              <div className="decision">
                <div className={`word ${decision.cls}`}>{decision.word}</div>
                <p className="note">{decision.note}</p>
              </div>

              <div className="grid">
                <div className="box"><span>Raw</span><strong>{money(card.raw)}</strong></div>
                <div className="box"><span>Ask</span><strong>{money(askNum)}</strong></div>
                <div className="box"><span>Target</span><strong>{money(stats.target)}</strong></div>
                <div className="box"><span>Profit</span><strong>{money(stats.profit)}</strong></div>
                <div className="box"><span>PSA 9</span><strong>{money(card.psa9)}</strong></div>
                <div className="box"><span>PSA 10</span><strong>{money(card.psa10)}</strong></div>
              </div>

              <button className="save" onClick={save}>Save Deal</button>
            </div>
          )}

          {history.length > 0 && (
            <div className="history">
              <h2>Last Deals</h2>
              {history.map(x => (
                <div className="item" key={x.id}>
                  <div className="itemtop">
                    <strong>{x.name}</strong>
                    <span className={x.score === 'BUY' ? 'buy' : x.score === 'PASS' ? 'pass' : 'maybe'}>{x.score}</span>
                  </div>
                  <div className="small">Ask {money(x.ask)} • Raw {money(x.raw)} • Profit {money(x.profit)}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        <p className="footer">Tip: search with card number for better matches. Example: “Charizard ex 199/165”.</p>
      </div>
    </main>
  );
}
