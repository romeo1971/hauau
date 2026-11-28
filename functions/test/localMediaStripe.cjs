const {randomUUID} = require('node:crypto');

function localMediaStripe() {
  const sessions = new Map(), keys = new Map(), refunds = new Map();
  const adapter = {
    checkout:{sessions:{
      async create(params, options) {
        if (keys.has(options.idempotencyKey)) return {...sessions.get(keys.get(options.idempotencyKey))};
        const id = 'cs_local_' + randomUUID();
        const price = params.line_items[0].price_data;
        const row = {id, url:'https://checkout.invalid/' + id, metadata:params.metadata,
          amount_total:params.line_items.reduce((total,line)=>total+line.price_data.unit_amount*line.quantity,0), currency:price.currency, status:'open', payment_status:'unpaid',
          created:Math.floor(Date.now()/1000), expires_at:params.expires_at};
        keys.set(options.idempotencyKey,id);
        sessions.set(id,row);
        return {...row};
      },
      async retrieve(id) {if (!sessions.has(id)) throw Error('Unknown session'); return {...sessions.get(id)};},
      async expire(id) {
        const row = sessions.get(id);
        if (row.status !== 'open') throw Error('Session already closed');
        Object.assign(row,{status:'expired',url:null});
        return {...row};
      },
      async *list({created}) {
        for (const row of sessions.values()) if (row.created>=created.gte && row.created<=created.lte) yield {...row};
      },
    }},
    paymentIntents:{async retrieve(intent) {
      const row = [...sessions.values()].find(s=>s.payment_intent===intent);
      if(!row) throw Error('Unknown payment intent');
      return {id:intent,latest_charge:{id:'ch_'+row.id,created:row.created,paid:true,amount:row.amount_total,currency:row.currency,
        balance_transaction:{id:'txn_'+row.id,amount:row.amount_total,currency:'eur',fee:31}}};
    }},
    refunds:{
      async *list({payment_intent}) {for (const row of refunds.values()) if (row.payment_intent===payment_intent) yield {...row};},
      async create(data, options) {
        if (!refunds.has(options.idempotencyKey)) refunds.set(options.idempotencyKey,{...data,id:'re_'+randomUUID(),status:'succeeded'});
        return {...refunds.get(options.idempotencyKey)};
      },
    },
  };
  function pay(id) {
    const row = sessions.get(id);
    if (row.status !== 'open') throw Error('Session already closed');
    Object.assign(row,{status:'complete',payment_status:'paid',payment_intent:'pi_'+randomUUID(),url:null});
    return {...row};
  }
  return {adapter,client:()=>adapter,sessions,keys,refunds,pay};
}
function localMediaSeller() {
  const {publicSeller} = require('../lib/sellerDisclosure');
  const sellerDisclosure = publicSeller({kind:'trader',name:'Demo',street:'Ring 1',postalCode:'53111',
    city:'Bonn',country:'DE',email:'shop@example.invalid',phone:'+49228123'});
  return {sellerDisclosure,payoutsEnabled:true,stripeConnectAccountId:'acct_seller',displayName:sellerDisclosure.name,
    address:{street:sellerDisclosure.street,postalCode:sellerDisclosure.postalCode,city:sellerDisclosure.city,country:sellerDisclosure.country}};
}
module.exports = {localMediaStripe,localMediaSeller};
