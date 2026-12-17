const test = require('node:test');
const assert = require('node:assert/strict');
const { ShareEngine } = require('../src/share-engine');

test('safeFileName strips traversal and path separators', () => {
  const engine = new ShareEngine({});
  assert.equal(engine.safeFileName('../../secret.txt'), 'secret.txt');
  assert.equal(engine.safeFileName('..\\..\\secret.txt'), 'secret.txt');
  assert.equal(engine.safeFileName('..'), 'received-file');
});

test('safeFileName neutralizes Windows reserved names and control chars', () => {
  const engine = new ShareEngine({});
  assert.equal(engine.safeFileName('CON'), '_CON');
  assert.equal(engine.safeFileName('bad\u0000name.txt'), 'bad_name.txt');
});

test('history is bounded and invokes persistence hook', () => {
  let persisted = 0;
  const engine = new ShareEngine({}, { onHistory: () => persisted++ });
  for (let i = 0; i < 2005; i++) engine.record({ status: 'Success', index: i });
  assert.equal(engine.history.length, 2000);
  assert.equal(engine.history[0].index, 5);
  assert.equal(persisted, 2005);
});

test('PIN policy accepts exactly eight digits', () => {
  const engine = new ShareEngine({});
  assert.throws(() => engine.setPairingPin('1234'));
  assert.throws(() => engine.setPairingPin('1234567a'));
  engine.setPairingPin('12345678');
  assert.equal(Buffer.from(engine.settings.PairingSaltBase64, 'base64').length, 16);
  assert.equal(Buffer.from(engine.settings.PairingKeyVerifier, 'base64').length, 32);
});

test('device list rejects non-IP addresses and normalizes IPv4-mapped addresses', () => {
  const engine = new ShareEngine({});
  assert.throws(() => engine.addDevice('example.com', 'bad'));
  engine.addDevice('192.0.2.10', 'Test device');
  assert.equal(engine.getDevices()[0].ip, '192.0.2.10');
  assert.equal(engine.getDevices()[0].name, 'Test device');
});

test('blocked IP state survives through the settings hash list', () => {
  const engine = new ShareEngine({});
  engine.setBlocked('192.0.2.20', true);
  assert.equal(engine.isBlocked('192.0.2.20'), true);
  assert.equal(engine.settings.BlockedIpHashes.length, 1);
  engine.setBlocked('192.0.2.20', false);
  assert.equal(engine.isBlocked('192.0.2.20'), false);
});

test('sendOne rejects invalid destination IP before opening a socket', async () => {
  const engine = new ShareEngine({});
  await assert.rejects(() => engine.sendOne('/does/not/matter', 'not-an-ip'), /عنوان IP غير صالح/);
});

test('sendFiles rejects empty or oversized request batches', async () => {
  const engine = new ShareEngine({});
  await assert.rejects(() => engine.sendFiles([], ['192.0.2.1']), /اختر ملفاً/);
  await assert.rejects(() => engine.sendFiles(Array(501).fill('x'), ['192.0.2.1']), /500/);
  await assert.rejects(() => engine.sendFiles(['x'], Array(101).fill('192.0.2.1')), /100/);
});

test('CSV export escapes quotes, commas, newlines and spreadsheet formulas', () => {
  const { csvCell, toCsv } = require('../src/csv-utils');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell('=1+1'), "\"'=1+1\"");
  const csv = toCsv(['name','status'], [{ name: 'hello,world', status: '=HYPERLINK("x")' }]);
  assert.equal(csv, `\uFEFF"name","status"\r\n"hello,world","'=HYPERLINK(""x"")"`);
});

test('incoming decision timeout is configurable within safe bounds', () => {
  const engine = new ShareEngine({ RequestTimeoutSeconds: 3 });
  const timeoutMs = Math.max(5, Math.min(600, Number(engine.settings.RequestTimeoutSeconds) || 120)) * 1000;
  assert.equal(timeoutMs, 5000);
  const tooLong = new ShareEngine({ RequestTimeoutSeconds: 9999 });
  assert.equal(Math.max(5, Math.min(600, Number(tooLong.settings.RequestTimeoutSeconds) || 120)), 600);
});


test('device add/remove, block and PIN changes trigger settings persistence', () => {
  let saves = 0;
  const engine = new ShareEngine({}, { onSettingsChanged: () => saves++ });
  engine.addDevice('192.0.2.30', 'Desk');
  engine.setBlocked('192.0.2.30', true);
  engine.setBlocked('192.0.2.30', false);
  engine.setPairingPin('12345678');
  engine.removeDevice('192.0.2.30');
  assert.equal(saves, 5);
  assert.deepEqual(engine.settings.PeerIps, []);
  assert.deepEqual(engine.settings.TrustedIps || [], []);
  assert.deepEqual(engine.settings.OutgoingTrustedIps || [], []);
});

test('removeDevice clears trust and custom device name', () => {
  const engine = new ShareEngine({
    PeerIps: ['192.0.2.40'],
    TrustedIps: ['192.0.2.40'],
    OutgoingTrustedIps: ['192.0.2.40'],
    DeviceNames: { '192.0.2.40': 'Old name' }
  });
  engine.removeDevice('192.0.2.40');
  assert.equal(engine.getDevices().length, 0);
  assert.equal(engine.settings.DeviceNames['192.0.2.40'], undefined);
});
