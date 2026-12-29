const test = require('node:test');
const assert = require('node:assert/strict');
const {refundServiceFunds,serviceRefundPosting} = require('../lib/marketWallet');

const wallet = {walletVersion:2, credits:50, creditsSpent:120, redeemableCredits:0, sellerDebtCents:40};
test('only the earned part of a failed service can settle a new seller debt', () => {
  for (const [earned, credits, redeemable, debt] of [[0,150,0,40], [20,130,0,20], [70,110,30,0]]) {
    const {changes:change,debtOffsetCents}=serviceRefundPosting(wallet,100,earned);
    assert.equal(debtOffsetCents,40-debt);
    assert.equal(change.credits-wallet.credits,100-debtOffsetCents);
    assert.equal(change.credits,credits);
    assert.equal(change.creditsSpent,20);
    assert.equal(change.redeemableCredits,redeemable);
    assert.equal(change.sellerDebtCents,debt);
  }
});
test('a refund cannot create more seller funds than were charged', () => {
  for (const invalid of [-1, 101, 9.5]) assert.throws(() => refundServiceFunds(wallet,100,invalid));
});
