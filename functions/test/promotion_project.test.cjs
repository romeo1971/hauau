const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

// Evaluate the actual options selection, stopping before SDK initialization.
const client = readFileSync(join(__dirname, '../../web/promotion-client.js'), 'utf8');
const selection = client.slice(client.indexOf('let options;'), client.indexOf('const app=initializeApp'));
const select = new vm.Script('(async () => {' + selection + '\nreturn options.projectId;})()');
function project({build, frame, hosting, hostname='127.0.0.1'}) {
  return select.runInNewContext({
    document: {getElementById: id => id === 'hauau-firebase-release' && build ?
      {textContent: JSON.stringify({options: {projectId:build}})} : null},
    location: {hostname},
    window: {frameElement: frame && {getAttribute: () => JSON.stringify({projectId:frame})}},
    fetch: async () => ({ok:!!hosting, json:async () => ({projectId:hosting})}),
  });
}

test('direct static access uses the release project and debug frames still work', async () => {
  for (const build of ['hauau-dev', 'hauau-prod']) {
    for (const hostname of ['127.0.0.1', 'localhost', '[::1]']) {
      assert.equal(await project({build, hostname}), build);
      assert.equal(await project({frame:build, hostname}), build);
    }
    assert.equal(await project({build, hosting:build, hostname:'shop.example'}), build);
  }
  assert.equal(await project({}), 'hauau-dev');
});

test('conflicting hosting and frame projects fail before Firebase starts', async () => {
  const build = 'hauau-prod';
  await assert.rejects(project({build, frame:'hauau-dev'}), /firebase-config-mismatch/);
  await assert.rejects(project({build, hosting:'hauau-dev', hostname:'shop.example'}), /firebase-config-mismatch/);
  await assert.rejects(project({build:'invalid'}), /firebase-config-missing/);
});
