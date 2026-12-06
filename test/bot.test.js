import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'pain-test-'));
const fakeFfmpeg = path.join(process.env.DATA_DIR, 'ffmpeg-fake');
writeFileSync(fakeFfmpeg, '#!/usr/bin/env node\nif (process.env.FFMPEG_ARGS) require("node:fs").writeFileSync(process.env.FFMPEG_ARGS, JSON.stringify(process.argv.slice(2)));\nprocess.stdout.write("audio-opus-test");\n', { mode: 0o755 });
process.env.FFMPEG_PATH = fakeFfmpeg;
const { handleMessage, handleParticipants, startHttpServer, acceptUpsert, connect, WARNING } = await import('../index.js');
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
  await run('1@g.us', '.menu'); assert.match(sent.at(-1).caption || sent.at(-1).text, /AKATSUKI/);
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
    assert.deepEqual(sent.at(-1).audio, Buffer.from('audio-opus-test'));
    assert.equal(sent.at(-1).mimetype, 'audio/ogg; codecs=opus');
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

test('extras aparecen y admiten asignación por administradores y miembros', async () => {
  const admin = '584243333333@s.whatsapp.net';
  const extra = '584244444444@s.whatsapp.net';
  const second = '584245555555@s.whatsapp.net';
  const original = sock.groupMetadata;
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: admin, admin: 'superadmin' }, { id: target }] });
  try {
    await run('1@g.us', '.asignar Madara @usuario', admin, [extra]);
    await run('1@g.us', '.asignar Sasuke @usuario', target, [second]);
    await run('1@g.us', '.equipo', admin);
    assert.match(sent.at(-1).text, /Otros:\n◈ \*Madara Uchiha:\* @584244444444\n◈ \*Sasuke Uchiha:\* @584245555555\n◈ \*Nagato Uzumaki:\* Vacante/);
    assert.deepEqual(sent.at(-1).mentions, [target, extra, second]);
    await run('1@g.us', '.presentar', admin);
    assert.match(sent.at(-2).text, /◈ \*Madara Uchiha:\* @584244444444/);
    assert.ok(sent.at(-2).mentions.includes(extra));
    await run('1@g.us', '.quitar Madara', admin);
    await run('1@g.us', '.quitar Sasuke', target);
    await run('1@g.us', '.asignar Nagato @usuario', admin, [extra]);
    await run('1@g.us', '.quitar Nagato', admin);
    const count = sent.length;
    await run('1@g.us', '.pain', admin);
    assert.equal(sent.length, count);
    await run('1@g.us', '.menu', admin);
    assert.match(sent.at(-1).caption || sent.at(-1).text, /AKATSUKI/);
  } finally { sock.groupMetadata = original; }
});

test('usuarios normales reciben rechazo y no alteran datos', async () => {
  const normal = '584246666666@s.whatsapp.net';
  for (const command of ['.asignar Madara @usuario', '.quitar Itachi', '.bienvenida', '.empezar reunion', '.terminar reunion', '.convocacion', '.expulsar @usuario', '.kick @usuario', '.expulsar de akatsuki @usuario', '.sancion @usuario', '.merito @usuario', '.quitar sancion @usuario']) {
    await run('1@g.us', command, normal, [target]);
    assert.match(sent.at(-1).text, /No tienes autoridad/);
  }
  await run('1@g.us', '.equipo', normal);
  assert.match(sent.at(-1).text, /Itachi: @584241111111/);
});

test('comandos públicos, fichas y rechazo de jutsus desconocidos', async () => {
  const normal = '584246666666@s.whatsapp.net';
  for (const name of ['pain', 'konan', 'itachi', 'kisame', 'sasori', 'deidara', 'kakuzu', 'hidan', 'orochimaru', 'zetsu', 'tobi', 'obito', 'madara', 'nagato', 'sasuke']) {
    await run('1@g.us', `.info ${name}`, normal);
    assert.match(sent.at(-1).text, /Origen:.*\n◈ Anillo:.*\n◈ Compañero:.*\n◈ Especialidad:/);
  }
  for (const command of ['.info', '.info desconocido']) {
    await run('1@g.us', command, normal);
    assert.match(sent.at(-1).text, /Disponibles:.*pain.*sasuke/);
  }
  await run('1@g.us', '.llegue', normal);
  assert.deepEqual(sent.at(-1).mentions, [normal]);
  assert.match(sent.at(-1).text, /PRESENCIA/);
  await run('1@g.us', '.me retiro', normal);
  assert.match(sent.at(-1).text, /RETIRADA/);
  for (const command of ['.rw', '.rw algo']) {
    await run('1@g.us', command, normal);
    assert.equal(sent.at(-1).text, '¿Crees que en nuestra organización estoy para lanzarte chicas kawaii aleatorias? Te equivocas, @584246666666. Yo soy el líder de Akatsuki; mantente a la altura de nuestros ideales y filosofía.');
    assert.deepEqual(sent.at(-1).mentions, [normal]);
  }
  for (const command of ['.jutsu', '.jutsu!', '.me otra']) {
    await run('1@g.us', command, normal);
    assert.equal(sent.at(-1).text, 'Desconozco ese jutsu barato que no tiene ningún fundamento. Escribe .menu para conocer tu lugar.');
  }
  const count = sent.length;
  for (const command of ['...', '..hola', '.']) await run('1@g.us', command, normal);
  await run('6@g.us', '.jutsu', normal);
  assert.equal(sent.length, count);
});

test('rangos, medallas y logros persisten y protegen la autorización', async () => {
  const normal = '584246666666@s.whatsapp.net';
  await run('1@g.us', '.profile', normal);
  assert.match(sent.at(-1).text, /Rango Ninja: E/);
  assert.ok(sent.at(-1).text.endsWith(WARNING));
  for (const command of ['.subirrango @usuario', '.bajarrango @usuario', '.rango S @usuario', '.medalla @usuario Honor', '.quitarmedalla @usuario 1', '.logro @usuario Victoria', '.mision @usuario Vigilar', '.completarmision @usuario']) {
    await run('1@g.us', command, normal, [target]);
    assert.match(sent.at(-1).text, /No tienes autoridad|Solo el Dueño o el bot/);
  }
  await run('1@g.us', '.rango A @usuario', owner, [normal]);
  await run('1@g.us', '.subirrango @usuario', target, [normal]);
  assert.match(sent.at(-1).text, /Solo el Dueño o el bot/);
  await run('1@g.us', '.bajarrango @usuario', target, [normal]);
  assert.match(sent.at(-1).text, /Solo el Dueño o el bot/);
  await run('1@g.us', '.medalla @usuario Estrella de Amegakure', owner, [normal]);
  await run('1@g.us', '.logro @usuario Añadió 7 usuarios en un día', owner, [normal]);
  await run('1@g.us', '.perfil @usuario', normal, [normal]);
  assert.match(sent.at(-1).text, /Rango Ninja: A/);
  assert.match(sent.at(-1).text, /Estrella de Amegakure/);
  assert.match(sent.at(-1).text, /Añadió 7 usuarios en un día/);
  await run('1@g.us', '.quitarmedalla @usuario 1', owner, [normal]);
  await run('1@g.us', '.quitarmedalla @usuario 0', owner, [normal]);
  assert.match(sent.at(-1).text, /número de medalla válido/);
  const saved = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')))[normal];
  assert.equal(saved.rango, 'A');
  assert.equal(saved.medallas.length, 0);
  assert.equal(saved.logros[0].descripcion, 'Añadió 7 usuarios en un día');
  assert.ok(saved.historial.some(entry => entry.accion.includes('Medalla retirada')));
  await run('1@g.us', '.rango E @usuario', owner, [owner]);
  await run('1@g.us', '.bajarrango @usuario', target, [owner]);
  await run('1@g.us', '.profile @usuario', target, [owner]);
  assert.match(sent.at(-1).text, /Rango Ninja: E/);
});

test('misiones por grupo, citas, perfiles e historial', async () => {
  const person = '584247000000@s.whatsapp.net';
  const quoted = text => ({ key: { remoteJid: '1@g.us', participant: owner }, message: { extendedTextMessage: { text, contextInfo: { participant: person } } } });
  await run('1@g.us', '.crearduo Guardia', person);
  await handleMessage(sock, quoted('.mision Vigilar la frontera'));
  await run('1@g.us', '.mision @usuario Otra misión', owner, [person]);
  assert.match(sent.at(-1).text, /ya tiene una misión/);
  await run('2@g.us', '.misiones', person);
  assert.match(sent.at(-1).text, /No hay misiones/);
  await run('1@g.us', '.misiones', person);
  assert.match(sent.at(-1).text, /Vigilar la frontera/);
  assert.deepEqual(sent.at(-1).mentions, [person]);
  await run('1@g.us', '.profile', person);
  assert.match(sent.at(-1).text, /Misión Activa: Vigilar la frontera/);
  await run('1@g.us', '.historial', person);
  assert.match(sent.at(-1).text, /Sanciones: 0\/5/);
  assert.ok(sent.at(-1).text.endsWith(WARNING));
  await handleMessage(sock, quoted('.completarmision'));
  await run('1@g.us', '.profile', person);
  assert.match(sent.at(-1).text, /Misión Activa: Ninguna/);
  const saved = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')))[person];
  assert.ok(saved.historial.some(entry => entry.accion.includes('Misión completada')));
  await run('1@g.us', '.reglas', person);
  assert.match(sent.at(-1).text, /LEYES DE AKATSUKI/);
  await handleParticipants(sock, { id: '1@g.us', action: 'add', participants: [{ id: person }] });
  assert.ok(sent.at(-1).text.endsWith('Escribe .reglas.'));
  await run('1@g.us', '.salirduo', person);
});

