import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'pain-test-'));
const { handleMessage, handleParticipants, startHttpServer, WARNING } = await import('../index.js');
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

test('la expulsión nunca actúa sobre un LID sin identidad verificable', async () => {
  const unknown = '999999@lid';
  const original = sock.groupMetadata;
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: unknown }] });
  const before = removed.length;
  await run('1@g.us', '.kick @usuario', owner, [unknown]);
  assert.equal(removed.length, before);
  assert.match(sent.at(-1).text, /verificar/);
  for (let i = 0; i < 5; i++) await run('1@g.us', '.sancion @usuario', owner, [unknown]);
  assert.equal(removed.length, before);
  assert.match(sent.at(-1).text, /no pudo ejecutarse/);
  assert.ok(sent.at(-1).text.endsWith(WARNING));
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: unknown, phoneNumber: owner }] });
  await run('1@g.us', '.kick @usuario', owner, [unknown]);
  assert.equal(removed.length, before);
  sock.groupMetadata = original;
});

test('una expulsión rechazada conserva cinco sanciones y permite reintentar', async () => {
  const original = sock.groupParticipantsUpdate;
  sock.groupParticipantsUpdate = async () => [{ status: '403' }];
  for (let i = 0; i < 6; i++) await run('2@g.us', '.sancion @usuario', owner, [target]);
  let data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'disciplina.json')));
  assert.equal(data[target].sanciones, 5);
  sock.groupParticipantsUpdate = original;
  await run('2@g.us', '.sancion @usuario', owner, [target]);
  data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'disciplina.json')));
  assert.equal(data[target].sanciones, 0);
});

test('reuniones mencionan únicamente a miembros asignados presentes', async () => {
  const changes = [];
  const original = sock.groupSettingUpdate;
  sock.groupSettingUpdate = async (group, setting) => changes.push([group, setting]);
  await run('1@g.us', '.empezar reunion', target);
  assert.deepEqual(changes, [['1@g.us', 'announcement']]);
  assert.deepEqual(sent.at(-1).mentions, [target]);
  await run('1@g.us', '.terminar reunion', target);
  assert.deepEqual(changes.at(-1), ['1@g.us', 'not_announcement']);
  sock.groupSettingUpdate = original;
});

test('mensajes citados, equilibrio y límite inferior de sanciones', async () => {
  const quoted = text => ({ key: { remoteJid: '1@g.us', participant: owner }, message: { extendedTextMessage: { text, contextInfo: { participant: target } } } });
  await handleMessage(sock, quoted('.quitar sancion'));
  await handleMessage(sock, quoted('.merito'));
  await handleMessage(sock, quoted('.sancion'));
  const data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'disciplina.json')));
  assert.deepEqual(data[target], { sanciones: 0, meritos: 0 });
  assert.ok(sent.at(-1).text.endsWith(WARNING));
});

test('los tres alias presentan los puestos en el orden solicitado y Obito solo si está asignado', async () => {
  const names = ['Konan', 'Itachi', 'Kisame', 'Sasori', 'Deidara', 'Kakuzu', 'Hidan', 'Orochimaru', 'Zetsu'];
  for (const command of ['presentacion', 'presentar', 'akatsuki']) {
    await run('1@g.us', `.${command}`);
    const message = sent.at(-2);
    assert.deepEqual(sent.at(-1).audio, { url: 'https://www.myinstants.com/media/sounds/tmpfrnrbdpw.mp3' });
    assert.equal(sent.at(-1).ptt, true);
    assert.ok(message.text.startsWith('*Akatsuki se ha reunido...*'));
    assert.deepEqual(message.text.split('\n').filter(line => line.startsWith('| ')).map(line => line.split(':')[0].slice(2)), names);
    assert.match(message.text, /Itachi: @584241111111/);
    assert.deepEqual(message.mentions, [target]);
  }
  const obito = '584242222222@s.whatsapp.net';
  await run('1@g.us', '.asignar Obito @usuario', owner, [obito]);
  await run('1@g.us', '.presentacion');
  const message = sent.at(-2);
  assert.deepEqual(message.text.split('\n').filter(line => line.startsWith('| ')).map(line => line.split(':')[0].slice(2)), [...names, 'Obito']);
  assert.deepEqual(message.mentions, [target, obito]);
  await run('1@g.us', '.quitar Obito');
});


test('el servidor HTTP responde con el estado del proceso', async () => {
  const server = startHttpServer(0);
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  try {
    assert.equal(server.address().address, '0.0.0.0');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'Pain está activo');
  } finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
