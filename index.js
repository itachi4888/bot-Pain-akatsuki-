import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
const ROLES = ['Itachi', 'Konan', 'Kisame', 'Deidara', 'Sasori', 'Hidan', 'Kakuzu', 'Obito', 'Zetsu', 'Orochimaru'];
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
async function isAuthorized(sock, jid) {
  if (await isOwner(sock, jid)) return true;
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
function roster(roles = ROLES) {
  return roles.map(role => `| ${role}: ${members[role] ? tag(members[role]) : 'Vacante'}`).join('\n');
}
function rosterMentions(roles = ROLES) { return [...new Set(roles.map(role => members[role]).filter(Boolean))]; }
const menu = `╔══『 AKATSUKI 』══\n| *El dolor conduce a la paz.*\n|\n| .pain — activar o desactivar el grupo\n| .menu — mostrar este menú\n| .bienvenida — activar o desactivar entradas y salidas\n| .asignar [personaje] @usuario — asignar puesto\n| .quitar [personaje] — liberar puesto\n| .equipo — consultar los puestos\n| .presentacion / .presentar / .akatsuki — presentar Akatsuki\n| .empezar reunion / .terminar reunion — controlar la reunión\n| .convocacion — convocar al grupo\n| .expulsar / .kick / .expulsar de akatsuki @usuario — expulsar\n| .sancion @usuario — imponer sanción\n| .merito @usuario — conceder mérito\n| .quitar sancion @usuario — retirar sanción\n╚══════════════`;
async function send(sock, group, text, mentions = []) { await sock.sendMessage(group, { text, mentions }); }
async function groupInfo(sock, group) { return sock.groupMetadata(group); }
async function participantIdentity(sock, p) { return canonical(sock, p.phoneNumber || p.id); }
async function botIsAdmin(sock, metadata) {
  for (const p of metadata.participants) {
    if ((await same(sock, p.id, sock.user?.id) || await same(sock, p.id, sock.user?.lid) || await same(sock, p.phoneNumber, sock.user?.id)) && (p.admin === 'admin' || p.admin === 'superadmin')) return true;
  }
  return false;
}
// Nunca expulsar un LID cuya identidad no pueda verificarse: podría ser el Dueño.
async function safeRemovalTarget(sock, metadata, target) {
  const identity = await canonical(sock, target);
  for (const p of metadata.participants) {
    if (await same(sock, p.id, target) || await same(sock, p.lid, target) || await same(sock, p.phoneNumber, target)) {
      const pn = await canonical(sock, p.phoneNumber || p.id);
      if (!pn.endsWith('@s.whatsapp.net') || await isOwner(sock, pn) || await isOwner(sock, identity)) return '';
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

async function handleMessage(sock, msg) {
  const group = msg.key.remoteJid;
  if (!group?.endsWith('@g.us') || !msg.message) return;
  const { text, context } = extract(msg.message);
  if (!text.startsWith('.')) return;
  const match = text.trim().match(/^\.([\p{L}]+)(?:\s+([\s\S]*))?$/u);
  if (!match) return;
  const command = match[1].toLowerCase();
  const args = (match[2] || '').trim();
  const sender = msg.key.fromMe ? norm(sock.user?.id) : norm(msg.key.participantAlt || msg.key.participant);
  if (!sender) return;
  const owner = await isOwner(sock, sender);
  if (command === 'pain' && !args) {
    if (!owner) return;
    const current = groups[group] || {};
    if (!current.active && Object.values(groups).filter(g => g.active).length >= 5) return send(sock, group, 'El límite de cinco dominios activos ya está establecido.');
    current.active = !current.active;
    groups[group] = current; save('grupos', groups);
    return send(sock, group, current.active ? 'Este dominio conocerá el dolor.' : 'Mi voluntad abandona este dominio.');
  }
  if (!groups[group]?.active) return;
  if (command === 'menu' && !args) {
    if (existsSync(MENU_IMAGE)) return sock.sendMessage(group, { image: { url: MENU_IMAGE }, caption: menu });
    return send(sock, group, menu);
  }
  if (command === 'equipo' && !args) return send(sock, group, `『 AKATSUKI 』\n${roster()}`, rosterMentions());
  if (['presentacion', 'presentar', 'akatsuki'].includes(command) && !args) {
    const roles = members.Obito ? [...PRESENTATION_ROLES, 'Obito'] : PRESENTATION_ROLES;
    await send(sock, group, `*Akatsuki se ha reunido...*\n\n${roster(roles)}`, rosterMentions(roles));
    try {
      const audio = existsSync(SPEECH_AUDIO) ? SPEECH_AUDIO : SPEECH_AUDIO_URL;
      await sock.sendMessage(group, { audio: { url: audio }, mimetype: 'audio/mp4', ptt: true });
    } catch { /* Si el audio no está disponible, la presentación ya fue enviada. */ }
    return;
  }
  const authorized = await isAuthorized(sock, sender);
  if (command === 'bienvenida' && !args) {
    if (!authorized) return;
    groups[group].welcome = !groups[group].welcome; save('grupos', groups);
    return send(sock, group, groups[group].welcome ? 'Vigilaré las entradas y las deserciones.' : 'Las entradas y deserciones quedarán en silencio.');
  }
  if (command === 'asignar') {
    if (!owner) return;
    const role = roleFor(args.split(/\s+/)[0] || '');
    const target = await targetOf(sock, context);
    if (!role || !target) return send(sock, group, 'Indica un puesto válido y menciona o cita a su portador.');
    if (members[role]) return send(sock, group, 'Ese puesto ya tiene portador. Libéralo primero.');
    for (const member of Object.values(members)) if (member && await same(sock, member, target)) return send(sock, group, 'Ese miembro ya ocupa un puesto.');
    members[role] = target; save('miembros', members);
    return send(sock, group, `${tag(target)} ocupará el puesto de ${role}.`, [target]);
  }
  if (command === 'quitar' && !/^sancion(?:\s|$)/i.test(args)) {
    if (!owner) return;
    const role = roleFor(args);
    if (!role) return send(sock, group, 'Indica un puesto válido.');
    delete members[role]; save('miembros', members);
    return send(sock, group, `El puesto de ${role} queda vacante.`);
  }
  if (!authorized) return;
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
    if (await isOwner(sock, target)) return send(sock, group, 'El Líder no puede ser expulsado.');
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
      if (await isOwner(sock, target)) outcome = '\nEl Líder está protegido de la expulsión.';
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
  if (!groups[update.id]?.active || !groups[update.id]?.welcome || !['add', 'remove'].includes(update.action)) return;
  for (const participant of update.participants) {
    const jid = typeof participant === 'string' ? participant : participant.id;
    if (!jid) continue;
    const text = update.action === 'add'
      ? `Has entrado en los dominios de nuestra organización, ${tag(jid)}. Aquí conocerás el verdadero significado del dolor y la paz. Lee las reglas o serás descartado.`
      : `${tag(jid)} ha desertado Akatsuki. Los débiles no soportan el peso de nuestra voluntad.`;
    await send(sock, update.id, text, [jid]);
  }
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
    if (type !== 'notify') return;
    for (const msg of messages) enqueue(() => handleMessage(sock, msg));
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
export { handleMessage, handleParticipants, startHttpServer, WARNING };
if (process.env.NODE_ENV !== 'test') {
  startHttpServer();
  connect().catch(err => { console.error('No se pudo iniciar:', err.message); process.exit(1); });
}
