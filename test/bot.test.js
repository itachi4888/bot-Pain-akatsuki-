import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'pain-test-'));
const { handleMessage, handleParticipants, WARNING } = await import('../index.js');
after(() => rmSync(process.env.DATA_DIR, { recursive: true, force: true }));
const owner = '584247771355@s.whatsapp.net';
const target = '584241111111@s.whatsapp.net';
const bot = '584244494407@s.whatsapp.net';
const sent = [], removed = [];
const sock = {
  user: { id: bot }, signalRepository: { lidMapping: { getPNForLID: async () => null } },
  sendMessage: async (id, message) => sent.push({ id, ...message }),
  groupMetadata: async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: target }] }),
  groupParticipantsUpdate: async (id, targets) => { removed.push(...targets); return [{ status: '200' }]; },
  groupSettingUpdate: async () => {}
};
const msg = (group, text, sender = owner, mentioned = []) => ({ key: { remoteJid: group, participant: sender }, message: { extendedTextMessage: { text, contextInfo: { mentionedJid: mentioned } } } });
const run = (group, text, sender = owner, targets = []) => handleMessage(sock, msg(group, text, sender, targets));

test('activación, límite y permisos', async () => {
  await run('1@g.us', '.menu'); assert.equal(sent.length, 0);
  await run('1@g.us', '.pain', target); assert.equal(sent.length, 0);
  for (let i = 1; i <= 5; i++) await run(`${i}@g.us`, '.pain');
  await run('6@g.us', '.pain'); assert.match(sent.at(-1).text, /cinco/);
  await run('1@g.us', '.menu'); assert.match(sent.at(-1).text, /AKATSUKI/);
});
test('asignación global, bienvenida y sanciones', async () => {
  await run('1@g.us', '.asignar Itachi @usuario', owner, [target]);
  await run('2@g.us', '.equipo'); assert.match(sent.at(-1).text, /Itachi: @584241111111/);
  await run('1@g.us', '.bienvenida', target);
  await handleParticipants(sock, { id: '1@g.us', action: 'add', participants: [{ id: target }] });
  assert.match(sent.at(-1).text, /Has entrado/);
  await run('1@g.us', '.merito @usuario', owner, [target]);
  await run('1@g.us', '.sancion @usuario', owner, [target]);
  for (let i = 0; i < 5; i++) await run('1@g.us', '.sancion @usuario', owner, [target]);
  assert.deepEqual(removed, [target]); assert.ok(sent.at(-1).text.endsWith(WARNING));
  const data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'disciplina.json')));
  assert.deepEqual(data[target], { sanciones: 0, meritos: 0 });
  await run('1@g.us', '.kick @usuario', target, [owner]); assert.deepEqual(removed, [target]);
});