test('quitarlogro valida permisos, índice y conserva el historial', async () => {
  const person = '584247000000@s.whatsapp.net';
  await run('1@g.us', '.logro @usuario Victoria decisiva', owner, [person]);
  await run('1@g.us', '.quitarlogro @usuario 1', person, [person]);
  assert.match(sent.at(-1).text, /No tienes autoridad/);
  await run('1@g.us', '.quitarlogro @usuario 0', owner, [person]);
  assert.match(sent.at(-1).text, /número de logro válido/);
  await run('1@g.us', '.quitarlogro @usuario 1', target, [person]);
  const data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
  assert.equal(data[person].logros.length, 0);
  assert.ok(data[person].historial.some(e => e.accion.includes('Logro retirado')));
});

test('clasificación ordena por rango y después por méritos', async () => {
  const p1 = '584240000001@s.whatsapp.net', p2 = '584240000002@s.whatsapp.net', p3 = '584240000003@s.whatsapp.net';
  await run('1@g.us', '.rango S @usuario', owner, [p1]);
  await run('1@g.us', '.rango S @usuario', owner, [p2]);
  await run('1@g.us', '.rango A @usuario', owner, [p3]);
  await run('1@g.us', '.merito @usuario', owner, [p2]);
  await run('1@g.us', '.top', p3);
  assert.deepEqual(sent.at(-1).mentions.slice(0, 3), [p2, p1, p3]);
  assert.ok(sent.at(-1).mentions.length <= 5);
  await run('1@g.us', '.jerarquia', p3);
  assert.deepEqual(sent.at(-1).mentions.slice(0, 3), [p2, p1, p3]);
});

test('respaldo privado, restauración validada y borrado de clanes', async () => {
  const { Readable } = await import('node:stream');
  const priv = (sender, text, context = {}) => ({ key: { remoteJid: sender, fromMe: false }, message: { extendedTextMessage: { text, contextInfo: context } } });
  const before = sent.length;
  await handleMessage(sock, priv('584246666666@s.whatsapp.net', '.respaldo'));
  assert.equal(sent.length, before);
  await run('1@g.us', '.respaldo', owner);
  const docs = sent.slice(before);
  assert.ok(docs.length >= 5);
  assert.ok(docs.every(d => d.id === owner && d.mimetype === 'application/json' && d.caption === '『 RESPALDO AKATSUKI 』'));
  assert.ok(docs.some(d => d.fileName === 'perfiles.json'));
  assert.ok(docs.every(d => !d.fileName.includes('auth')));
  const quote = (filename, caption = '『 RESPALDO AKATSUKI 』') => ({ stanzaId: 'original', participant: bot, quotedMessage: { documentMessage: { fileName: filename, caption, url: 'https://example.invalid/file' } } });
  const restore = (filename, value) => handleMessage(sock, priv(owner, '.restaurar', quote(filename)), async () => Readable.from([Buffer.from(value)]));
  const person = '584247000000@s.whatsapp.net';
  const saved = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
  saved[person].clan = 'Uchiha';
  await restore('perfiles.json', JSON.stringify(saved));
  assert.match(sent.at(-1).text, /ha sido restaurado/);
  await restore('clanes.json', JSON.stringify({ Uchiha: { nombre: 'Uchiha' } }));
  await run('1@g.us', '.eliminarclan Uchiha', target);
  assert.match(sent.at(-1).text, /No tienes autoridad/);
  await run('1@g.us', '.eliminarclan Uchiha', owner);
  assert.match(sent.at(-1).text, /ha sido borrado/);
  const updated = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
  assert.equal(updated[person].clan, undefined);
  assert.deepEqual(JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json'))), {});
  await restore('perfiles.json', '{"no":"valido"}');
  assert.match(sent.at(-1).text, /datos actuales permanecen intactos/);
  await handleMessage(sock, priv(owner, '.restaurar', quote('../auth/creds.json')), async () => Readable.from(['{}']));
  assert.match(sent.at(-1).text, /Responde a un documento/);
  await handleMessage(sock, priv(owner, '.restaurar', quote('perfiles.json', 'otro')), async () => Readable.from(['{}']));
  assert.match(sent.at(-1).text, /Responde a un documento/);
  await restore('disciplina.json', JSON.stringify({ [person]: { sanciones: 0, meritos: 8 } }));
  await run('1@g.us', '.historial @usuario', owner, [person]);
  assert.match(sent.at(-1).text, /Méritos: 8/);
});

test('diario y patrulla tienen plazos independientes y registran ingreso', async () => {
  const ninja = '584241200001@s.whatsapp.net';
  const previous = Date.now;
  let now = 1800000000000;
  Date.now = () => now;
  try {
    await run('1@g.us', 'un mensaje sin comando', ninja);
    let data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
    assert.ok(data[ninja].fechaIngreso);
    await run('1@g.us', '.diario', ninja);
    assert.match(sent.at(-1).text, /75 Ryō/);
    await run('1@g.us', '.diario', ninja);
    assert.match(sent.at(-1).text, /24 h/);
    await run('1@g.us', '.trabajar', ninja);
    await run('1@g.us', '.patrullar', ninja);
    assert.match(sent.at(-1).text, /8 h/);
    now += 28800000;
    await run('1@g.us', '.patrullar', ninja);
    assert.match(sent.at(-1).text, /15 Ryō/);
    now += 57600000;
    await run('1@g.us', '.diario', ninja);
    data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
    assert.equal(data[ninja].ryo, 180);
    await run('1@g.us', '.profile', ninja);
    assert.match(sent.at(-1).text, /Antigüedad:.*días.*meses/);
  } finally { Date.now = previous; }
});

test('transferencias, tienda, misiones y ticket de perdón', async () => {
  const ninja = '584241200002@s.whatsapp.net', recipient = '584241200003@s.whatsapp.net';
  await run('1@g.us', '.profile', ninja);
  await run('1@g.us', '.profile', recipient);
  const current = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
  current[ninja].ryo = 12000;
  const { Readable } = await import('node:stream');
  const restore = { key: { remoteJid: owner }, message: { extendedTextMessage: { text: '.restaurar', contextInfo: { stanzaId: 'documento', participant: bot, quotedMessage: { documentMessage: { fileName: 'perfiles.json', caption: '『 RESPALDO AKATSUKI 』', url: 'https://example.invalid' } } } } } };
  await handleMessage(sock, restore, async () => Readable.from([Buffer.from(JSON.stringify(current))]));
  assert.match(sent.at(-1).text, /restaurado/);
  for (const value of ['0', '-1', '1.5', '999999999999999999999']) {
    await run('1@g.us', `.donar @usuario ${value}`, ninja, [recipient]);
    assert.match(sent.at(-1).text, /cantidad entera positiva/);
  }
  await run('1@g.us', '.donar @usuario 200', ninja, [recipient]);
  await run('1@g.us', '.donar @usuario 999999', ninja, [recipient]);
  assert.match(sent.at(-1).text, /saldo es insuficiente/);
  await run('1@g.us', '.buyperdon', ninja);
  await run('1@g.us', '.buytitulo Líder del alba', ninja);
  await run('1@g.us', '.buyrango', ninja);
  await run('1@g.us', '.profile', ninja);
  assert.match(sent.at(-1).text, /Rango Ninja: D/);
  assert.match(sent.at(-1).text, /Ryō: 4900/);
  assert.match(sent.at(-1).text, /Tickets de Perdón: 1/);
  assert.match(sent.at(-1).text, /Título: Líder del alba/);
  await run('1@g.us', '.buytitulo 12345678901234567890123456', ninja);
  assert.match(sent.at(-1).text, /25 caracteres/);
  await run('1@g.us', '.rango A @usuario', owner, [ninja]);
  await run('1@g.us', '.buyrango', ninja);
  assert.match(sent.at(-1).text, /hasta el rango A/);
  await run('1@g.us', '.crearduo Custodia', recipient);
  await run('1@g.us', '.mision @usuario Vigilar', owner, [recipient]);
  await run('1@g.us', '.completarmision @usuario', owner, [recipient]);
  await run('1@g.us', '.completarmision @usuario', owner, [recipient]);
  await run('1@g.us', '.balance', recipient);
  assert.match(sent.at(-1).text, /Ryō: 300/);
  await run('1@g.us', '.salirduo', recipient);
  for (let i = 0; i < 5; i++) await run('1@g.us', '.sancion @usuario', owner, [ninja]);
  assert.match(sent.at(-1).text, /Ticket de Perdón ha evitado/);
  assert.ok(sent.at(-1).text.endsWith(WARNING));
  await run('1@g.us', '.cartera', ninja);
  assert.match(sent.at(-1).text, /Tickets de Perdón: 0/);
  await run('1@g.us', '.historial', ninja);
  assert.match(sent.at(-1).text, /Sanciones: 4\/5/);
});

test('rango S+, auditoría y límites del pergamino', async () => {
  const ninja = '584241200004@s.whatsapp.net';
  await run('1@g.us', '.rango S @usuario', owner, [ninja]);
  await run('1@g.us', '.subirrango @usuario', owner, [ninja]);
  assert.match(sent.at(-1).text, /Rango ninja: S\+/);
  assert.match(sent.at(-1).text, /auditado.*Administrador/);
  await run('1@g.us', '.rango S+ @usuario', owner, [ninja]);
  assert.doesNotMatch(sent.at(-1).text, /auditado/);
  await run('1@g.us', '.reglas', ninja);
  assert.match(sent.at(-1).text, /auditado.*Administrador/);
  await run('1@g.us', '.top', ninja);
  assert.equal(sent.at(-1).mentions[0], ninja);
  await run('1@g.us', '.bajarrango @usuario', owner, [ninja]);
  assert.match(sent.at(-1).text, /Rango ninja: S\./);
});

test('clanes: creación restringida, pertenencia global y eliminación', async () => {
  const user1 = '584249000001@s.whatsapp.net';
  const user2 = '584249000002@s.whatsapp.net';
  await run('1@g.us', '.crearclan Uchiha', user1);
  assert.match(sent.at(-1).text, /No tienes autoridad/);
  await run('1@g.us', '.crearclan Uchiha', owner);
  await run('1@g.us', '.crearclan uchiha', owner);
  assert.match(sent.at(-1).text, /ya existe/);
  await run('1@g.us', '.crearclan Uzumaki', owner);
  await run('1@g.us', '.crearclan Senju', owner);
  for (const name of ['Hyuga', 'Nara', 'Akimichi', 'Aburame', 'Yamanaka', 'Inuzuka', 'Kaguya']) await run('1@g.us', `.crearclan ${name}`, owner);
  await run('1@g.us', '.crearclan Sarutobi', owner);
  assert.match(sent.at(-1).text, /diez clanes/);
  await run('1@g.us', '.unirmeclan UCHIHA', user1);
  await run('2@g.us', '.unirmeclan uchiha', user2);
  await run('1@g.us', '.unirmeclan Senju', user1);
  assert.match(sent.at(-1).text, /Ya perteneces/);
  await run('2@g.us', '.clan Uchiha', user1);
  assert.match(sent.at(-1).text, /Miembros: 2/);
  assert.deepEqual(sent.at(-1).mentions, [user1, user2]);
  await run('1@g.us', '.clanes', user1);
  assert.match(sent.at(-1).text, /Uchiha — 2 miembros/);
  await run('1@g.us', '.profile', user1);
  assert.match(sent.at(-1).text, /Clan: Uchiha/);
  await run('2@g.us', '.salirclan', user1);
  await run('2@g.us', '.unirmeclan Senju', user1);
  await run('1@g.us', '.eliminarclan Uchiha', owner);
  await run('1@g.us', '.profile', user2);
  assert.match(sent.at(-1).text, /Clan: Ninguno/);
  const data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
  assert.equal(data[user1].clan, 'Senju');
  assert.equal(data[user2].clan, undefined);
  const clans = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json')));
  assert.equal(Object.keys(clans).length, 9);
  for (const name of Object.keys(clans)) await run('1@g.us', `.eliminarclan ${name}`, owner);
});

test('la restauración no permite superar el límite de clanes ni duplicar nombres', async () => {
  const { Readable } = await import('node:stream');
  const quote = { stanzaId: 'copia', participant: bot, quotedMessage: { documentMessage: { fileName: 'clanes.json', caption: '『 RESPALDO AKATSUKI 』', url: 'https://example.invalid' } } };
  const message = { key: { remoteJid: owner }, message: { extendedTextMessage: { text: '.restaurar', contextInfo: quote } } };
  const original = readFileSync(path.join(process.env.DATA_DIR, 'clanes.json'), 'utf8');
  for (const data of [Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`Clan${i}`, {}])), { Uchiha: {}, uchiha: {} }]) {
    await handleMessage(sock, message, async () => Readable.from([Buffer.from(JSON.stringify(data))]));
    assert.match(sent.at(-1).text, /datos actuales permanecen intactos/);
    assert.equal(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json'), 'utf8'), original);
  }
});

