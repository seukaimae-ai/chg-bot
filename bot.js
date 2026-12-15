// 청라여고 디스코드 채팅/음성 집계 봇
//  - 채팅: 사람별 메시지 "개수"만 세요 (내용은 읽지도 저장하지도 않아요)
//  - 음성: 음성 채널에 머문 시간을 초 단위로 더해요 (잠수 채널은 제외)
const { Client, GatewayIntentBits, Events } = require('discord.js');
const { admin, db, TOKEN, GUILD_ID } = require('./common');

const INC = admin.database.ServerValue.increment;
const FLUSH_MS = 30 * 1000; // 30초마다 Firebase에 저장

const INTENTS = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates];

const pending = new Map();  // userId -> { u, n, a, c, v }  (아직 저장 안 한 증가분)
const sessions = new Map(); // userId -> { last, info }       (지금 음성 채널에 있는 사람)

const who = (user, member) => ({
    u: String(user.username || '').toLowerCase(),
    n: (member && member.displayName) || user.globalName || user.username || '',
    a: user.avatar || ''
});

function bump(id, info, key, amount) {
    const p = pending.get(id) || { c: 0, v: 0 };
    Object.assign(p, info);
    p[key] += amount;
    pending.set(id, p);
}

async function flush() {
    const now = Date.now();
    // 음성 채널에 있는 사람들은 지금까지의 시간을 반영
    for (const [id, s] of sessions) {
        const sec = Math.floor((now - s.last) / 1000);
        if (sec > 0) { bump(id, s.info, 'v', sec); s.last += sec * 1000; }
    }
    if (!pending.size) return;

    const snapshot = new Map(pending);
    pending.clear();
    const batch = {};
    for (const [id, p] of snapshot) {
        const base = 'stats/users/' + id + '/';
        batch[base + 'u'] = p.u;
        batch[base + 'n'] = p.n;
        batch[base + 'a'] = p.a || null;
        if (p.c) batch[base + 'c'] = INC(p.c);
        if (p.v) batch[base + 'v'] = INC(p.v);
    }
    try {
        await db.ref().update(batch);
    } catch (e) {
        console.error('[저장 실패] 다음 번에 다시 시도해요:', e.message);
        for (const [id, p] of snapshot) {
            bump(id, { u: p.u, n: p.n, a: p.a }, 'c', p.c);
            bump(id, {}, 'v', p.v);
        }
    }
}

// ---------- 음성 도우미 ----------
async function memberOf(state) {
    return state.member || await state.guild.members.fetch(state.id).catch(() => null);
}
const isCounted = (state, member) =>
    !!(state.channelId && state.channelId !== state.guild.afkChannelId && member && !member.user.bot);

function endSession(id) {
    const s = sessions.get(id);
    if (!s) return;
    const sec = Math.floor((Date.now() - s.last) / 1000);
    if (sec > 0) bump(id, s.info, 'v', sec);
    sessions.delete(id);
}

// 이벤트 연결 (bot.js 로 혼자 켜도, live.js 와 같이 켜도 똑같이 써요)
function attach(client) {
    // ---------- 채팅 ----------
    client.on(Events.MessageCreate, m => {
        if (!m.guild || m.guild.id !== GUILD_ID) return;
        if (m.author.bot || m.system || m.webhookId) return;
        bump(m.author.id, who(m.author, m.member), 'c', 1);
    });

    client.on(Events.VoiceStateUpdate, async (oldS, newS) => {
        try {
            if (newS.guild.id !== GUILD_ID) return;
            const id = newS.id;
            const had = sessions.has(id);
            const member = newS.channelId ? await memberOf(newS) : (newS.member || oldS.member);
            const now = isCounted(newS, member);
            if (!had && now) sessions.set(id, { last: Date.now(), info: who(member.user, member) });
            else if (had && !now) endSession(id);
            else if (had && now) sessions.get(id).info = who(member.user, member);
        } catch (e) { console.error('[음성 처리 오류]', e); }
    });

    // ---------- 시작 ----------
    client.once(Events.ClientReady, async () => {
        const guild = client.guilds.cache.get(GUILD_ID);
        if (!guild) {
            console.error('[오류] 봇이 이 서버에 없어요. 초대 링크로 서버에 먼저 초대해 주세요. (GUILD_ID 확인)');
            process.exit(1);
        }
        // 집계를 처음 시작한 시각을 한 번만 기록
        const sinceRef = db.ref('stats/meta/since');
        const snap = await sinceRef.once('value');
        if (!snap.exists()) await sinceRef.set(Date.now());

        // 봇이 켜질 때 이미 음성 채널에 있던 사람도 이 시점부터 세기
        for (const st of guild.voiceStates.cache.values()) {
            const member = await memberOf(st);
            if (isCounted(st, member)) sessions.set(st.id, { last: Date.now(), info: who(member.user, member) });
        }
        setInterval(() => flush().catch(console.error), FLUSH_MS);
        console.log('✅ 집계를 시작했어요: ' + guild.name + ' (음성 채널에 있는 사람 ' + sessions.size + '명)');
    });
}

async function shutdown() {
    console.log('종료하는 중… 마지막으로 저장해요.');
    try { await flush(); } catch (e) { console.error(e); }
    process.exit(0);
}

module.exports = { attach, flush, INTENTS };

if (require.main === module) {
    const client = new Client({ intents: INTENTS });
    attach(client);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('unhandledRejection', e => console.error('[처리되지 않은 오류]', e));
    client.on('error', e => console.error('[디스코드 오류]', e));
    client.login(TOKEN);
}
