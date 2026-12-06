import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'pain-test-'));
const { handleMessage, handleParticipants, startHttpServer, acceptUpsert, WARNING } = await import('../index.js');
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
    assert.match(sent.at(-1).text, /AKATSUKI/);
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
    assert.match(sent.at(-1).text, /No tienes autoridad/);
  }
  await run('1@g.us', '.rango A @usuario', owner, [normal]);
  await run('1@g.us', '.subirrango @usuario', target, [normal]);
  await run('1@g.us', '.bajarrango @usuario', target, [normal]);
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
  await run('1@g.us', '.mision @usuario Vigilar', owner, [recipient]);
  await run('1@g.us', '.completarmision @usuario', owner, [recipient]);
  await run('1@g.us', '.completarmision @usuario', owner, [recipient]);
  await run('1@g.us', '.balance', recipient);
  assert.match(sent.at(-1).text, /Ryō: 300/);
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
  await run('1@g.us', '.crearclan Hyuga', owner);
  assert.match(sent.at(-1).text, /tres clanes/);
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
  assert.deepEqual(Object.keys(clans), ['Uzumaki', 'Senju']);
});

test('la restauración no permite superar el límite de clanes ni duplicar nombres', async () => {
  const { Readable } = await import('node:stream');
  const quote = { stanzaId: 'copia', participant: bot, quotedMessage: { documentMessage: { fileName: 'clanes.json', caption: '『 RESPALDO AKATSUKI 』', url: 'https://example.invalid' } } };
  const message = { key: { remoteJid: owner }, message: { extendedTextMessage: { text: '.restaurar', contextInfo: quote } } };
  const original = readFileSync(path.join(process.env.DATA_DIR, 'clanes.json'), 'utf8');
  for (const data of [{ A: {}, B: {}, C: {}, D: {} }, { Uchiha: {}, uchiha: {} }]) {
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
