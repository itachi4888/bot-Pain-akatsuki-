import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser, useMultiFileAuthState, downloadMediaMessage } from '@whiskeysockets/baileys';
import pino from 'pino';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import http from 'node:http';

// Números internacionales sin + ni espacios. Las variables de entorno prevalecen.
const BOT_NUMBER = process.env.BOT_NUMBER || '584244494407';
const OWNER_NUMBER = process.env.OWNER_NUMBER || '584247771355';
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const AUTH_DIR = path.resolve(process.env.AUTH_DIR || path.join(DATA_DIR, 'auth'));
const MENU_IMAGE = './media/pain_menu.jpg';
const SPEECH_AUDIO = './media/pain_akatsuki.mp3';
const SPEECH_AUDIO_URL = 'https://www.myinstants.com/media/sounds/tmpfrnrbdpw.mp3';
const MAIN_ROLES = ['Itachi', 'Konan', 'Kisame', 'Deidara', 'Sasori', 'Hidan', 'Kakuzu', 'Obito', 'Zetsu', 'Orochimaru'];
const EXTRA_ROLES = ['Madara', 'Sasuke', 'Nagato'];
const ROLES = [...MAIN_ROLES, ...EXTRA_ROLES];
const PRESENTATION_ROLES = ['Konan', 'Itachi', 'Kisame', 'Sasori', 'Deidara', 'Kakuzu', 'Hidan', 'Orochimaru', 'Zetsu'];
const WARNING = 'Solo puedes tener 5 sanciones acumuladas, si llegas al límite serás expulsado por desleal a nuestros principios.';
const logger = pino({ level: 'silent' });

if (!/^\d{8,15}$/.test(BOT_NUMBER) || !/^\d{8,15}$/.test(OWNER_NUMBER)) throw new Error('BOT_NUMBER y OWNER_NUMBER deben contener números internacionales sin símbolos.');
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(AUTH_DIR, { recursive: true });

function load(name) {
  const file = path.join(DATA_DIR, `${name}.json`);
  if (!existsSync(file)) writeFileSync(file, '{}\n', { mode: 0o600 });
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`Datos inválidos en ${file}`);
  return data;
}
const groups = load('grupos');
const members = load('miembros');
const discipline = load('disciplina');
const profiles = load('perfiles');
const clans = load('clanes');
const RANKS = ['E', 'D', 'C', 'B', 'A', 'S', 'S+'];
const AUDIT_NOTICE = 'Todo miembro en Rango S+ con más de 3 a 4 meses de antigüedad en el bot será auditado para evaluar su ascenso a Administrador.';
function save(name, data) {
  const file = path.join(DATA_DIR, `${name}.json`);
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  renameSync(temp, file);
}
// Conserva la asignación existente al renombrar el puesto.
if (members.Tobi && !members.Obito) {
  members.Obito = members.Tobi;
  delete members.Tobi;
  save('miembros', members);
}
const norm = jid => jid ? jidNormalizedUser(jid) : '';
const tag = jid => '@' + jid.split('@')[0];
const ownerJid = `${OWNER_NUMBER}@s.whatsapp.net`;
const botJid = `${BOT_NUMBER}@s.whatsapp.net`;