test('compras fallidas no descuentan y la donación a uno mismo se rechaza', async () => {
  const ninja = '584249000003@s.whatsapp.net';
  await run('1@g.us', '.buyperdon', ninja);
  assert.match(sent.at(-1).text, /saldo es insuficiente/);
  await run('1@g.us', '.buyrango', ninja);
  assert.match(sent.at(-1).text, /saldo es insuficiente/);
  await run('1@g.us', '.buytitulo Una voluntad', ninja);
  assert.match(sent.at(-1).text, /saldo es insuficiente/);
  await run('1@g.us', '.donar @usuario 1', ninja, [ninja]);
  assert.match(sent.at(-1).text, /a ti mismo/);
  await run('1@g.us', '.cartera', ninja);
  assert.match(sent.at(-1).text, /Ryō: 0/);
  assert.match(sent.at(-1).text, /Tickets de Perdón: 0/);
});


test('la cuenta del bot tiene la misma autoridad que el Dueño', async () => {
  const self = (group, text, targets = []) => ({ key: { remoteJid: group, fromMe: true, participant: bot }, message: { extendedTextMessage: { text, contextInfo: { mentionedJid: targets } } } });
  await handleMessage(sock, self('1@g.us', '.pain'));
  assert.match(sent.at(-1).text, /abandona/);
  await handleMessage(sock, self('1@g.us', '.pain'));
  assert.match(sent.at(-1).text, /conocerá el dolor/);
  await handleMessage(sock, self('1@g.us', '.asignar Konan @usuario', ['584249000006@s.whatsapp.net']));
  assert.match(sent.at(-1).text, /puesto de Konan/);
  await handleMessage(sock, self('1@g.us', '.quitar Konan'));
  assert.match(sent.at(-1).text, /vacante/);
  await handleMessage(sock, self('1@g.us', '.crearclan Prueba'));
  assert.match(sent.at(-1).text, /ha sido fundado/);
  await handleMessage(sock, self('1@g.us', '.eliminarclan Prueba'));
  assert.match(sent.at(-1).text, /ha sido borrado/);
  const before = sent.length;
  await handleMessage(sock, self('1@g.us', '.respaldo'));
  assert.ok(sent.slice(before).some(message => message.id === bot && message.fileName === 'perfiles.json'));
  await run('1@g.us', '.pain', bot);
  assert.match(sent.at(-1).text, /abandona/);
  await run('1@g.us', '.pain', bot);
  assert.match(sent.at(-1).text, /conocerá el dolor/);
});

test('Dueño y bot comparten protección ante expulsión y sanciones', async () => {
  const before = removed.length;
  for (const leader of [owner, bot]) {
    await run('1@g.us', '.kick @usuario', target, [leader]);
    assert.match(sent.at(-1).text, /no pueden ser expulsados/);
    for (let i = 0; i < 5; i++) await run('1@g.us', '.sancion @usuario', target, [leader]);
    assert.match(sent.at(-1).text, /protegidos de la expulsión/);
    assert.ok(sent.at(-1).text.endsWith(WARNING));
  }
  assert.equal(removed.length, before);
});

test('se reciben mensajes propios recientes sin repetir acciones ni procesar historial', () => {
  const now = Date.now();
  const own = { key: { remoteJid: '1@g.us', id: 'own-recent-1', fromMe: true }, messageTimestamp: Math.floor(now / 1000) };
  assert.equal(acceptUpsert(own, 'append', now), true);
  assert.equal(acceptUpsert(own, 'notify', now), false);
  assert.equal(acceptUpsert({ ...own, key: { ...own.key, id: 'old' }, messageTimestamp: Math.floor((now - 300000) / 1000) }, 'append', now), false);
  assert.equal(acceptUpsert({ ...own, key: { ...own.key, id: 'other', fromMe: false } }, 'append', now), false);
  assert.equal(acceptUpsert({ ...own, key: { ...own.key, id: 'missing' }, messageTimestamp: undefined }, 'append', now), false);
});

test('dúos, alias y restricciones de misión', async () => {
  const a = '584248800001@s.whatsapp.net', b = '584248800002@s.whatsapp.net', c = '584248800003@s.whatsapp.net';
  await run('1@g.us', '.mision @usuario Vigilar', owner, [a]);
  assert.match(sent.at(-1).text, /necesita un dúo o rango A/);
  await run('1@g.us', '.crear duo Niebla', a);
  assert.match(sent.at(-1).text, /fundado el dúo Niebla/);
  await run('1@g.us', '.crearduo niebla', c);
  assert.match(sent.at(-1).text, /ya existe/);
  await run('1@g.us', '.entrar duo Niebla', b);
  await run('1@g.us', '.entrarduo Niebla', c);
  assert.match(sent.at(-1).text, /está completo/);
  await run('1@g.us', '.duos', c);
  assert.deepEqual(sent.at(-1).mentions.filter(j => [a,b].includes(j)), [a,b]);
  await run('1@g.us', '.mision @usuario Vigilar', owner, [a]);
  assert.match(sent.at(-1).text, /tu misión es/);
  await run('1@g.us', '.salir duo', a);
  await run('1@g.us', '.completarmision @usuario', owner, [a]);
  assert.match(sent.at(-1).text, /necesita un dúo o rango A/);
  await run('1@g.us', '.rango A @usuario', owner, [a]);
  await run('1@g.us', '.completarmision @usuario', owner, [a]);
  assert.match(sent.at(-1).text, /ha cumplido su misión/);
  await run('1@g.us', '.salirduo', b);
  assert.match(sent.at(-1).text, /queda disuelta/);
});

test('bijuu: probabilidades por rango, límite, tiempo de espera y bono', async () => {
  const originalRandom = Math.random, originalTime = Date.now;
  let now = 1800000000000;
  Date.now = () => now;
  try {
    for (const [index, rank] of ['E','D','C','B','A','S','S+'].entries()) {
      const ninja = `58424881${String(index).padStart(4, '0')}@s.whatsapp.net`;
      await run('1@g.us', `.rango ${rank} @usuario`, owner, [ninja]);
      if (index < 4) await run('1@g.us', `.crearduo D${index}`, ninja);
      Math.random = () => 0;
      await run('1@g.us', '.invocar bijuu', owner);
      assert.match(sent.at(-1).caption, /Ichibi/);
      assert.match(sent.at(-1).image.url, /1-shukaku\.jpg$/);
      await run('1@g.us', '.invocarbijuu', owner);
      assert.match(sent.at(-1).text, /Ya existe/);
      Math.random = () => (index + 1) / 10;
      await run('1@g.us', '.sellar', ninja);
      assert.match(sent.at(-1).text, /ha fallado/);
      await run('1@g.us', '.sellar', ninja);
      assert.match(sent.at(-1).text, /Espera/);
      now += 60001;
      Math.random = () => (index + 1) / 10 - 0.001;
      await run('1@g.us', '.sellar', ninja);
      assert.match(sent.at(-1).text, /ha sellado/);
      if (index < 4) await run('1@g.us', '.salirduo', ninja);
    }
    const a = '584248820001@s.whatsapp.net', b = '584248820002@s.whatsapp.net';
    await run('1@g.us', '.crearduo Alianza', a);
    await run('1@g.us', '.entrarduo Alianza', b);
    Math.random = () => 0;
    await run('1@g.us', '.invocarbijuu', owner);
    await run('1@g.us', '.sellar', a);
    assert.match(sent.at(-1).text, /recibe 50 Ryō/);
    await run('1@g.us', '.cartera', b);
    assert.match(sent.at(-1).text, /Ryō: 50/);
  } finally { Math.random = originalRandom; Date.now = originalTime; }
});

