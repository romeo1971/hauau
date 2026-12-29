import { onRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function fetchText(url: string): Promise<string> {
  const r = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,de;q=0.8',
      Referer: 'https://x.com/',
    },
    redirect: 'error',
  });
  return r.ok ? r.text() : '';
}

function postUrl(raw:unknown) {
  if(typeof raw!=='string')return;
  const match=raw.trim().match(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,32}|i\/web)\/status\/(\d+)(?:[/?#].*)?$/i);
  return match?{url:'https://x.com/'+match[1]+'/status/'+match[2],id:match[2]}:undefined;
}

function extractThumb(html: string): string | null {
  const mOg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (mOg && mOg[1]) return mOg[1];
  const mTw = html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
  if (mTw && mTw[1]) return mTw[1];
  return null;
}

// This compatibility endpoint knows only the public status, never an avatar.
// Keep the preview at its source. No independent copy or access grant survives.
function imageUrl(raw:unknown,legacy=false) {
  if(typeof raw!=='string')return;
  let url:URL;
  try{url=new URL(raw.replace(/&amp;/g,'&'));}catch{return;}
  if(url.protocol!=='https:'||url.port||url.username||url.password)return;
  if(/^(?:pbs|abs|video|ton|p)\.twimg\.com$/.test(url.hostname))return url.href;
  // An old client can finish displaying a URL it already holds. Storage
  // itself verifies the existing signature. Never mint or extend one here.
  if(!legacy||!(url.searchParams.has('Signature')||url.searchParams.has('X-Goog-Signature')))return;
  const bucket=admin.storage().bucket().name;
  const path=url.hostname==='storage.googleapis.com'&&url.pathname.startsWith('/'+bucket+'/')
    ? url.pathname.slice(bucket.length+1):url.hostname===bucket+'.storage.googleapis.com'?url.pathname:'';
  return /^\/social\/x\/\d+\.jpg$/.test(path)?url.href:undefined;
}

export const xThumb = onRequest({ cors: true, region: 'us-central1', timeoutSeconds: 20 }, async (req, res) => {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET'&&req.method!=='HEAD'){res.sendStatus(405);return;}
  try {
    // Proxy raw image when ?img=... is provided
    if (req.query.img!==undefined) {
      const img=imageUrl(req.query.img,true);
      if(!img){res.status(400).json({error:'invalid image'});return;}
      try {
        const r = await fetch(img, {
          headers: {
            'User-Agent': UA,
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            Referer: 'https://x.com/',
          },
          redirect: 'error',
        });
        if (!r.ok) {
          res.status(r.status || 502).send('bad gateway');
          return;
        }
        const ct=r.headers.get('content-type')?.split(';')[0].trim();
        if(!ct||!/^image\/(?:jpeg|png|webp|gif|avif|apng)$/i.test(ct)){
          res.sendStatus(415);return;
        }
        res.setHeader('content-type', ct);
        const buf = Buffer.from(await r.arrayBuffer());
        res.status(200).send(buf);
        return;
      } catch {
        res.status(502).json({ error: 'proxy failed' });
        return;
      }
    }

    const post=postUrl(req.query.url);
    if (!post) {
      res.status(400).json({ error: 'invalid url' });
      return;
    }
    const {url,id}=post;
    // 0) Unofficial CDN JSON (stabil: liefert photos/video_poster)
    try {
      const cdn = await fetch(`https://cdn.syndication.twimg.com/tweet?id=${encodeURIComponent(id)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://x.com/' },
        redirect:'error',
      });
      if (cdn.ok) {
        const j: any = await cdn.json();
        const title=typeof j?.text==='string' ? j.text.trim() : undefined;
        const thumb=imageUrl(j?.photos?.[0]?.url)??imageUrl(j?.video_poster);
        if (thumb) {
          res.status(200).json({thumb,title:title||undefined});
          return;
        }
      }
    } catch {}
    // 1) Versuche direkt die Statusseite
    try {
      const html = await fetchText(url);
      const thumb=imageUrl(extractThumb(html));
      const mTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
      const title = mTitle && mTitle[1] ? mTitle[1] : null;
      if (thumb) {
        res.status(200).json({thumb,title:title||undefined});
        return;
      }
    } catch {}
    // 2) publish.oembed (liefert oft nur HTML, aber manchmal Bilder in Cards)
    try {
      const o = await fetch(`https://publish.twitter.com/oembed?url=${encodeURIComponent(url)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        redirect:'error',
      });
      if (o.ok) {
        const j: any = await o.json();
        const html = String(j?.html || '');
        // Schätze Bild-URL aus eingebetteten img (falls vorhanden)
        const mImg = html.match(/<img[^>]+src=["']([^"']+)["']/i);
        const thumb=imageUrl(mImg?.[1]);
        if (thumb) {
          // Versuch, Titel zu schätzen: entferne Tags aus HTML
          const txt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          res.status(200).json({thumb,title:txt||undefined});
          return;
        }
      }
    } catch {}
    // 3) Fallback: r.jina.ai statisches HTML
    try {
      const jinaUrl = `https://r.jina.ai/http://${url.replace(/^https?:\/\//, '')}`;
      const r = await fetch(jinaUrl, {headers:{'User-Agent':UA,Accept:'text/html'},redirect:'error'});
      if (r.ok) {
        const html = await r.text();
        const thumb=imageUrl(extractThumb(html));
        const mTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
          || html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
          || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
        const title = mTitle && mTitle[1] ? mTitle[1] : null;
        if (thumb) {
          res.status(200).json({thumb,title:title||undefined});
          return;
        }
      }
    } catch {}
    res.status(404).json({ error: 'thumb not found' });
  } catch {
    res.status(500).json({ error: 'internal error' });
  }
});