// Serializar eventos evita carreras en el límite de grupos y los contadores.
let queue = Promise.resolve();
function enqueue(task) {
  queue = queue.then(task).catch(err => console.error('Error al procesar un evento:', err.message));
}
async function canonical(sock, jid) {
  jid = norm(jid);
  if (jid.endsWith('@lid')) {
    try { return norm(await sock.signalRepository.lidMapping.getPNForLID(jid)) || jid; } catch { return jid; }
  }
  return jid;
}
async function same(sock, a, b) {
  if (!a || !b) return false;
  return (await canonical(sock, a)) === (await canonical(sock, b));
}
async function isOwner(sock, jid) { return same(sock, jid, ownerJid); }
async function isBot(sock, jid) {
  return await same(sock, jid, botJid) || await same(sock, jid, sock.user?.id) || await same(sock, jid, sock.user?.lid);
}
async function isLeader(sock, jid) { return await isOwner(sock, jid) || await isBot(sock, jid); }
async function isAuthorized(sock, jid) {
  if (await isLeader(sock, jid)) return true;
  for (const member of Object.values(members)) if (member && await same(sock, member, jid)) return true;
  return false;
}
function contentOf(message) {
  let m = message;
  for (let i = 0; i < 5 && m; i++) {
    const wrapped = m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension || m.documentWithCaptionMessage;
    if (!wrapped) break;
    m = wrapped.message;
  }
  return m || {};
}
function extract(message) {
  const m = contentOf(message);
  const part = m.extendedTextMessage || m.imageMessage || m.videoMessage || m.documentMessage || {};
  return { text: m.conversation || part.text || part.caption || '', context: part.contextInfo || {} };
}
async function targetOf(sock, context) {
  return canonical(sock, context.mentionedJid?.[0] || context.participant || '');
}
function roleFor(value) { return ROLES.find(role => role.toLowerCase() === value.toLowerCase()); }
function roster(roles = MAIN_ROLES) {
  return roles.map(role => `| ${role}: ${members[role] ? tag(members[role]) : 'Vacante'}`).join('\n');
}
function rosterMentions(roles = ROLES) { return [...new Set(roles.map(role => members[role]).filter(Boolean))]; }
function extraRoster() {
  const fullNames = { Madara: 'Madara Uchiha', Sasuke: 'Sasuke Uchiha', Nagato: 'Nagato Uzumaki' };
  return 'Otros:\n' + EXTRA_ROLES.map(role => `◈ *${fullNames[role]}:* ${members[role] ? tag(members[role]) : 'Vacante'}`).join('\n');
}
const menu = `╔══『 AKATSUKI 』══
| *El dolor conduce a la paz.*
| *Identidad y Perfil*
| .profile / .perfil [@usuario] — expediente ninja
| .historial [@usuario] — disciplina
| .top / .jerarquia — clasificación ninja
| .llegue / .me retiro — presencia o retirada
| *Clanes*
| .clanes / .clan [nombre] — consultar clanes
| .unirmeclan [nombre] / .salirclan — cambiar pertenencia
| *Misiones e Información*
| .misiones — misiones activas
| .reglas — leyes de Akatsuki
| .menu — consultar el menú
| .equipo — consultar los puestos
| .presentacion / .presentar / .akatsuki — presentación
| .info [personaje] — consultar una ficha
| .rw [texto] — recibir mi respuesta
| *Economía ninja*
| .cartera / .balance [@usuario] — consultar Ryō
| .diario — 75 Ryō cada 24 horas
| .trabajar / .patrullar — 15 Ryō cada 8 horas
| .donar @usuario [cantidad] — transferir Ryō
| .tienda — consultar artículos
| .buyperdon / .buytitulo [texto] / .buyrango — comprar
| *Administración y Rango*
| .subirrango / .bajarrango @usuario
| .rango [E/D/C/B/A/S/S+] @usuario
| .medalla @usuario [nombre] / .quitarmedalla @usuario [número]
| .logro @usuario [descripción] / .quitarlogro @usuario [número]
| .mision @usuario [descripción] / .completarmision @usuario
| .asignar [personaje] @usuario / .quitar [personaje]
| .bienvenida — controlar entradas y salidas
| .empezar reunion / .terminar reunion
| .convocacion — convocar al grupo
| .expulsar / .kick / .expulsar de akatsuki @usuario
| *Disciplina*
| .sancion / .merito / .quitar sancion @usuario
| *Solo el Dueño o el bot*
| .pain — activar o desactivar el grupo
| .crearclan / .eliminarclan [nombre] — administrar clanes (Dueño o bot)
| .respaldo / .restaurar — copia de datos (Dueño o bot)
╚══════════════`;
// Fichas breves; las relaciones y cargos pueden variar según la etapa de la historia.
const INFO = {
  pain: ['Pain (Nagato Uzumaki)', 'Amegakure', '零 — cero', 'Konan', 'Rinnegan y los Seis Caminos del Dolor', 'El dolor es el camino hacia la paz.'],
  konan: ['Konan', 'Amegakure', '白 — blanco', 'Pain', 'técnicas de papel y explosivos', 'Su voluntad no se quebró ante la guerra.'],
  itachi: ['Itachi Uchiha', 'Konohagakure, renegado', '朱 — bermellón', 'Kisame', 'Sharingan, genjutsu y Amaterasu', 'Soportó en silencio el peso de sus decisiones.'],
  kisame: ['Kisame Hoshigaki', 'Kirigakure, renegado', '南 — sur', 'Itachi', 'Samehada y técnicas de agua', 'Su lealtad sobrevivió a la mentira.'],
  sasori: ['Sasori de la Arena Roja', 'Sunagakure, renegado', '玉 — joya', 'Deidara; antes Orochimaru', 'marionetas y venenos', 'Quiso hacer eterna una existencia efímera.'],
  deidara: ['Deidara', 'Iwagakure, renegado', '青 — azul', 'Sasori; después Tobi', 'arcilla explosiva', 'Su arte ardió con su propia vida.'],
  kakuzu: ['Kakuzu', 'Takigakure, renegado', '北 — norte', 'Hidan', 'hilos y corazones elementales', 'Ni su codicia pudo comprar la eternidad.'],
  hidan: ['Hidan', 'Yugakure, renegado', '三 — tres', 'Kakuzu', 'inmortalidad y ritual de Jashin', 'Su devoción era tan feroz como ciega.'],
  orochimaru: ['Orochimaru', 'Konohagakure, renegado', '空 — vacío', 'Sasori durante su etapa en Akatsuki', 'técnicas prohibidas y serpientes', 'Su ambición terminó por aislarlo.'],
  zetsu: ['Zetsu', 'origen artificial; asociado a Kusagakure', '亥 — jabalí', 'sin compañero fijo', 'espionaje, infiltración y manipulación', 'Sus secretos penetran donde otros no llegan.'],
  tobi: ['Obito Uchiha, bajo el alias Tobi', 'Konohagakure, renegado', '玉 — joya, heredado de Sasori', 'Deidara como Tobi', 'Sharingan y Kamui', 'La máscara ocultaba una voluntad peligrosa.'],
  obito: ['Obito Uchiha', 'Konohagakure, renegado', '玉 — joya, durante su etapa como Tobi', 'Deidara como Tobi', 'Sharingan y Kamui', 'Convirtió su pérdida en un proyecto de guerra.'],
  madara: ['Madara Uchiha', 'Konohagakure, renegado', 'ninguno confirmado', 'Obito como aliado', 'Sharingan, Rinnegan y combate a gran escala', 'Su sombra sobrevivió a su era.'],
  nagato: ['Nagato Uzumaki', 'Amegakure', '零 — cero, portado como Pain', 'Konan', 'Rinnegan y control de los Seis Caminos', 'La guerra forjó su resolución.'],
  sasuke: ['Sasuke Uchiha', 'Konohagakure, renegado', 'ninguno confirmado', 'Taka; colaboró con Tobi', 'Sharingan, Rinnegan y técnicas de rayo', 'Su odio fue un arma de doble filo.']
};
function characterInfo(name) {
  const entry = INFO[name.toLowerCase()];
  if (!entry) return `Indica un nombre válido. Disponibles: ${Object.keys(INFO).join(', ')}.`;
  const [full, village, ring, partner, abilities, judgment] = entry;
  return `『 ${full.toUpperCase()} 』\n◈ Origen: ${village}.\n◈ Anillo: ${ring}.\n◈ Compañero: ${partner}.\n◈ Especialidad: ${abilities}.\n— ${judgment}`;
}
async function send(sock, group, text, mentions = []) { await sock.sendMessage(group, { text, mentions }); }
async function groupInfo(sock, group) { return sock.groupMetadata(group); }
async function participantIdentity(sock, p) { return canonical(sock, p.phoneNumber || p.id); }
async function senderIsGroupAdmin(sock, group, sender, alternate) {
  const metadata = await groupInfo(sock, group);
  for (const p of metadata.participants) {
    if (p.admin !== 'admin' && p.admin !== 'superadmin') continue;
    for (const id of [p.id, p.lid, p.phoneNumber]) {
      if (await same(sock, id, sender) || await same(sock, id, alternate)) return true;
    }
  }
  return false;
}
async function botIsAdmin(sock, metadata) {
  for (const p of metadata.participants) {
    if ((await same(sock, p.id, sock.user?.id) || await same(sock, p.id, sock.user?.lid) || await same(sock, p.lid, sock.user?.lid) || await same(sock, p.phoneNumber, sock.user?.id)) && (p.admin === 'admin' || p.admin === 'superadmin')) return true;
  }
  return false;
}
// Nunca expulsar un LID cuya identidad no pueda verificarse: podría ser el Dueño o el bot.
async function safeRemovalTarget(sock, metadata, target) {
  const identity = await canonical(sock, target);
  for (const p of metadata.participants) {
    if (await same(sock, p.id, target) || await same(sock, p.lid, target) || await same(sock, p.phoneNumber, target)) {
      const pn = await canonical(sock, p.phoneNumber || p.id);
      if (!pn.endsWith('@s.whatsapp.net') || await isLeader(sock, pn) || await isLeader(sock, identity)) return '';
      return p.id;
    }
  }
  return '';
}
async function removeParticipant(sock, group, target) {
  const result = await sock.groupParticipantsUpdate(group, [target], 'remove');
  const status = result?.[0]?.status;
  if (!status || !String(status).startsWith('2')) throw new Error(`WhatsApp rechazó la expulsión (${status || 'sin respuesta'}).`);
}
async function presentMembers(sock, metadata) {
  const result = [];
  for (const p of metadata.participants) {
    const identity = await participantIdentity(sock, p);
    for (const member of rosterMentions()) {
      if (await same(sock, identity, member) || await same(sock, p.id, member) || await same(sock, p.lid, member)) { result.push(p.id); break; }
    }
  }
  return [...new Set(result)];
}

