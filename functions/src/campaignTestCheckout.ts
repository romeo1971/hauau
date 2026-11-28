import {HttpsError} from 'firebase-functions/v2/https';
import type Stripe from 'stripe';
import {mediaKey} from './mediaPricing';
import {projectStripeOrigin} from './stripeEnvironment';
import {documentExpansions,sessionDocument} from './campaignInvoices';
import {euroProcessingCents,processingDescription} from './campaignCartAmounts';

const invalid = () => new HttpsError('invalid-argument', 'Ungültiger Testwarenkorb.');
type Item = {position: number; name: string; cents: number; currency: string};

// This admin-only test never creates a media order, reservation or entitlement.
export async function campaignTestCheckout(stripe: Stripe, uid: string, origin: string, data: {
  id: string; items: Item[]; session?: string; expectedTotal?: number;
}, project: string) {
  if (!projectStripeOrigin(origin, project)) throw invalid();
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.id) ||
      !Array.isArray(data.items) || !data.items.length || data.items.length > 4) throw invalid();
  const positions = new Set<number>();
  const paidCurrency = data.items.find(item => item?.cents > 0)?.currency;
  if (!paidCurrency || !/^[a-z]{3}$/.test(paidCurrency)) throw invalid();
  const lines = data.items.map(item => {
    if (!item || !Number.isInteger(item.position) || item.position < 1 || item.position > 4 ||
        positions.has(item.position) || typeof item.name !== 'string' || !item.name.trim() ||
        !Number.isSafeInteger(item.cents) || item.cents < 0 || item.cents > 99999999 ||
        (item.cents > 0 && item.currency !== paidCurrency) ||
        (paidCurrency === 'jpy' && item.cents % 100 !== 0)) throw invalid();
    positions.add(item.position);
    const amount = paidCurrency === 'jpy' ? item.cents / 100 : item.cents;
    return {quantity: 1, price_data: {currency: paidCurrency, unit_amount: amount,
      product_data: {name: 'Platz ' + item.position + ' · ' + item.name.trim().slice(0, 100)}}};
  });
  const amount = lines.reduce((sum, line) => sum + line.price_data.unit_amount, 0);
  if (!amount || (paidCurrency === 'eur' && amount < 50)) throw invalid();
  const reference = mediaKey(['admin-test', uid, origin, data.id, JSON.stringify(lines)]);
  const processing=euroProcessingCents(amount,paidCurrency);
  const back = origin + '/kasse.html?preview=' + data.id;
  let session: Stripe.Checkout.Session;
  if (data.session !== undefined) {
    if (!/^cs_test_[A-Za-z0-9]{1,200}$/.test(data.session)) throw invalid();
    session = await stripe.checkout.sessions.retrieve(data.session,{expand:documentExpansions});
  } else {
    if(processing&&data.expectedTotal!==amount+processing)throw invalid();
    session = await stripe.checkout.sessions.create({
      mode: 'payment', payment_method_types: ['card'], adaptive_pricing:{enabled:false}, line_items: [...lines,
        ...(processing?[{quantity:1,price_data:{currency:paidCurrency,unit_amount:processing,product_data:{name:processingDescription}}}]:[])],
      invoice_creation:{enabled:true},
      metadata: {type: 'hauau_admin_test', reference, pricing:'eur-order-v1'},
      success_url: back + '&test_session={CHECKOUT_SESSION_ID}', cancel_url: back
    }, {idempotencyKey: 'eur-order-v1-'+reference});
  }
  if (session.livemode !== false || session.metadata?.type !== 'hauau_admin_test' ||
      session.metadata.reference !== reference || session.amount_total !== amount+(session.metadata.pricing==='eur-order-v1'?processing:0) ||
      session.currency !== paidCurrency) throw invalid();
  if (session.status === 'complete' && session.payment_status === 'paid') {
    const document=sessionDocument(session);
    return {paid:true,amountTotal:session.amount_total,currency:session.currency,...(document&&{documents:[document]}),
      ...(!document&&session.invoice_creation?.enabled&&{pending:true,...(!data.session&&{session:session.id})})};
  }
  if (!data.session && session.status === 'open' && session.url) return {url:session.url,quotedTotal:session.amount_total};
  throw new HttpsError('failed-precondition', 'Testzahlung offen oder abgelaufen. Bitte die Kasse über die Landingpage erneut öffnen.');
}