test('duelo y recompensa se cobran una sola vez, y los retos vencen', async () => {
  const a = '584248830001@s.whatsapp.net', b = '584248830002@s.whatsapp.net';
  const meta = sock.groupMetadata, random = Math.random, time = Date.now;
  let now = 1800000000000;
  Date.now = () => now; Math.random = () => 0;
  sock.groupMetadata = async () => ({ subject: 'Dominio', participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: a }, { id: b }] });
  try {
    await run('1@g.us', '.diario', a); await run('1@g.us', '.diario', b);
    await run('1@g.us', '.cazarrecompensas @usuario 200', owner, [b]);
    await run('1@g.us', '.cazarrecompensas @usuario 50', owner, [b]);
    await run('1@g.us', '.recompensas', a);
    assert.match(sent.at(-1).text, /250 Ryō/);
    await run('1@g.us', '.duelo @usuario 20', a, [b]);
    await run('1@g.us', '.aceptar', b);
    assert.match(sent.at(-1).text, /Recompensa cobrada: 250/);
    await run('1@g.us', '.aceptar', b);
    assert.match(sent.at(-1).text, /No tienes un desafío/);
    await run('1@g.us', '.historial', a);
    assert.match(sent.at(-1).text, /Victoria en duelo/);
    await run('1@g.us', '.cartera', a);
    assert.match(sent.at(-1).text, /Ryō: 345/);
    await run('1@g.us', '.cartera', b);
    assert.match(sent.at(-1).text, /Ryō: 55/);
    await run('1@g.us', '.recompensas', a);
    assert.match(sent.at(-1).text, /No hay recompensas/);
    await run('1@g.us', '.duelo @usuario 20', a, [b]);
    now += 120001;
    await run('1@g.us', '.aceptar', b);
    assert.match(sent.at(-1).text, /ha expirado/);
  } finally { sock.groupMetadata = meta; Math.random = random; Date.now = time; }
});

test('vigilancia elimina invitaciones y sanciona solo a usuarios comunes', async () => {
  const normal = '584248840001@s.whatsapp.net', admin = '584248840002@s.whatsapp.net';
  const meta = sock.groupMetadata;
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: admin, admin: 'admin' }, { id: normal }] });
  try {
    await run('1@g.us', '.vigilancia', owner);
    await run('1@g.us', '.merito @usuario', owner, [normal]);
    const before = sent.length;
    const spam = msg('1@g.us', 'visita https://chat.whatsapp.com/ABCDEFGHIJ', normal);
    spam.key.id = 'spam1';
    await handleMessage(sock, spam);
    assert.equal(sent[before].delete.id, 'spam1');
    assert.match(sent.at(-1).text, /Sanciones: 1 \| Méritos: 1/);
    assert.ok(sent.at(-1).text.endsWith(WARNING));
    const after = sent.length;
    await run('1@g.us', 'https://whatsapp.com/channel/ABCDEFG', admin);
    await run('1@g.us', 'https://whatsapp.com/channel/ABCDEFG', owner);
    await run('1@g.us', 'https://example.com', normal);
    assert.equal(sent.length, after);
    const data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
    assert.ok(data[normal].historial.some(e => e.accion.includes('Vigilancia')));
    await run('1@g.us', '.historial', normal);
    assert.match(sent.at(-1).text, /Vigilancia: sanción/);
    assert.ok(sent.at(-1).text.endsWith(WARNING));
    await run('1@g.us', '.vigilancia', owner);
  } finally { sock.groupMetadata = meta; }
});

test('control remoto privado conserva la lista y sus índices', async () => {
  const privateMsg = text => ({ key: { remoteJid: owner }, message: { conversation: text } });
  await handleMessage(sock, privateMsg('.grupos'));
  assert.match(sent.at(-1).text, /DOMINIOS ACTIVOS/);
  assert.match(sent.at(-1).text, /Espacios disponibles: 0/);
  await handleMessage(sock, privateMsg('.apagar 5'));
  assert.match(sent.at(-1).text, /dominio 5 ha sido apagado/);
  await handleMessage(sock, privateMsg('.apagar 5'));
  assert.match(sent.at(-1).text, /no corresponde/);
  const after = sent.length;
  await handleMessage(sock, { key: { remoteJid: target }, message: { conversation: '.grupos' } });
  assert.equal(sent.length, after);
  await run('5@g.us', '.pain', owner);
});

test('respaldo y restauración incluyen datos nuevos y validan dúos', async () => {
  const { Readable } = await import('node:stream');
  const privateMsg = text => ({ key: { remoteJid: owner }, message: { conversation: text } });
  const before = sent.length;
  await handleMessage(sock, privateMsg('.respaldo'));
  assert.ok(sent.slice(before).some(m => m.fileName === 'juegos.json'));
  const snapshot = readFileSync(path.join(process.env.DATA_DIR, 'juegos.json'), 'utf8');
  const quote = { stanzaId: 'copia', participant: bot, quotedMessage: { documentMessage: { fileName: 'juegos.json', caption: '『 RESPALDO AKATSUKI 』', url: 'https://example.invalid' } } };
  const message = { key: { remoteJid: owner }, message: { extendedTextMessage: { text: '.restaurar', contextInfo: quote } } };
  await handleMessage(sock, message, async () => Readable.from([Buffer.from(snapshot)]));
  assert.match(sent.at(-1).text, /restaurado/);
  const invalid = JSON.parse(snapshot);
  invalid.duos.Invalido = { miembros: [owner, bot, target] };
  await handleMessage(sock, message, async () => Readable.from([Buffer.from(JSON.stringify(invalid))]));
  assert.match(sent.at(-1).text, /datos actuales permanecen intactos/);
  await run('1@g.us', '.duos', owner);
  assert.match(sent.at(-1).text, /Alianza/);
});

test('una transacción económica interrumpida se recupera al iniciar', async () => {
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync, existsSync } = await import('node:fs');
  const dir = mkdtempSync(path.join(tmpdir(), 'pain-recovery-'));
  try {
    const juegos = { duos: {}, bijuus: {}, duelos: {}, recompensas: {}, intentos: {}, listas: {} };
    const perfiles = { '1@s.whatsapp.net': { rango: 'A', medallas: [], logros: [], misiones: {}, historial: [], ryo: 800 } };
    writeFileSync(path.join(dir, '.juegos-transaccion'), JSON.stringify({ perfiles, juegos }));
    const runChild = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./index.js')"], { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', DATA_DIR: dir }, encoding: 'utf8' });
    assert.equal(runChild.status, 0, runChild.stderr);
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'perfiles.json')))['1@s.whatsapp.net'].ryo, 800);
    assert.equal(existsSync(path.join(dir, '.juegos-transaccion')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vigilancia y permisos resuelven identidades LID con metadatos del grupo', async () => {
  const original = sock.groupMetadata;
  const ownerLid = '10001@lid', assignedLid = '10002@lid', unknownLid = '10003@lid';
  sock.groupMetadata = async () => ({ participants: [
    { id: bot, admin: 'admin' }, { id: ownerLid, phoneNumber: owner },
    { id: assignedLid, phoneNumber: target }, { id: unknownLid }
  ] });
  try {
    const fromLid = (lid, text) => ({ key: { remoteJid: '1@g.us', participant: lid, id: `msg-${lid}-${text}` }, message: { conversation: text } });
    await handleMessage(sock, fromLid(ownerLid, '.pain'));
    assert.match(sent.at(-1).text, /abandona/);
    await handleMessage(sock, fromLid(ownerLid, '.pain'));
    assert.match(sent.at(-1).text, /conocerá el dolor/);
    await handleMessage(sock, fromLid(assignedLid, '.vigilancia'));
    assert.match(sent.at(-1).text, /Vigilaré/);
    const before = sent.length;
    await handleMessage(sock, fromLid(ownerLid, 'https://chat.whatsapp.com/AAAA'));
    await handleMessage(sock, fromLid(assignedLid, 'https://chat.whatsapp.com/BBBB'));
    await handleMessage(sock, fromLid(unknownLid, 'https://chat.whatsapp.com/CCCC'));
    assert.equal(sent.length, before);
    const data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'disciplina.json')));
    assert.equal(data[unknownLid], undefined);
    await handleMessage(sock, fromLid(assignedLid, '.vigilancia'));
    assert.match(sent.at(-1).text, /terminado/);
  } finally { sock.groupMetadata = original; }
});