// El rango, las medallas y los logros son globales; las misiones activas pertenecen al grupo.
function profileOf(jid) {
  return profiles[jid] || { rango: 'E', medallas: [], logros: [], misiones: {}, historial: [], ryo: 0, ticketsPerdon: 0, titulo: '', fechaIngreso: new Date().toISOString(), ultimoDiario: null, ultimoTrabajo: null };
}
function ensureProfile(jid) {
  const profile = profileOf(jid);
  const defaults = { ryo: 0, ticketsPerdon: 0, titulo: '', fechaIngreso: new Date().toISOString(), ultimoDiario: null, ultimoTrabajo: null };
  let changed = !profiles[jid];
  for (const [key, value] of Object.entries(defaults)) if (profile[key] === undefined) { profile[key] = value; changed = true; }
  if (changed) storeProfile(jid, profile);
  return profile;
}
function seniority(profile) {
  const start = new Date(profile.fechaIngreso);
  const now = new Date();
  const days = Math.max(0, Math.floor((now - start) / 86400000));
  let months = (now.getUTCFullYear() - start.getUTCFullYear()) * 12 + now.getUTCMonth() - start.getUTCMonth();
  if (now.getUTCDate() < start.getUTCDate()) months--;
  return `${days} días | ${Math.max(0, months)} meses`;
}
function canAdd(amount, extra) { return Number.isSafeInteger(amount) && Number.isSafeInteger(amount + extra); }
function timeRemaining(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min ${seconds % 60} s`;
}
function storeProfile(jid, profile) { profiles[jid] = profile; save('perfiles', profiles); }
function addHistory(profile, action) { profile.historial.push({ fecha: new Date().toISOString(), accion: action }); }
function argumentAfterMention(args, context) {
  return context.mentionedJid?.length ? args.replace(/(^|\s)@\S+/, '$1').trim() : args.trim();
}
async function roleName(sock, jid) {
  const full = { Itachi: 'Itachi Uchiha', Kisame: 'Kisame Hoshigaki', Madara: 'Madara Uchiha', Sasuke: 'Sasuke Uchiha', Nagato: 'Nagato Uzumaki', Obito: 'Obito Uchiha' };
  for (const role of ROLES) if (members[role] && await same(sock, members[role], jid)) return full[role] || role;
  return 'Miembro / Aspirante';
}
function listItems(items, field) {
  return items.length ? items.map((item, index) => `• ${index + 1}. ${item[field]} — ${item.fecha.slice(0, 10)}`).join('\n') : '• Ninguna';
}
const RULES = `『 LEYES DE AKATSUKI 』
◈ Respeta a los miembros y acata las decisiones de la organización.
◈ No ataques, acoses ni discrimines a quienes comparten este dominio.
◈ No difundas contenido ilegal, datos privados ni publicidad no autorizada.
◈ Cumple las misiones y conserva la disciplina durante las reuniones.
◈ Las faltas tienen consecuencias. Comprende el dolor antes de exigir paz.
◈ ${AUDIT_NOTICE}`;
const BACKUP_MARKER = '『 RESPALDO AKATSUKI 』';
const MAX_RESTORE_BYTES = 10 * 1024 * 1024;
const stateFiles = { grupos: groups, miembros: members, disciplina: discipline, perfiles: profiles, clanes: clans };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function validState(name, data) {
  if (!isObject(data) || Object.keys(data).some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) return false;
  const values = Object.values(data);
  if (name === 'grupos') return values.every(g => isObject(g) && (g.active === undefined || typeof g.active === 'boolean') && (g.welcome === undefined || typeof g.welcome === 'boolean')) && values.filter(g => g.active).length <= 5;
  if (name === 'miembros') return Object.entries(data).every(([role, jid]) => ROLES.includes(role) && typeof jid === 'string' && /@(s\.whatsapp\.net|lid)$/.test(jid));
  if (name === 'disciplina') return values.every(v => isObject(v) && Number.isSafeInteger(v.sanciones) && v.sanciones >= 0 && v.sanciones <= 5 && Number.isSafeInteger(v.meritos) && v.meritos >= 0);
  if (name === 'perfiles') return values.every(p => isObject(p) && RANKS.includes(p.rango) && Array.isArray(p.medallas) && p.medallas.every(x => isObject(x) && typeof x.nombre === 'string' && typeof x.fecha === 'string') && Array.isArray(p.logros) && p.logros.every(x => isObject(x) && typeof x.descripcion === 'string' && typeof x.fecha === 'string') && Array.isArray(p.historial) && isObject(p.misiones) && Object.values(p.misiones).every(m => isObject(m) && typeof m.descripcion === 'string') && ['ryo', 'ticketsPerdon'].every(k => p[k] === undefined || (Number.isSafeInteger(p[k]) && p[k] >= 0)) && (p.titulo === undefined || (typeof p.titulo === 'string' && Array.from(p.titulo).length <= 25)) && (p.fechaIngreso === undefined || (typeof p.fechaIngreso === 'string' && Number.isFinite(Date.parse(p.fechaIngreso)))) && ['ultimoDiario', 'ultimoTrabajo'].every(k => p[k] == null || (Number.isSafeInteger(p[k]) && p[k] >= 0)));
  if (name === 'clanes') {
    const names = Object.keys(data);
    return names.length <= 3 && new Set(names.map(clan => clan.toLocaleLowerCase())).size === names.length && values.every(isObject);
  }
  return true;
}
function authSharesDataDirectory() { return DATA_DIR === AUTH_DIR || DATA_DIR.startsWith(AUTH_DIR + path.sep); }
function validBackupFile(name) {
  return typeof name === 'string' && name.length <= 200 && name.endsWith('.json') && !/[\/\\\0]/.test(name) && name !== '.json' && name.toLowerCase() !== 'creds.json' && !authSharesDataDirectory();
}
function restoreData(filename, data) {
  if (!validBackupFile(filename)) throw new Error('Nombre de archivo no permitido.');
  const name = filename.slice(0, -5);
  if (!validState(name, data)) throw new Error('El contenido no cumple el formato esperado.');
  // Escritura atómica antes de modificar el estado de la instancia.
  save(name, data);
  const state = Object.hasOwn(stateFiles, name) ? stateFiles[name] : null;
  if (state) { for (const key of Object.keys(state)) delete state[key]; Object.assign(state, data); }
}
async function handleBackup(sock, msg, command, sender, context, download) {
  const privateJid = msg.key.fromMe ? `${BOT_NUMBER}@s.whatsapp.net` : await canonical(sock, sender);
  if (!privateJid.endsWith('@s.whatsapp.net') && !privateJid.endsWith('@lid')) return;
  if (command === 'respaldo') {
    if (authSharesDataDirectory()) return send(sock, privateJid, 'No puedo respaldar: las credenciales comparten el directorio de datos.');
    const files = readdirSync(DATA_DIR, { withFileTypes: true }).filter(entry => entry.isFile() && validBackupFile(entry.name)).map(entry => entry.name).sort();
    if (!files.length) return send(sock, privateJid, 'No existen archivos de datos para respaldar.');
    let failures = 0;
    for (const file of files) {
      try {
        await sock.sendMessage(privateJid, { document: { url: path.join(DATA_DIR, file) }, fileName: file, mimetype: 'application/json', caption: BACKUP_MARKER });
      } catch { failures++; }
    }
    if (failures) await send(sock, privateJid, `No pude enviar ${failures} archivo(s) del respaldo. Solicita la copia de nuevo.`);
    return;
  }
  const quoted = contentOf(context.quotedMessage);
  const doc = quoted.documentMessage;
  if (!doc || doc.caption !== BACKUP_MARKER || !validBackupFile(doc.fileName || '') || !context.stanzaId) return send(sock, privateJid, 'Responde a un documento JSON de mi respaldo para restaurarlo.');
  try {
    if (Number(doc.fileLength || 0) > MAX_RESTORE_BYTES) throw new Error('El archivo supera el límite de 10 MB.');
    const quotedMessage = { key: { remoteJid: msg.key.remoteJid, id: context.stanzaId, participant: context.participant, fromMe: true }, message: quoted };
    const stream = await download(quotedMessage, 'stream', {}, { logger, reuploadRequest: sock.updateMediaMessage });
    const chunks = []; let size = 0;
    for await (const chunk of stream) { size += chunk.length; if (size > MAX_RESTORE_BYTES) { stream.destroy?.(); throw new Error('El archivo supera el límite de 10 MB.'); } chunks.push(chunk); }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    restoreData(doc.fileName, data);
    await send(sock, privateJid, `El archivo ${doc.fileName} ha sido restaurado. Mi voluntad sigue intacta.`);
  } catch { await send(sock, privateJid, 'No pude restaurar el archivo. Los datos actuales permanecen intactos.'); }
}
async function handleMessage(sock, msg, download = downloadMediaMessage) {
  const group = msg.key.remoteJid;
  const isGroup = group?.endsWith('@g.us');
  const isPrivate = group?.endsWith('@s.whatsapp.net') || group?.endsWith('@lid');
  if ((!isGroup && !isPrivate) || !msg.message) return;
  if (isGroup && groups[group]?.active) {
    const author = msg.key.fromMe ? (sock.user?.id || `${BOT_NUMBER}@s.whatsapp.net`) : (msg.key.participantAlt || msg.key.participant);
    if (author) ensureProfile(await canonical(sock, author));
  }
  const { text, context } = extract(msg.message);
  if (!text.startsWith('.')) return;
  const initial = text.match(/^\.([\p{L}]+)/u);
  if (!initial) return;
  const registered = new Set(['pain', 'menu', 'equipo', 'presentacion', 'presentar', 'akatsuki', 'info', 'llegue', 'me', 'rw', 'bienvenida', 'asignar', 'quitar', 'empezar', 'terminar', 'convocacion', 'expulsar', 'kick', 'sancion', 'merito', 'subirrango', 'bajarrango', 'rango', 'medalla', 'quitarmedalla', 'logro', 'profile', 'perfil', 'mision', 'misiones', 'completarmision', 'historial', 'reglas', 'quitarlogro', 'crearclan', 'eliminarclan', 'clanes', 'clan', 'unirmeclan', 'salirclan', 'top', 'jerarquia', 'respaldo', 'restaurar', 'diario', 'trabajar', 'patrullar', 'cartera', 'balance', 'donar', 'tienda', 'buyperdon', 'buytitulo', 'buyrango']);
  if (!registered.has(initial[1].toLowerCase())) {
    if (groups[group]?.active) await send(sock, group, 'Desconozco ese jutsu barato que no tiene ningún fundamento. Escribe .menu para conocer tu lugar.');
    return;
  }
  const match = text.trim().match(/^\.([\p{L}]+)(?:\s+([\s\S]*))?$/u);
  if (!match) return;
  const command = match[1].toLowerCase();
  const args = (match[2] || '').trim();
  const sender = msg.key.fromMe ? norm(sock.user?.id || `${BOT_NUMBER}@s.whatsapp.net`) : norm(isGroup ? (msg.key.participantAlt || msg.key.participant) : (msg.key.remoteJidAlt || group));
  if (!sender) return;
  const owner = await isOwner(sock, sender) || await isOwner(sock, msg.key.participant);
  const bot = msg.key.fromMe || await isBot(sock, sender) || await isBot(sock, msg.key.participant);
  const leader = owner || bot;
  if (['respaldo', 'restaurar'].includes(command)) {
    if (!leader) return;
    if (isGroup && !groups[group]?.active) return;
    return handleBackup(sock, msg, command, sender, context, download);
  }
  if (!isGroup) return;
  if (command === 'pain' && !args) {
    if (!leader) return;
    const current = groups[group] || {};
    if (!current.active && Object.values(groups).filter(g => g.active).length >= 5) return send(sock, group, 'El límite de cinco dominios activos ya está establecido.');
    current.active = !current.active;
    groups[group] = current; save('grupos', groups);
    return send(sock, group, current.active ? 'Este dominio conocerá el dolor.' : 'Mi voluntad abandona este dominio.');
  }
  if (!groups[group]?.active) return;
  const senderId = await canonical(sock, sender);
  ensureProfile(senderId);
  if ((command === 'me' && !/^retiro$/i.test(args)) || (['empezar', 'terminar'].includes(command) && !/^reunion$/i.test(args))) return send(sock, group, 'Desconozco ese jutsu barato que no tiene ningún fundamento. Escribe .menu para conocer tu lugar.');
  if (command === 'menu' && !args) {
    if (existsSync(MENU_IMAGE)) return sock.sendMessage(group, { image: { url: MENU_IMAGE }, caption: menu });
    return send(sock, group, menu);
  }
  if (command === 'equipo' && !args) return send(sock, group, `『 AKATSUKI 』\n${roster()}\n\n${extraRoster()}`, rosterMentions());
  if (['presentacion', 'presentar', 'akatsuki'].includes(command) && !args) {
    const roles = members.Obito ? [...PRESENTATION_ROLES, 'Obito'] : PRESENTATION_ROLES;
    await send(sock, group, `*Akatsuki se ha reunido...*\n\n${roster(roles)}\n\n${extraRoster()}`, rosterMentions([...roles, ...EXTRA_ROLES]));
    try {
      const audio = existsSync(SPEECH_AUDIO) ? SPEECH_AUDIO : SPEECH_AUDIO_URL;
      await sock.sendMessage(group, { audio: { url: audio }, mimetype: 'audio/mp4', ptt: true });
    } catch { /* Si el audio no está disponible, la presentación ya fue enviada. */ }
    return;
  }
  if (command === 'info') return send(sock, group, characterInfo(args));
  const mention = norm(msg.key.participant || sender);
  if (command === 'llegue' && !args) return send(sock, group, `『 PRESENCIA 』 — ${tag(mention)} ha hecho acto de presencia ante los ojos de Akatsuki. Que tu voluntad permanezca firme.`, [mention]);
  if (command === 'me' && /^retiro$/i.test(args)) return send(sock, group, `『 RETIRADA 』 — ${tag(mention)} se retira de este lugar. Recuerda el dolor que nos une hasta tu regreso.`, [mention]);
  if (command === 'rw') return send(sock, group, `¿Crees que en nuestra organización estoy para lanzarte chicas kawaii aleatorias? Te equivocas, ${tag(mention)}. Yo soy el líder de Akatsuki; mantente a la altura de nuestros ideales y filosofía.`, [mention]);
  if (command === 'reglas' && !args) return send(sock, group, RULES);
  if (command === 'tienda' && !args) return send(sock, group, `『 TIENDA OFICIAL 』\n◈ Ticket de Perdón — 1400 Ryō | .buyperdon\n• Evita la expulsión al llegar a 5 sanciones y deja 4/5.\n◈ Título Personalizado — 2500 Ryō | .buytitulo [texto]\n• Graba un título de hasta 25 caracteres.\n◈ Pergamino de Ascenso — 3000 Ryō | .buyrango\n• Sube un rango, hasta A; no concede S ni S+.`);
  if (['cartera', 'balance'].includes(command)) {
    const jid = context.mentionedJid?.[0] ? await canonical(sock, context.mentionedJid[0]) : senderId;
    const p = ensureProfile(jid);
    return send(sock, group, `『 CARTERA 』\n◈ Usuario: ${tag(jid)}\n◈ Ryō: ${p.ryo}\n◈ Tickets de Perdón: ${p.ticketsPerdon}\n◈ Título: ${p.titulo || 'Ninguno'}`, [jid]);
  }
  if (['diario', 'trabajar', 'patrullar'].includes(command) && !args) {
    const p = ensureProfile(senderId);
    const daily = command === 'diario';
    const field = daily ? 'ultimoDiario' : 'ultimoTrabajo';
    const interval = daily ? 86400000 : 28800000;
    const reward = daily ? 75 : 15;
    const now = Date.now();
    const remaining = p[field] === null ? 0 : p[field] + interval - now;
    if (remaining > 0) return send(sock, group, `Aún no has cumplido el plazo. Espera ${timeRemaining(remaining)}.`);
    if (!canAdd(p.ryo, reward)) return send(sock, group, 'Tu saldo ha alcanzado el límite permitido.');
    p.ryo += reward; p[field] = now; storeProfile(senderId, p);
    return send(sock, group, `${tag(senderId)}, has recibido ${reward} Ryō. Tu saldo es ${p.ryo} Ryō.`, [senderId]);
  }
  if (command === 'donar') {
    const jid = await targetOf(sock, context);
    const value = argumentAfterMention(args, context);
    if (!jid || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) return send(sock, group, 'Menciona o cita al destinatario e indica una cantidad entera positiva.');
    if (await same(sock, senderId, jid)) return send(sock, group, 'No puedes transferirte Ryō a ti mismo.');
    const from = ensureProfile(senderId), to = ensureProfile(jid), amount = Number(value);
    if (from.ryo < amount) return send(sock, group, 'Tu saldo es insuficiente para esa transferencia.');
    if (!canAdd(to.ryo, amount)) return send(sock, group, 'El saldo del destinatario supera el límite permitido.');
    from.ryo -= amount; to.ryo += amount;
    profiles[senderId] = from; profiles[jid] = to; save('perfiles', profiles);
    return send(sock, group, `${tag(senderId)} ha transferido ${amount} Ryō a ${tag(jid)}.`, [senderId, jid]);
  }
  if (['buyperdon', 'buytitulo', 'buyrango'].includes(command)) {
    const p = ensureProfile(senderId);
    const price = command === 'buyperdon' ? 1400 : command === 'buytitulo' ? 2500 : 3000;
    if (command === 'buytitulo' && (!args || Array.from(args).length > 25 || /[\r\n]/.test(args))) return send(sock, group, 'Indica un título de entre 1 y 25 caracteres en una sola línea.');
    if (command === 'buyrango' && RANKS.indexOf(p.rango) >= RANKS.indexOf('A')) return send(sock, group, 'El pergamino solo permite ascender hasta el rango A.');
    if (command === 'buyperdon' && !canAdd(p.ticketsPerdon, 1)) return send(sock, group, 'Has alcanzado el límite de tickets.');
    if (p.ryo < price) return send(sock, group, `Tu saldo es insuficiente. Necesitas ${price} Ryō.`);
    p.ryo -= price;
    if (command === 'buyperdon') p.ticketsPerdon++;
    else if (command === 'buytitulo') p.titulo = args;
    else { const previous = p.rango; p.rango = RANKS[RANKS.indexOf(previous) + 1]; addHistory(p, `Rango: ${previous} → ${p.rango} (pergamino)`); }
    storeProfile(senderId, p);
    return send(sock, group, `${tag(senderId)}, tu compra ha sido registrada. Saldo: ${p.ryo} Ryō.`, [senderId]);
  }
  if (command === 'crearclan') {
    if (!leader) return send(sock, group, 'No tienes autoridad para fundar un clan.');
    const name = args.replace(/\s+/g, ' ').trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N} -]{1,29}$/u.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name.toLowerCase())) return send(sock, group, 'Indica un nombre válido de 2 a 30 letras, números, espacios o guiones.');
    if (Object.keys(clans).some(clan => clan.toLocaleLowerCase() === name.toLocaleLowerCase())) return send(sock, group, 'Ese clan ya existe en nuestros registros.');
    if (Object.keys(clans).length >= 3) return send(sock, group, 'Solo pueden existir tres clanes.');
    clans[name] = { nombre: name, creadoPor: senderId, fecha: new Date().toISOString() };
    save('clanes', clans);
    return send(sock, group, `El clan ${name} ha sido fundado. Su voluntad será puesta a prueba.`);
  }
  if (command === 'clanes' && !args) {
    const names = Object.keys(clans);
    if (!names.length) return send(sock, group, '『 CLANES 』\nNingún clan ha sido fundado.');
    const lines = names.map(name => `◈ ${name} — ${Object.values(profiles).filter(p => typeof p.clan === 'string' && p.clan.toLocaleLowerCase() === name.toLocaleLowerCase()).length} miembros`);
    return send(sock, group, `『 CLANES 』\n${lines.join('\n')}`);
  }
  if (command === 'clan') {
    const profile = ensureProfile(senderId);
    const requested = args || profile.clan || '';
    const name = Object.keys(clans).find(c => c.toLocaleLowerCase() === requested.toLocaleLowerCase());
    if (!name) return send(sock, group, 'Ese clan no existe. Consulta .clanes.');
    const people = Object.entries(profiles).filter(([, p]) => typeof p.clan === 'string' && p.clan.toLocaleLowerCase() === name.toLocaleLowerCase()).map(([jid]) => jid);
    const listing = people.length ? people.map(jid => `• ${tag(jid)}`).join('\n') : '• Ninguno';
    return send(sock, group, `『 CLAN ${name} 』\n◈ Miembros: ${people.length}\n${listing}`, people);
  }
  if (command === 'unirmeclan') {
    const name = Object.keys(clans).find(c => c.toLocaleLowerCase() === args.replace(/\s+/g, ' ').trim().toLocaleLowerCase());
    if (!name) return send(sock, group, 'Ese clan no existe. Consulta .clanes.');
    const profile = ensureProfile(senderId);
    if (profile.clan) return send(sock, group, `Ya perteneces al clan ${profile.clan}. Abandónalo antes de unirte a otro.`);
    profile.clan = name; addHistory(profile, `Ingreso al clan ${name}`); storeProfile(senderId, profile);
    return send(sock, group, `${tag(senderId)} se ha unido al clan ${name}. No traiciones su voluntad.`, [senderId]);
  }
  if (command === 'salirclan' && !args) {
    const profile = ensureProfile(senderId);
    if (!profile.clan) return send(sock, group, 'No perteneces a ningún clan.');
    const previous = profile.clan; delete profile.clan; addHistory(profile, `Salida del clan ${previous}`); storeProfile(senderId, profile);
    return send(sock, group, `${tag(senderId)} ha abandonado el clan ${previous}. Las decisiones tienen consecuencias.`, [senderId]);
  }
  if (command === 'eliminarclan') {
    if (!leader) return send(sock, group, 'No tienes autoridad para eliminar un clan.');
    const clan = Object.keys(clans).find(name => name.toLowerCase() === args.toLowerCase());
    if (!clan) return send(sock, group, 'Ese clan no existe en los registros.');
    delete clans[clan];
    for (const profile of Object.values(profiles)) if (typeof profile.clan === 'string' && profile.clan.toLowerCase() === clan.toLowerCase()) delete profile.clan;
    save('clanes', clans); save('perfiles', profiles);
    return send(sock, group, `El clan ${clan} ha sido borrado de nuestros registros.`);
  }
  if (['top', 'jerarquia'].includes(command) && !args) {
    const users = new Set([...Object.keys(profiles), ...Object.keys(discipline), ...Object.values(members)]);
    try { for (const p of (await groupInfo(sock, group)).participants) users.add(p.phoneNumber || p.id); } catch { /* Los registros locales siguen disponibles. */ }
    const normalized = new Set();
    for (const jid of users) { const id = await canonical(sock, jid); if (id) normalized.add(id); }
    const ranked = [...normalized].map(jid => ({ jid, rank: profileOf(jid).rango, merits: discipline[jid]?.meritos || 0, ryo: profileOf(jid).ryo || 0 }))
      .sort((a, b) => RANKS.indexOf(b.rank) - RANKS.indexOf(a.rank) || b.merits - a.merits || b.ryo - a.ryo || a.jid.localeCompare(b.jid)).slice(0, 5);
    if (!ranked.length) return send(sock, group, '『 JERARQUÍA 』\nNo hay miembros registrados.');
    return send(sock, group, `『 JERARQUÍA 』\n${ranked.map((p, i) => `◈ ${i + 1}. ${tag(p.jid)} — Rango ${p.rank} | Méritos: ${p.merits} | Ryō: ${p.ryo}`).join('\n')}`, ranked.map(p => p.jid));
  }
  if (command === 'misiones' && !args) {
    const entries = Object.entries(profiles).filter(([, p]) => p.misiones?.[group]);
    if (!entries.length) return send(sock, group, '『 MISIONES 』\nNo hay misiones activas en este dominio.');
    const lines = entries.map(([jid, p]) => `◈ ${tag(jid)} — ${p.misiones[group].descripcion}`);
    return send(sock, group, `『 MISIONES 』\n${lines.join('\n')}`, entries.map(([jid]) => jid));
  }
  if ((command === 'profile' || command === 'perfil' || command === 'historial')) {
    const jid = context.mentionedJid?.[0] ? await canonical(sock, context.mentionedJid[0]) : await canonical(sock, sender);
    const profile = ensureProfile(jid);
    const record = discipline[jid] || { sanciones: 0, meritos: 0 };
    if (command === 'historial') return send(sock, group, `『 HISTORIAL 』\n◈ Usuario: ${tag(jid)}\n◈ Méritos: ${record.meritos}\n◈ Sanciones: ${record.sanciones}/5\n${WARNING}`, [jid]);
    const role = await roleName(sock, jid);
    return send(sock, group, `『 PERFIL NINJA 』\n◈ Usuario: ${tag(jid)}\n◈ Puesto: ${role}\n◈ Clan: ${profile.clan || 'Ninguno'}\n◈ Rango Ninja: ${profile.rango}\n◈ Antigüedad: ${seniority(profile)}\n◈ Ryō: ${profile.ryo}\n◈ Tickets de Perdón: ${profile.ticketsPerdon}\n◈ Título: ${profile.titulo || 'Ninguno'}\n◈ Disciplina: ${record.meritos} méritos | ${record.sanciones}/5 sanciones\n◈ Misión Activa: ${profile.misiones[group]?.descripcion || 'Ninguna'}\n◈ Medallas de Honor:\n${listItems(profile.medallas, 'nombre')}\n◈ Logros:\n${listItems(profile.logros, 'descripcion')}\n${WARNING}`, [jid]);
  }
  const adminCommands = ['bienvenida', 'asignar', 'quitar', 'empezar', 'terminar', 'convocacion', 'expulsar', 'kick', 'sancion', 'merito', 'subirrango', 'bajarrango', 'rango', 'medalla', 'quitarmedalla', 'logro', 'mision', 'completarmision', 'quitarlogro'];
  if (!adminCommands.includes(command)) return;
  let authorized = leader || await isAuthorized(sock, sender) || await isAuthorized(sock, msg.key.participant);
  if (!authorized) {
    try { authorized = await senderIsGroupAdmin(sock, group, sender, msg.key.participant); }
    catch { return send(sock, group, 'No puedo verificar tu autoridad en este dominio.'); }
  }
  if (!authorized) return send(sock, group, 'No tienes autoridad para imponer tu voluntad en Akatsuki.');
  const progressionCommands = ['subirrango', 'bajarrango', 'rango', 'medalla', 'quitarmedalla', 'logro', 'mision', 'completarmision', 'quitarlogro'];
  if (progressionCommands.includes(command)) {
    const jid = await targetOf(sock, context);
    if (!jid) return send(sock, group, 'Menciona o cita al objetivo de tu orden.');
    const profile = ensureProfile(jid);
    const value = argumentAfterMention(args, context);
    if (['subirrango', 'bajarrango', 'rango'].includes(command)) {
      const index = RANKS.indexOf(profile.rango);
      let next;
      if (command === 'rango') {
        next = value.toUpperCase();
        if (!RANKS.includes(next)) return send(sock, group, 'Indica un rango válido: E, D, C, B, A, S o S+.');
      } else next = RANKS[Math.max(0, Math.min(RANKS.length - 1, (index < 0 ? 0 : index) + (command === 'subirrango' ? 1 : -1)))];
      const promoted = next === 'S+' && next !== profile.rango;
      if (next !== profile.rango) { addHistory(profile, `Rango: ${profile.rango} → ${next}`); profile.rango = next; storeProfile(jid, profile); }
      return send(sock, group, `${tag(jid)} | Rango ninja: ${next}. La voluntad determina el ascenso.${promoted ? `\n${AUDIT_NOTICE}` : ''}`, [jid]);
    }
    if (command === 'medalla' || command === 'logro') {
      if (!value) return send(sock, group, command === 'medalla' ? 'Indica el nombre de la medalla.' : 'Indica la descripción del logro.');
      const fecha = new Date().toISOString();
      if (command === 'medalla') profile.medallas.push({ nombre: value, fecha });
      else profile.logros.push({ descripcion: value, fecha });
      addHistory(profile, `${command === 'medalla' ? 'Medalla' : 'Logro'}: ${value}`); storeProfile(jid, profile);
      return send(sock, group, `${tag(jid)}, ${command === 'medalla' ? 'recibes la medalla de honor' : 'tu logro queda registrado'}: ${value}. Tu voluntad deja huella.`, [jid]);
    }
    if (command === 'quitarmedalla' || command === 'quitarlogro') {
      const medal = command === 'quitarmedalla';
      const items = medal ? profile.medallas : profile.logros;
      const kind = medal ? 'medalla' : 'logro';
      if (!/^[1-9]\d*$/.test(value) || Number(value) > items.length) return send(sock, group, `Indica un número de ${kind} válido según el perfil.`);
      const [removed] = items.splice(Number(value) - 1, 1);
      const title = medal ? removed.nombre : removed.descripcion;
      addHistory(profile, `${medal ? 'Medalla retirada' : 'Logro retirado'}: ${title}`); storeProfile(jid, profile);
      return send(sock, group, `${tag(jid)}, ${medal ? 'la medalla' : 'el logro'} ${title} ha sido retirado del expediente.`, [jid]);
    }
    if (command === 'mision') {
      if (!value) return send(sock, group, 'Indica la misión que debe cumplir el objetivo.');
      if (profile.misiones[group]) return send(sock, group, `${tag(jid)} ya tiene una misión activa en este dominio.`, [jid]);
      profile.misiones[group] = { descripcion: value, fecha: new Date().toISOString() };
      addHistory(profile, `Misión asignada en ${group}: ${value}`); storeProfile(jid, profile);
      return send(sock, group, `${tag(jid)}, tu misión es: ${value}. Cumple la voluntad de Akatsuki.`, [jid]);
    }
    const mission = profile.misiones[group];
    if (!mission) return send(sock, group, `${tag(jid)} no tiene una misión activa en este dominio.`, [jid]);
    if (!canAdd(profile.ryo, 100)) return send(sock, group, 'La recompensa supera el límite permitido. La misión permanece activa.');
    delete profile.misiones[group]; profile.ryo += 100; addHistory(profile, `Misión completada en ${group}: ${mission.descripcion}`); storeProfile(jid, profile);
    return send(sock, group, `${tag(jid)} ha cumplido su misión: ${mission.descripcion}. Recibe 100 Ryō. Tu determinación ha sido reconocida.`, [jid]);
  }
  if (command === 'bienvenida' && !args) {
    groups[group].welcome = !groups[group].welcome; save('grupos', groups);
    return send(sock, group, groups[group].welcome ? 'Vigilaré las entradas y las deserciones.' : 'Las entradas y deserciones quedarán en silencio.');
  }
  if (command === 'asignar') {
    const role = roleFor(args.split(/\s+/)[0] || '');
    const target = await targetOf(sock, context);
    if (!role || !target) return send(sock, group, 'Indica un puesto válido y menciona o cita a su portador.');
    if (members[role]) return send(sock, group, 'Ese puesto ya tiene portador. Libéralo primero.');
    for (const member of Object.values(members)) if (member && await same(sock, member, target)) return send(sock, group, 'Ese miembro ya ocupa un puesto.');
    members[role] = target; save('miembros', members);
    return send(sock, group, `${tag(target)} ocupará el puesto de ${role}.`, [target]);
  }
  if (command === 'quitar' && !/^sancion(?:\s|$)/i.test(args)) {
    const role = roleFor(args);
    if (!role) return send(sock, group, 'Indica un puesto válido.');
    delete members[role]; save('miembros', members);
    return send(sock, group, `El puesto de ${role} queda vacante.`);
  }
  if ((command === 'empezar' || command === 'terminar') && /^reunion$/i.test(args)) {
    const metadata = await groupInfo(sock, group);
    if (!await botIsAdmin(sock, metadata)) return send(sock, group, 'Necesito autoridad de administrador para imponer mi voluntad.');
    await sock.groupSettingUpdate(group, command === 'empezar' ? 'announcement' : 'not_announcement');
    const mentions = await presentMembers(sock, metadata);
    return send(sock, group, `${command === 'empezar' ? 'La reunión comienza. Guardad silencio y escuchad mi voluntad.' : 'La reunión ha terminado. Podéis volver a hablar.'}${mentions.length ? '\n' + mentions.map(tag).join(' ') : ''}`, mentions);
  }
  if (command === 'convocacion' && !args) {
    const metadata = await groupInfo(sock, group);
    const mentions = [...new Set(metadata.participants.map(p => p.id))];
    return send(sock, group, `Acudid de inmediato. La voluntad de Akatsuki no espera.\n${mentions.map(tag).join(' ')}`, mentions);
  }
  const kicking = command === 'kick' || command === 'expulsar';
  const sanction = command === 'sancion';
  const merit = command === 'merito';
  const removeSanction = command === 'quitar' && /^sancion(?:\s|$)/i.test(args);
  if (!kicking && !sanction && !merit && !removeSanction) return;
  const target = await targetOf(sock, context);
  const suffix = sanction || removeSanction ? `\n${WARNING}` : '';
  if (!target) return send(sock, group, `Menciona o cita al objetivo.${suffix}`);
  if (kicking) {
    if (await isLeader(sock, target)) return send(sock, group, 'El Líder y el bot no pueden ser expulsados.');
    const metadata = await groupInfo(sock, group);
    if (!await botIsAdmin(sock, metadata)) return send(sock, group, 'Necesito autoridad de administrador para expulsar.');
    const removalTarget = await safeRemovalTarget(sock, metadata, target);
    if (!removalTarget) return send(sock, group, 'No puedo verificar que el objetivo sea un miembro distinto del Líder.');
    await send(sock, group, `${tag(removalTarget)}, tu presencia ya no tiene valor para Akatsuki.`, [removalTarget]);
    try { await removeParticipant(sock, group, removalTarget); } catch { await send(sock, group, 'La expulsión ha sido rechazada.'); }
    return;
  }
  const record = discipline[target] || { sanciones: 0, meritos: 0 };
  if (sanction) {
    if (record.meritos > 0) record.meritos--; else record.sanciones = Math.min(5, record.sanciones + 1);
    discipline[target] = record; save('disciplina', discipline);
    let outcome = '';
    if (record.sanciones >= 5) {
      const p = ensureProfile(target);
      if (p.ticketsPerdon > 0) {
        p.ticketsPerdon--; record.sanciones = 4; storeProfile(target, p); save('disciplina', discipline);
        outcome = '\nUn Ticket de Perdón ha evitado su ejecución. Su cuenta queda en 4/5.';
      } else if (await isLeader(sock, target)) outcome = '\nEl Líder y el bot están protegidos de la expulsión.';
      else {
        try {
          const metadata = await groupInfo(sock, group);
          if (!await botIsAdmin(sock, metadata)) throw new Error('sin autoridad');
          const removalTarget = await safeRemovalTarget(sock, metadata, target);
          if (!removalTarget) throw new Error('identidad no verificable');
          await removeParticipant(sock, group, removalTarget);
          record.sanciones = 0; save('disciplina', discipline);
          outcome = '\nHa sido expulsado por deslealtad. Su contador de sanciones vuelve a cero.';
        } catch { outcome = '\nLa expulsión no pudo ejecutarse. La sanción permanece registrada.'; }
      }
    }
    return send(sock, group, `${tag(target)} | Sanciones: ${record.sanciones} | Méritos: ${record.meritos}.${outcome}\n${WARNING}`, [target]);
  }
  if (merit) { if (record.sanciones > 0) record.sanciones--; else record.meritos++; }
  else record.sanciones = Math.max(0, record.sanciones - 1);
  discipline[target] = record; save('disciplina', discipline);
  return send(sock, group, `${tag(target)} | Sanciones: ${record.sanciones} | Méritos: ${record.meritos}.\n${WARNING}`, [target]);
}
async function handleParticipants(sock, update) {
  if (!groups[update.id]?.active || !['add', 'remove'].includes(update.action)) return;
  for (const participant of update.participants) {
    const jid = typeof participant === 'string' ? participant : participant.id;
    if (!jid) continue;
    if (update.action === 'add') ensureProfile(await canonical(sock, typeof participant === 'string' ? jid : (participant.phoneNumber || jid)));
    if (!groups[update.id]?.welcome) continue;
    const text = update.action === 'add'
      ? `Has entrado en los dominios de nuestra organización, ${tag(jid)}. Aquí conocerás el verdadero significado del dolor y la paz. Lee las reglas o serás descartado. Escribe .reglas.`
      : `${tag(jid)} ha desertado Akatsuki. Los débiles no soportan el peso de nuestra voluntad.`;
    await send(sock, update.id, text, [jid]);
  }
}

// Los mensajes propios pueden llegar como append; no ejecutar historial antiguo.
const eventStartSeconds = Math.floor(Date.now() / 1000);
const seenMessages = new Map();
function acceptUpsert(msg, type, now = Date.now()) {
  if (type !== 'notify') {
    const timestamp = Number(msg.messageTimestamp);
    if (type !== 'append' || !msg.key?.fromMe || !Number.isFinite(timestamp) || timestamp < eventStartSeconds || timestamp * 1000 < now - 120000 || timestamp * 1000 > now + 30000) return false;
  }
  if (!msg.key?.id) return type === 'notify';
  const id = `${msg.key.remoteJid || ''}|${msg.key.id}|${msg.key.fromMe ? 'self' : 'other'}`;
  if (seenMessages.has(id)) return false;
  seenMessages.set(id, now);
  while (seenMessages.size > 2048) seenMessages.delete(seenMessages.keys().next().value);
  return true;
}
let retries = 0;
async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* Baileys usará su versión predeterminada. */ }
  const sock = makeWASocket({ auth: state, logger, ...(version ? { version } : {}), browser: ['Ubuntu', 'Chrome', '120.0.0'], syncFullHistory: false, markOnlineOnConnect: false });
  sock.ev.on('creds.update', saveCreds);
  let pairingRequested = false;
  sock.ev.on('connection.update', async update => {
    if (update.qr && !state.creds.registered && !pairingRequested) {
      pairingRequested = true;
      try {
        const code = await sock.requestPairingCode(BOT_NUMBER);
        console.log(`Código de emparejamiento de WhatsApp: ${code}`);
      } catch (err) { pairingRequested = false; console.error('No se pudo solicitar el código de emparejamiento; se reintentará:', err.message); }
    }
    if (update.connection === 'open') { retries = 0; console.log('Conexión de WhatsApp establecida.'); }
    if (update.connection === 'close') {
      const status = update.lastDisconnect?.error?.output?.statusCode;
      if (status === DisconnectReason.loggedOut) { console.error('Sesión cerrada. Elimina DATA_DIR/auth y vuelve a vincular.'); return; }
      const delay = Math.min(1000 * 2 ** Math.min(retries++, 6), 60000);
      console.error(`Conexión interrumpida (${status || 'red'}). Reconexión en ${delay / 1000} s.`);
      setTimeout(() => connect().catch(err => { console.error('Error de conexión:', err.message); process.exit(1); }), delay);
    }
  });
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    for (const msg of messages) if (acceptUpsert(msg, type)) enqueue(() => handleMessage(sock, msg));
  });
  sock.ev.on('group-participants.update', update => enqueue(() => handleParticipants(sock, update)));
}
function startHttpServer(port = Number(process.env.PORT || 10000)) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Pain está activo');
  });
  server.listen(port, '0.0.0.0');
  return server;
}
export { handleMessage, handleParticipants, startHttpServer, acceptUpsert, WARNING };
if (process.env.NODE_ENV !== 'test') {
  startHttpServer();
  connect().catch(err => { console.error('No se pudo iniciar:', err.message); process.exit(1); });
}
