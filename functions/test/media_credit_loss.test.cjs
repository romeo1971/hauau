const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mediaPrice}=require('../lib/mediaPricing');
const {roundedSaleFees}=require('../lib/mediaDirectFees');
const {sellerCartFees}=require('../lib/mediaPlatformCartAmounts');
const {postSellerFunds,mediaMinimumFeeCents,creditSaleCovered,creditSaleProceeds}=require('../lib/marketWallet');

test('credit-price warning matches the seller shortfall in single sales and baskets',()=>{
  assert.equal(mediaMinimumFeeCents,7);
  for(const [credits,net] of [[1,-6],[6,-1],[7,0],[8,1]]){
    const eur={price:credits/100,currency:'EUR'};
    assert.equal(mediaPrice(eur).credits,credits);
    assert.equal(mediaPrice({}, {...eur,enabled:true}).credits,credits);
    assert.equal(mediaPrice({price:1,currency:'USD',creditPriceEurCents:credits}).credits,credits);
    const line={id:'a',sellerId:'owner',gross:credits,royaltyMicros:0};
    const extra={id:'b',sellerId:'other',gross:10,royaltyMicros:0};
    const basket=sellerCartFees([line,extra]);
    const combined=sellerCartFees([line,{...extra,sellerId:'owner'}]);
    assert.equal(combined.get('a').commissionCents+combined.get('b').commissionCents,7);
    for(const fee of [roundedSaleFees(credits),basket.get('a')]){
      assert.equal(credits-fee.commissionCents,net);
      assert.equal(creditSaleProceeds(credits,fee),net);
      for(const balance of [0,10]){
        const seller={walletVersion:2,credits:balance+100,redeemableCredits:balance};
        assert.equal(creditSaleCovered(seller,net),balance+net>=0);
        assert.equal(creditSaleCovered({...seller,creditsFrozen:true},net),net>=0);
        assert.equal(creditSaleCovered({...seller,payoutsFrozen:true},net),balance+net>=0);
        const {changes}=postSellerFunds(seller,net,net);
        assert.equal(changes.sellerDebtCents,Math.max(0,-(balance+net)));
        assert.equal(changes.redeemableCredits,Math.max(0,balance+net));
        assert.equal(changes.credits,100+changes.redeemableCredits);
      }
    }
  }
});

test('credit coverage accounts for license rounding, old debt and the exact available balance',()=>{
  const profile={walletVersion:2,credits:100,redeemableCredits:1};
  const fee=roundedSaleFees(8,10001);
  const proceeds=creditSaleProceeds(8,fee);
  assert.equal(proceeds,-1);
  assert.equal(creditSaleCovered(profile,proceeds),true);
  assert.equal(creditSaleCovered({...profile,redeemableCredits:0},proceeds),false);
  const oldDebt={...profile,redeemableCredits:0,sellerDebtCents:20};
  assert.equal(creditSaleCovered(oldDebt,-1),false);
  assert.equal(creditSaleCovered(oldDebt,0),true);
  assert.equal(creditSaleCovered(oldDebt,1),true);
});