test('se recuperan transacciones pendientes de tickets y clanes', async () => {
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync, existsSync } = await import('node:fs');
  for (const [name, state] of [
    ['disciplina', { '1@s.whatsapp.net': { sanciones: 4, meritos: 0 } }],
    ['clanes', { Senju: { nombre: 'Senju' } }]
  ]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'pain-recovery-'));
    try {
      const profiles = { '1@s.whatsapp.net': { rango: 'E', medallas: [], logros: [], misiones: {}, historial: [], ticketsPerdon: 0 } };
      writeFileSync(path.join(dir, '.juegos-transaccion'), JSON.stringify({ perfiles: profiles, [name]: state }));
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./index.js')"], { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', DATA_DIR: dir }, encoding: 'utf8' });
      assert.equal(child.status, 0, child.stderr);
      assert.deepEqual(JSON.parse(readFileSync(path.join(dir, `${name}.json`))), state);
      assert.equal(JSON.parse(readFileSync(path.join(dir, 'perfiles.json')))['1@s.whatsapp.net'].ticketsPerdon, 0);
      assert.equal(existsSync(path.join(dir, '.juegos-transaccion')), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('un LID no permite desafiar al bot ni evadir la identidad de la recompensa', async () => {
  const original = sock.groupMetadata;
  const botLid = '19999@lid', userLid = '19998@lid', person = '584248890001@s.whatsapp.net';
  sock.groupMetadata = async () => ({ participants: [{ id: botLid, phoneNumber: bot, admin: 'admin' }, { id: owner }, { id: userLid, phoneNumber: person }] });
  try {
    await run('1@g.us', '.duelo @usuario 10', person, [botLid]);
    assert.match(sent.at(-1).text, /ni desafiar al bot/);
    await run('1@g.us', '.cazarrecompensas @usuario 10', owner, [userLid]);
    await run('1@g.us', '.recompensas', person);
    assert.ok(sent.at(-1).mentions.includes(person));
    assert.ok(!sent.at(-1).mentions.includes(userLid));
  } finally { sock.groupMetadata = original; }
});


test('cada bijū aparece con su imagen y la invocación conserva un respaldo de texto', async () => {
  const random = Math.random, time = Date.now, originalSend = sock.sendMessage;
  let now = 1900000000000;
  const names = ['shukaku', 'matatabi', 'isobu', 'son-goku', 'kokuo', 'saiken', 'chomei', 'gyuki', 'kurama'];
  const ninja = '584249999000@s.whatsapp.net';
  try {
    Date.now = () => now;
    await run('2@g.us', '.rango A @usuario', owner, [ninja]);
    for (let i = 0; i < 9; i++) {
      Math.random = () => (i + 0.1) / 9;
      await run('2@g.us', '.invocarbijuu');
      assert.match(sent.at(-1).image.url, new RegExp(`${i + 1}-${names[i]}\\.jpg$`));
      assert.match(sent.at(-1).caption, new RegExp(`Colas: ${i + 1}`));
      Math.random = () => 0; now += 61000;
      await run('2@g.us', '.sellar', ninja);
      assert.match(sent.at(-1).text, /ha sellado/);
    }
    sock.sendMessage = async (id, message) => { if (message.image) throw new Error('imagen rechazada'); return originalSend(id, message); };
    Math.random = () => 0;
    await run('2@g.us', '.invocarbijuu');
    assert.match(sent.at(-1).text, /Ichibi/);
    now += 61000; await run('2@g.us', '.sellar', ninja);
  } finally { Math.random = random; Date.now = time; sock.sendMessage = originalSend; }
});

test('el audio local tiene prioridad y se convierte; si falla se conserva la presentación', async () => {
  const file = path.join(process.env.DATA_DIR, 'audio con espacios.mp3');
  const argsFile = path.join(process.env.DATA_DIR, 'ffmpeg-args.json');
  writeFileSync(file, 'archivo de prueba');
  process.env.SPEECH_AUDIO_PATH = file; process.env.FFMPEG_ARGS = argsFile;
  try {
    await run('1@g.us', '.presentacion');
    let args = JSON.parse(readFileSync(argsFile));
    assert.equal(args[args.indexOf('-i') + 1], file);
    assert.equal(args[args.indexOf('-c:a') + 1], 'libopus');
    assert.equal(args[args.indexOf('-ac') + 1], '1');
    assert.equal(args[args.indexOf('-ar') + 1], '48000');
    assert.equal(args[args.indexOf('-f') + 1], 'ogg');
    assert.equal(sent.at(-1).ptt, true);
    delete process.env.SPEECH_AUDIO_PATH;
    await run('1@g.us', '.presentacion');
    args = JSON.parse(readFileSync(argsFile));
    assert.match(args[args.indexOf('-i') + 1], /media\/pain_akatsuki\.mp3$/);
    process.env.FFMPEG_PATH = path.join(process.env.DATA_DIR, 'no-existe');
    await run('1@g.us', '.presentacion');
    assert.ok(sent.at(-1).text.startsWith('*Akatsuki se ha reunido...*'));
  } finally { delete process.env.SPEECH_AUDIO_PATH; delete process.env.FFMPEG_ARGS; process.env.FFMPEG_PATH = fakeFfmpeg; }
});


test('el menú usa un solo mensaje con imagen, comandos espaciados y respaldo de texto', async () => {
  const original = sock.sendMessage;
  try {
    const before = sent.length;
    await run('1@g.us', '.menu');
    assert.equal(sent.length, before + 1);
    assert.match(sent.at(-1).image.url, /pain_menu\.jpg$/);
    const caption = sent.at(-1).caption;
    assert.match(caption, /\.invocarbijuu/);
    assert.match(caption, /\.respaldo/);
    assert.match(caption, /\.profile[^\n]*\n\n\| \.historial/);
    sock.sendMessage = async (id, message) => { if (message.image) throw new Error('imagen rechazada'); return original(id, message); };
    await run('1@g.us', '.menu');
    assert.equal(sent.at(-1).text, caption);
  } finally { sock.sendMessage = original; }
});


test('la conexión solicita un código y evita reconexiones duplicadas o tras cerrar sesión', async () => {
  const { EventEmitter } = await import('node:events');
  const { DisconnectReason } = await import('@whiskeysockets/baileys');
  const sockets = [], timers = [], requested = [];
  const deps = {
    loadAuth: async () => ({ state: { creds: { registered: false } }, saveCreds: () => {} }),
    fetchVersion: async () => { throw new Error('red no disponible'); },
    createSocket: () => { const socket = { ev: new EventEmitter(), requestPairingCode: async number => { requested.push(number); return 'TESTCODE'; } }; sockets.push(socket); return socket; },
    schedule: (fn, delay) => timers.push({ fn, delay })
  };
  const first = await connect(deps);
  first.ev.emit('connection.update', { qr: 'x' });
  first.ev.emit('connection.update', { qr: 'x' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requested, ['584244494407']);
  first.ev.emit('connection.update', { connection: 'open' });
  first.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 408 } } } });
  first.ev.emit('connection.update', { connection: 'close' });
  assert.equal(timers.length, 1); assert.equal(timers[0].delay, 1000);
  timers[0].fn(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2);
  sockets[1].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut } } } });
  assert.equal(timers.length, 1);
});

test('Groq respeta comandos fijos, datos exactos y aviso final de disciplina', async () => {
  const fetchOriginal = globalThis.fetch, oldKey = process.env.GROQ_API_KEY;
  const calls = [];
  process.env.GROQ_API_KEY = 'gsk_test';
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts, data: JSON.parse(JSON.parse(opts.body).messages[1].content) }); return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'El dolor revela la verdad. 🔥' } }] }) }; };
  try {
    await run('1@g.us', '.menu');
    await run('1@g.us', '.reglas');
    await run('1@g.us', '.rw', target);
    assert.equal(calls.length, 0);
    await run('1@g.us', '.diario', '584249111100@s.whatsapp.net');
    assert.match(sent.at(-1).text, /75 Ryō/);
    assert.match(sent.at(-1).text, /El dolor revela la verdad\./);
    assert.doesNotMatch(sent.at(-1).text, /🔥/u);
    assert.equal(calls.at(-1).opts.headers.authorization, 'Bearer gsk_test');
    assert.match(calls.at(-1).url, /api\.groq\.com\/openai\/v1\/chat\/completions$/);
    await run('1@g.us', '.sancion @usuario', owner, [target]);
    assert.ok(sent.at(-1).text.endsWith(WARNING));
    assert.match(sent.at(-1).text, /El dolor revela la verdad/);
    globalThis.fetch = async () => ({ ok: false, status: 429 });
    const ninja = '584249111101@s.whatsapp.net';
    await run('1@g.us', '.diario', ninja);
    assert.equal(sent.at(-1).text, `@584249111101, has recibido 75 Ryō. Tu saldo es 75 Ryō.`);
  } finally { globalThis.fetch = fetchOriginal; if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('Groq conversa solo en grupos activos, ignora citas y mantiene memoria aislada', async () => {
  const fetchOriginal = globalThis.fetch, oldKey = process.env.GROQ_API_KEY;
  const calls = [];
  process.env.GROQ_API_KEY = 'gsk_test';
  globalThis.fetch = async (_url, opts) => { calls.push(JSON.parse(JSON.parse(opts.body).messages[1].content)); return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: calls.length === 1 ? 'La paz exige sacrificio.' : `La paz exige una voluntad distinta ${['primera', 'segunda', 'tercera', 'cuarta', 'quinta'][calls.length % 5]}.` } }] }) }; };
  try {
    const a = '584249222201@s.whatsapp.net', b = '584249222202@s.whatsapp.net';
    await run('1@g.us', '.lider pain dime algo', a);
    assert.match(sent.at(-1).text, /Para ti soy Líder Pain o Pain-sama/);
    assert.match(sent.at(-1).text, /La paz exige sacrificio/);
    await run('1@g.us', '.liderpain Líder Pain, sigo aquí', a);
    assert.equal(calls.at(-1).charla_reciente.length, 1);
    await run('1@g.us', '.pain-sama Pain-sama, habla', b);
    assert.equal(calls.at(-1).charla_reciente.length, 0);
    const reply = (participant, text) => ({ key: { remoteJid: '1@g.us', participant: a }, message: { extendedTextMessage: { text, contextInfo: { participant, stanzaId: 'id', quotedMessage: { conversation: 'Hola' } } } } });
    const before = calls.length;
    await handleMessage(sock, reply(target, 'Una respuesta a otro usuario'));
    assert.equal(calls.length, before);
    const sentBefore = sent.length;
    await handleMessage(sock, reply(bot, 'eres idiota'));
    assert.equal(sent.length, sentBefore);
    assert.equal(calls.length, before);
    await run('1@g.us', '.liderpain eres idiota', a);
    assert.match(sent.at(-1).text, /sanción o degradar/);
    assert.equal(calls.length, before + 1);
    await run('6@g.us', '.liderpain Pain-sama hola', a);
    assert.equal(calls.length, before + 1);
    delete process.env.GROQ_API_KEY;
    await run('1@g.us', '.liderpain Pain-sama responde', a);
    assert.match(sent.at(-1).text, /Escucho tus palabras/);
  } finally { globalThis.fetch = fetchOriginal; if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('Groq recibe personaje, técnicas y resultado real de captura fallida', async () => {
  const fetchOriginal = globalThis.fetch, oldKey = process.env.GROQ_API_KEY, random = Math.random;
  const calls = [];
  process.env.GROQ_API_KEY = 'gsk_test';
  globalThis.fetch = async (_url, opts) => { calls.push(JSON.parse(JSON.parse(opts.body).messages[1].content)); return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'Amaterasu ilumina el campo, pero el sello se rompe.' } }] }) }; };
  try {
    await run('1@g.us', '.rango A @usuario', owner, [target]);
    Math.random = () => 0;
    await run('1@g.us', '.invocarbijuu', owner);
    Math.random = () => 0.99;
    await run('1@g.us', '.sellar', target);
    const call = calls.at(-1);
    assert.equal(call.accion, 'sellar');
    assert.match(call.resultado, /ha fallado/);
    assert.match(call.bestia, /Shukaku/);
    assert.equal(call.participantes[0].personaje, 'Itachi');
    assert.match(call.participantes[0].tecnicas, /Amaterasu/);
    assert.match(sent.at(-1).text, /sello ha fallado/);
    Math.random = () => 0;
    await run('1@g.us', '.sellar', target);
  } finally { globalThis.fetch = fetchOriginal; Math.random = random; if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('clanes conceden bono de trabajo, respetando plazo, salida y restauración', async () => {
  const ninja = '584249333301@s.whatsapp.net', other = '584249333302@s.whatsapp.net';
  const time = Date.now; let now = 2000000000000; Date.now = () => now;
  try {
    await run('1@g.us', '.crearclan Senju', owner);
    await run('1@g.us', '.unirmeclan Senju', ninja);
    await run('1@g.us', '.trabajar', ninja);
    assert.match(sent.at(-1).text, /20 Ryō/);
    assert.match(sent.at(-1).text, /privilegio de tu clan/);
    await run('1@g.us', '.patrullar', ninja);
    assert.match(sent.at(-1).text, /Espera/);
    await run('1@g.us', '.trabajar', other);
    assert.match(sent.at(-1).text, /15 Ryō/);
    now += 28800001;
    await run('1@g.us', '.salirclan', ninja);
    await run('1@g.us', '.patrullar', ninja);
    assert.match(sent.at(-1).text, /15 Ryō/);
    await run('1@g.us', '.eliminarclan Senju', owner);
  } finally { Date.now = time; }
});

test('Groq tiene tiempo límite y rechaza respuestas que alteran datos', async () => {
  const { groqText } = await import('../groq.js');
  const oldKey = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'gsk_test';
  try {
    assert.equal(await groqText({ tipo: 'accion' }, { timeoutMs: 10, fetcher: () => new Promise(() => {}) }), '');
    assert.equal(await groqText({ tipo: 'accion' }, { fetcher: async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'Has recibido 999 Ryō.' } }] }) }) }), '');
    assert.equal(await groqText({ tipo: 'accion' }, { fetcher: async () => { throw new Error('red'); } }), '');
  } finally { if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('los comandos institucionales y de consulta no pasan por Groq', async () => {
  const fetchOriginal = globalThis.fetch, oldKey = process.env.GROQ_API_KEY; let calls = 0;
  process.env.GROQ_API_KEY = 'gsk_test';
  globalThis.fetch = async () => { calls++; throw new Error('No debe invocarse'); };
  try {
    for (const cmd of ['.menu', '.presentacion', '.presentar', '.akatsuki', '.reglas', '.equipo', '.info Itachi', '.clanes', '.duos', '.tienda', '.recompensas', '.top', '.jerarquia', '.misiones', '.historial', '.profile', '.perfil', '.cartera', '.balance', '.grupos', '.respaldo']) await run('1@g.us', cmd, owner);
    assert.equal(calls, 0);
    await run('1@g.us', '.liderpain Pain-sama, ¿tú comprendes?', target);
    assert.match(sent.at(-1).text, /Para ti soy Líder Pain o Pain-sama/);
    assert.equal(calls, 3);
  } finally { globalThis.fetch = fetchOriginal; if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('solo el Dueño o el bot modifican rangos manualmente, incluso frente a administradores y miembros asignados', async () => {
  const admin = '584249991001@s.whatsapp.net', ninja = '584249991002@s.whatsapp.net';
  const original = sock.groupMetadata;
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: admin, admin: 'admin' }, { id: target }, { id: ninja }] });
  try {
    await run('1@g.us', '.rango C @usuario', owner, [ninja]);
    for (const who of [admin, target]) for (const command of ['.rango S @usuario', '.subirrango @usuario', '.bajarrango @usuario']) {
      await run('1@g.us', command, who, [ninja]);
      assert.match(sent.at(-1).text, /Solo el Dueño o el bot/);
    }
    assert.equal(JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')))[ninja].rango, 'C');
    await run('1@g.us', '.subirrango @usuario', bot, [ninja]);
    assert.equal(JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')))[ninja].rango, 'B');
    await run('1@g.us', '.medalla @usuario Honor', admin, [ninja]);
    assert.match(sent.at(-1).text, /medalla de honor/);
  } finally { sock.groupMetadata = original; }
});

test('reclutamiento y líderes solo dependen del Dueño o el bot y actualizan ambos clanes', async () => {
  const admin = '584249992001@s.whatsapp.net', a = '584249992002@s.whatsapp.net';
  const metadata = sock.groupMetadata;
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: admin, admin: 'admin' }, { id: target }, { id: a }] });
  try {
    await run('1@g.us', '.crearclan Clan Norte', owner);
    await run('1@g.us', '.crearclan Clan Sur', owner);
    await run('1@g.us', '.crearclan Falso', admin);
    assert.match(sent.at(-1).text, /No tienes autoridad/);
    await run('1@g.us', '.eliminarclan Clan Norte', admin);
    assert.match(sent.at(-1).text, /No tienes autoridad/);
    for (const sender of [admin, target]) for (const command of ['.reclutar @usuario Clan Norte', '.asignarliderclan Clan Norte @usuario']) {
      await run('1@g.us', command, sender, [a]);
      assert.match(sent.at(-1).text, /Solo el Dueño o el bot/);
    }
    await run('1@g.us', '.asignarliderclan Clan Norte @usuario', owner, [a]);
    await run('1@g.us', '.clan Clan Norte', owner);
    assert.match(sent.at(-1).text, /Líder: @584249992002/);
    let data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
    assert.equal(data[a].clan, 'Clan Norte');
    await run('1@g.us', '.reclutar @usuario Clan Sur', bot, [a]);
    data = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'perfiles.json')));
    assert.equal(data[a].clan, 'Clan Sur');
    let clans = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json')));
    assert.equal(clans['Clan Norte'].lider, undefined);
    await run('1@g.us', '.asignarliderclan Clan Sur @usuario', owner, [a]);
    await run('1@g.us', '.salirclan', a);
    clans = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json')));
    assert.equal(clans['Clan Sur'].lider, undefined);
    await run('1@g.us', '.eliminarclan Clan Norte', owner); await run('1@g.us', '.eliminarclan Clan Sur', owner);
  } finally { sock.groupMetadata = metadata; }
});

test('emblemas se comprimen, cobran solo cuando corresponde y se restauran con sus datos', async () => {
  const sharp = (await import('sharp')).default, { Readable } = await import('node:stream');
  const image = await sharp({ create: { width: 1000, height: 800, channels: 3, background: '#5b0000' } }).png().toBuffer();
  const chief = '584249993001@s.whatsapp.net', outsider = '584249993002@s.whatsapp.net';
  const time = Date.now; let now = 2200000000000; Date.now = () => now;
  const quote = (who, text = '.emblemaclan') => ({ key: { remoteJid: '1@g.us', participant: who }, message: { extendedTextMessage: { text, contextInfo: { stanzaId: 'image-id', participant: chief, quotedMessage: { imageMessage: { mimetype: 'image/png', fileLength: image.length } } } } } });
  const download = async () => Readable.from([image]);
  const state = name => JSON.parse(readFileSync(path.join(process.env.DATA_DIR, `${name}.json`)));
  try {
    await run('1@g.us', '.crearclan Clan Prueba', owner);
    await run('1@g.us', '.asignarliderclan Clan Prueba @usuario', owner, [chief]);
    await handleMessage(sock, quote(outsider, '.emblemaclan Clan Prueba'), download);
    assert.match(sent.at(-1).text, /Solo el Dueño/);
    await handleMessage(sock, quote(chief), download);
    assert.match(sent.at(-1).text, /Necesitas 100 Ryō/);
    await run('1@g.us', '.diario', chief); await run('1@g.us', '.trabajar', chief);
    now += 28800001; await run('1@g.us', '.trabajar', chief);
    const before = state('perfiles')[chief].ryo;
    await handleMessage(sock, quote(chief), async () => Readable.from([Buffer.from('imagen corrupta')]));
    assert.match(sent.at(-1).text, /No se ha cobrado/);
    assert.equal(state('perfiles')[chief].ryo, before);
    await handleMessage(sock, quote(chief), download);
    assert.equal(state('perfiles')[chief].ryo, before - 100);
    const saved = state('clanes');
    assert.equal(saved['Clan Prueba'].lider, chief);
    const buffer = Buffer.from(saved['Clan Prueba'].emblema, 'base64');
    const info = await sharp(buffer).metadata();
    assert.equal(info.format, 'jpeg'); assert.ok(info.width <= 640 && info.height <= 640);
    await run('1@g.us', '.clan Clan Prueba');
    assert.deepEqual(sent.at(-1).image, buffer);
    const { spawnSync } = await import('node:child_process');
    const script = `import { handleMessage } from './index.js'; const sock = { user: { id: '${bot}' }, sendMessage: async (_, msg) => console.log(JSON.stringify({ hasImage: Buffer.isBuffer(msg.image), caption: msg.caption })) }; await handleMessage(sock, { key: { remoteJid: '1@g.us', participant: '${owner}' }, message: { conversation: '.clan Clan Prueba' } });`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test' }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(JSON.parse(child.stdout.trim()).hasImage, true);
    assert.match(JSON.parse(child.stdout.trim()).caption, /Líder: @584249993001/);
    await run('1@g.us', '.respaldo', owner);
    const backupMessage = [...sent].reverse().find(message => message.fileName === 'clanes.json');
    assert.ok(backupMessage);
    assert.deepEqual(JSON.parse(readFileSync(backupMessage.document.url))['Clan Prueba'], saved['Clan Prueba']);
    assert.match(sent.findLast(message => message.caption?.includes('Líder: @584249993001')).caption, /Líder: @584249993001/);
    assert.ok(sent.findLast(message => message.caption?.includes('Líder: @584249993001')).mentions.includes(chief));
    await handleMessage(sock, quote(owner, '.emblemaclan Clan Prueba'), download);
    assert.equal(state('perfiles')[chief].ryo, before - 100);
    const backup = JSON.stringify(saved);
    const { Readable: Stream } = await import('node:stream');
    const restore = { key: { remoteJid: owner }, message: { extendedTextMessage: { text: '.restaurar', contextInfo: { stanzaId: 'backup', participant: bot, quotedMessage: { documentMessage: { fileName: 'clanes.json', caption: '『 RESPALDO AKATSUKI 』' } } } } } };
    await handleMessage(sock, restore, async () => Stream.from([Buffer.from(backup)]));
    assert.deepEqual(state('clanes')['Clan Prueba'], saved['Clan Prueba']);
    await run('1@g.us', '.clan Clan Prueba');
    assert.deepEqual(sent.at(-1).image, buffer);
    for (const invalid of ['not-base64', Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')]) {
      const malformed = JSON.stringify({ 'Clan Prueba': { lider: chief, emblema: invalid } });
      await handleMessage(sock, restore, async () => Stream.from([Buffer.from(malformed)]));
      assert.match(sent.at(-1).text, /datos actuales permanecen intactos/);
      assert.deepEqual(state('clanes')['Clan Prueba'], saved['Clan Prueba']);
    }
    await run('1@g.us', '.eliminarclan Clan Prueba', owner);
  } finally { Date.now = time; }
});

test('reuniones del clan mencionan solo miembros presentes, también con identidad LID', async () => {
  const chief = '584249994001@s.whatsapp.net', member = '584249994002@s.whatsapp.net', absent = '584249994003@s.whatsapp.net', other = '584249994004@s.whatsapp.net', lid = '998877@lid';
  const original = sock.groupMetadata;
  try {
    await run('1@g.us', '.crearclan Reunion', owner);
    await run('1@g.us', '.asignarliderclan Reunion @usuario', owner, [chief]);
    await run('1@g.us', '.reclutar @usuario Reunion', owner, [member]);
    await run('1@g.us', '.reclutar @usuario Reunion', owner, [absent]);
    sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: chief }, { id: lid, phoneNumber: member }, { id: other, admin: 'admin' }] });
    await run('1@g.us', '.reunion Reunion', other);
    assert.match(sent.at(-1).text, /Solo el Dueño/);
    await run('1@g.us', '.reunion Reunion', chief);
    assert.deepEqual(sent.at(-1).mentions, [chief, lid]);
    assert.ok(!sent.at(-1).mentions.includes(absent));
    assert.ok(!sent.at(-1).mentions.includes(other));
    sock.groupMetadata = async () => { throw new Error('sin metadatos'); };
    await run('1@g.us', '.reunion Reunion', owner);
    assert.match(sent.at(-1).text, /No puedo verificar/);
    sock.groupMetadata = original;
    await run('1@g.us', '.eliminarclan Reunion', owner);
  } finally { sock.groupMetadata = original; }
});

test('Groq utiliza la API oficial y descarta respuestas incompletas', async () => {
  const { groqText } = await import('../groq.js');
  const oldKey = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'gsk_test';
  try {
    let request;
    const result = await groqText({ tipo: 'conversacion', mensaje: 'hola' }, { fetcher: async (url, opts) => {
      request = { url, opts, body: JSON.parse(opts.body) };
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'El dolor enseña.' } }] }) };
    } });
    assert.equal(result, 'El dolor enseña.');
    assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(request.opts.headers.authorization, 'Bearer gsk_test');
    assert.equal(request.body.model, 'openai/gpt-oss-120b');
    assert.equal(request.body.messages[0].role, 'system');
    assert.equal(request.body.reasoning_effort, 'low');
    assert.equal(request.body.reasoning_format, 'hidden');
    assert.equal(request.body.max_completion_tokens, 1024);
    assert.equal(await groqText({ tipo: 'conversacion' }, { fetcher: async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: 'Texto incompleto' } }] }) }) }), '');
  } finally { if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('Baileys prepara imagen, leyenda y menciones del expediente de clan', async () => {
  const { generateWAMessageContent } = await import('@whiskeysockets/baileys');
  const sharp = (await import('sharp')).default;
  const image = await sharp({ create: { width: 60, height: 60, channels: 3, background: '#441111' } }).jpeg().toBuffer();
  const contents = await generateWAMessageContent({ image, caption: '『 CLAN 』\n◈ Líder: @584241111111', mentions: [target] }, { upload: async () => ({ mediaUrl: 'https://example.invalid/image', directPath: '/image' }) });
  assert.equal(contents.imageMessage.caption, '『 CLAN 』\n◈ Líder: @584241111111');
  assert.deepEqual(contents.imageMessage.contextInfo.mentionedJid, [target]);
  assert.ok(contents.imageMessage.mediaKey.length > 0);
});

test('el menú incluye todos los nuevos comandos de clan y la ubicación de los rangos', async () => {
  await run('1@g.us', '.menu');
  const menu = sent.at(-1).caption || sent.at(-1).text;
  for (const command of ['.reclutar', '.asignarliderclan', '.emblemaclan', '.reunion', '.clan', '.rango', '.subirrango', '.bajarrango']) assert.ok(menu.includes(command), command);
  assert.ok(menu.indexOf('.rango ') > menu.indexOf('*Solo el Dueño o el bot*'));
});

test('emblema comprueba datos reales, límite de descarga y autor de la cita', async () => {
  const { Readable } = await import('node:stream');
  const sharp = (await import('sharp')).default;
  const image = await sharp({ create: { width: 48, height: 48, channels: 3, background: '#111111' } }).jpeg().toBuffer();
  const quote = { key: { remoteJid: '1@g.us', participant: owner }, message: { extendedTextMessage: { text: '.emblemaclan Escudo', contextInfo: { stanzaId: 'quoted-1', participant: bot, quotedMessage: { imageMessage: { mimetype: 'image/jpeg' } } } } } };
  try {
    await run('1@g.us', '.crearclan Escudo', owner);
    await handleMessage(sock, quote, async message => { assert.equal(message.key.fromMe, true); assert.equal(message.key.id, 'quoted-1'); return Readable.from([image]); });
    const before = JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json')))['Escudo'].emblema;
    assert.ok(before);
    await handleMessage(sock, quote, async () => Readable.from([Buffer.alloc(5 * 1024 * 1024 + 1)]));
    assert.match(sent.at(-1).text, /No se ha cobrado/);
    assert.equal(JSON.parse(readFileSync(path.join(process.env.DATA_DIR, 'clanes.json')))['Escudo'].emblema, before);
  } finally { await run('1@g.us', '.eliminarclan Escudo', owner); }
});

test('Groq intenta el modelo alternativo ante 429, sin exponer la clave', async () => {
  const { groqText } = await import('../groq.js');
  const oldKey = process.env.GROQ_API_KEY, key = 'gsk_secret_test';
  const logs = [], calls = [], logger = { error: message => logs.push(message) };
  process.env.GROQ_API_KEY = key;
  try {
    const response = await groqText({ tipo: 'conversacion', mensaje: 'privado' }, { logger, fetcher: async (url, options) => {
      calls.push(JSON.parse(options.body).model);
      if (calls.length === 1) return { ok: false, status: 429, json: async () => ({ error: { code: 'rate_limit_exceeded', message: `fallo ${key}` } }) };
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'El dolor enseña.' } }] }) };
    } });
    assert.equal(response, 'El dolor enseña.');
    assert.deepEqual(calls, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    assert.match(logs.join(' '), /HTTP 429.*rate_limit_exceeded/);
    assert.ok(!logs.join(' ').includes(key));
    for (const status of [401]) {
      let count = 0;
      assert.equal(await groqText({ tipo: 'conversacion' }, { logger, fetcher: async () => { count++; return { ok: false, status, json: async () => ({ error: { message: 'fallo' } }) }; } }), '');
      assert.equal(count, 1);
    }
    assert.equal(await groqText({ tipo: 'conversacion' }, { logger, timeoutMs: 10, fetcher: async () => ({ ok: false, status: 429, json: async () => { await new Promise(r => setTimeout(r, 30)); return {}; } }) }), '');
    assert.match(logs.at(-1), /tiempo de espera agotado/);
  } finally { if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('Groq recibe ambos personajes y resultado real al aceptar un duelo', async () => {
  const a = '584248870001@s.whatsapp.net', b = '584248870002@s.whatsapp.net';
  const meta = sock.groupMetadata, random = Math.random, fetchOriginal = globalThis.fetch, oldKey = process.env.GROQ_API_KEY;
  const calls = [];
  sock.groupMetadata = async () => ({ participants: [{ id: bot, admin: 'admin' }, { id: owner }, { id: a }, { id: b }] });
  try {
    delete process.env.GROQ_API_KEY;
    await run('1@g.us', '.quitar Itachi', owner);
    await run('1@g.us', '.quitar Kisame', owner);
    await run('1@g.us', '.asignar Itachi @usuario', owner, [a]);
    await run('1@g.us', '.asignar Kisame @usuario', owner, [b]);
    await run('1@g.us', '.diario', a); await run('1@g.us', '.diario', b);
    process.env.GROQ_API_KEY = 'gsk_test';
    globalThis.fetch = async (_url, opts) => { calls.push(JSON.parse(JSON.parse(opts.body).messages[1].content)); return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'Las técnicas revelan la voluntad de los combatientes.' } }] }) }; };
    Math.random = () => 0;
    await run('1@g.us', '.duelo @usuario 20', a, [b]);
    assert.equal(calls.at(-1).accion, 'duelo');
    assert.match(calls.at(-1).resultado, /desafía/);
    await run('1@g.us', '.aceptar', b);
    const call = calls.at(-1);
    assert.equal(call.accion, 'aceptar');
    assert.match(call.resultado, /ha quebrado la defensa/);
    assert.deepEqual(new Set(call.participantes.map(p => p.personaje)), new Set(['Itachi', 'Kisame']));
    assert.match(call.participantes.find(p => p.personaje === 'Kisame').tecnicas, /Samehada/);
    assert.match(sent.at(-1).text, /Victoria: 20 Ryō/);
  } finally {
    sock.groupMetadata = meta; Math.random = random; globalThis.fetch = fetchOriginal;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});

test('Groq evita repetir comentarios recientes y no reintenta fuera del plazo global', async () => {
  const { groqText } = await import('../groq.js');
  const oldKey = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'gsk_test';
  let calls = 0, bodies = [];
  const ok = text => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: text } }] }) });
  try {
    const result = await groqText({ tipo: 'accion' }, { logger: { error() {} }, previousResponses: ['El dolor enseña.'], fetcher: async (_url, opts) => { bodies.push(JSON.parse(opts.body)); return ok(++calls === 1 ? 'EL DOLOR ENSEÑA. 🔥' : 'La voluntad supera al miedo.'); } });
    assert.equal(result, 'La voluntad supera al miedo.');
    assert.equal(calls, 2);
    assert.equal(bodies[0].temperature, 0.9);
    assert.deepEqual(JSON.parse(bodies[0].messages[1].content).respuestas_recientes_a_no_repetir, ['El dolor enseña.']);
    calls = 0;
    assert.equal(await groqText({ tipo: 'accion' }, { logger: { error() {} }, previousResponses: ['El dolor enseña.'], fetcher: async () => { calls++; return ok('El dolor enseña.'); } }), '');
    assert.equal(calls, 2);
    calls = 0;
    assert.equal(await groqText({ tipo: 'accion' }, { logger: { error() {} }, timeoutMs: 20, previousResponses: ['El dolor enseña.'], fetcher: async () => { calls++; if (calls === 1) return ok('El dolor enseña.'); return new Promise(() => {}); } }), '');
    assert.equal(calls, 2);
  } finally { if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('Groq recibe resultado de captura exitosa y habilidades asignadas', async () => {
  const oldKey = process.env.GROQ_API_KEY, fetchOriginal = globalThis.fetch, random = Math.random, time = Date.now;
  const ninja = '584248880001@s.whatsapp.net', calls = [];
  try {
    delete process.env.GROQ_API_KEY;
    await run('1@g.us', '.quitar Itachi', owner);
    await run('1@g.us', '.asignar Itachi @usuario', owner, [ninja]);
    await run('1@g.us', '.rango A @usuario', owner, [ninja]);
    Math.random = () => 0; Date.now = () => 2300000000000;
    await run('1@g.us', '.invocarbijuu', owner);
    process.env.GROQ_API_KEY = 'gsk_test';
    globalThis.fetch = async (_url, opts) => { calls.push(JSON.parse(JSON.parse(opts.body).messages[1].content)); return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'El Sharingan observa la bestia mientras las llamas de Amaterasu iluminan el sello.' } }] }) }; };
    await run('1@g.us', '.sellar', ninja);
    assert.match(calls.at(-1).resultado, /ha sellado/);
    assert.equal(calls.at(-1).participantes[0].personaje, 'Itachi');
    assert.match(calls.at(-1).participantes[0].tecnicas, /Sharingan/);
    assert.match(sent.at(-1).text, /Amaterasu/);
    assert.match(sent.at(-1).text, /recibe 200 Ryō/);
  } finally { globalThis.fetch = fetchOriginal; Math.random = random; Date.now = time; if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('comentarios de acción repetidos se sustituyen usando el historial reciente', async () => {
  const oldKey = process.env.GROQ_API_KEY, fetchOriginal = globalThis.fetch, calls = [];
  process.env.GROQ_API_KEY = 'gsk_test';
  globalThis.fetch = async (_url, opts) => {
    const data = JSON.parse(JSON.parse(opts.body).messages[1].content); calls.push(data);
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: calls.length < 3 ? 'La paz tiene un precio.' : 'La voluntad da forma al destino.' } }] }) };
  };
  try {
    await run('1@g.us', '.diario', '584249919901@s.whatsapp.net');
    await run('1@g.us', '.diario', '584249919902@s.whatsapp.net');
    assert.equal(calls.length, 3);
    assert.ok(calls[1].respuestas_recientes_a_no_repetir.includes('La paz tiene un precio.'));
    assert.notEqual(calls[0].perspectiva, calls[1].perspectiva);
    assert.match(sent.at(-1).text, /La voluntad da forma al destino/);
  } finally { globalThis.fetch = fetchOriginal; if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey; }
});

test('Groq usa respaldo GPT-OSS ante 404 y oculta razonamiento', async () => {
  const { groqText } = await import('../groq.js');
  const old = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'gsk_test';
  const calls = [];
  try {
    const result = await groqText({ tipo: 'conversacion' }, { logger: { error() {} }, fetcher: async (url, opts) => {
      const body = JSON.parse(opts.body); calls.push({ url, body });
      if (calls.length === 1) return { ok: false, status: 404, json: async () => ({ error: { code: 'model_not_found' } }) };
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '<think>razonamiento privado</think>La paz exige disciplina.' } }] }) };
    } });
    assert.equal(result, 'La paz exige disciplina.');
    assert.deepEqual(calls.map(c => c.body.model), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    assert.equal(calls[1].body.reasoning_effort, 'low');
    assert.equal(calls[1].body.reasoning_format, 'hidden');
  } finally { if (old === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = old; }
});

test('Groq consulta modelos activos cuando fallan ambos y elige el primer chat reconocido', async () => {
  const { groqText } = await import('../groq.js');
  const old = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'gsk_test';
  const calls = [];
  try {
    const result = await groqText({ tipo: 'conversacion' }, { logger: { error() {} }, fetcher: async (url, opts) => {
      calls.push({ url, opts });
      assert.equal(opts.headers.authorization, 'Bearer gsk_test');
      if (opts.method === 'GET') return { ok: true, json: async () => ({ data: [
        { id: 'whisper-large-v3', active: true }, { id: 'meta-llama/llama-prompt-guard-2-22m', active: true },
        { id: 'qwen/qwen-inactivo', active: false }, { id: 'openai/gpt-oss-120b', active: true },
        { id: 'qwen/qwen3.8-27b', active: true }, { id: 'llama-later', active: true }
      ] }) };
      const body = JSON.parse(opts.body);
      if (body.model !== 'qwen/qwen3.8-27b') return { ok: false, status: 404, json: async () => ({ error: { code: 'model_not_found' } }) };
      assert.equal(body.reasoning_effort, undefined);
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'La voluntad prevalece.' } }] }) };
    } });
    assert.equal(result, 'La voluntad prevalece.');
    assert.equal(calls.length, 4);
    assert.equal(calls[2].url, 'https://api.groq.com/openai/v1/models');
    assert.equal(calls[2].opts.method, 'GET');
    assert.equal(JSON.parse(calls[3].opts.body).model, 'qwen/qwen3.8-27b');
  } finally { if (old === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = old; }
});

test('Groq no usa modelos incompatibles y respeta el tiempo total al descubrir', async () => {
  const { groqText } = await import('../groq.js');
  const old = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'gsk_test';
  const logger = { error() {} };
  try {
    let calls = [];
    const result = await groqText({ tipo: 'conversacion' }, { logger, fetcher: async (url, opts) => {
      calls.push(opts.method);
      if (opts.method === 'GET') return { ok: true, json: async () => ({ data: [{ id: 'unknown-model' }, { id: 'whisper-large-v3' }] }) };
      return { ok: false, status: 503, json: async () => ({}) };
    } });
    assert.equal(result, ''); assert.deepEqual(calls, ['POST', 'POST', 'GET']);
    calls = [];
    assert.equal(await groqText({ tipo: 'conversacion' }, { logger, timeoutMs: 15, fetcher: async (_url, opts) => {
      calls.push(opts.method);
      if (opts.method === 'GET') return new Promise(() => {});
      return { ok: false, status: 429, json: async () => ({}) };
    } }), '');
    assert.deepEqual(calls, ['POST', 'POST', 'GET']);
  } finally { if (old === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = old; }
});
