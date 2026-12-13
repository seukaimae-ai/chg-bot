// 채팅 수 집계
//   npm run snapshot : 서버 전체 채팅을 처음부터 다 세서 저장해요. (처음 한 번, 또는 완전히 다시 셀 때)
//   npm run sync     : 마지막으로 센 이후의 "새 메시지만" 세서 더해요. (빠름, 자동 실행용)
//  - 메시지 "개수"만 세요. 내용은 저장하지 않아요.
//  - snapshot 은 채널마다 "여기까지 셌다"는 표시(커서)를 남기고, sync 는 그 뒤부터 이어서 세요.
//  - 처음 보는 채널(나중에 봇에게 권한을 준 채널 포함)은 sync 때 전체를 한 번 세어 자동으로 더해져요.
const { Client, GatewayIntentBits, Events, ChannelType, PermissionFlagsBits } = require('discord.js');
const { admin, db, TOKEN, GUILD_ID } = require('./common');

const INC = admin.database.ServerValue.increment;
const MODE = process.argv.includes('--sync') ? 'sync' : (process.argv.includes('--snapshot') ? 'snapshot' : null);
if (!MODE) {
    console.error('사용법: npm run snapshot (처음 한 번)  /  npm run sync (새 메시지만)');
    process.exit(1);
}

const big = id => BigInt(id);
const valid = m => !(m.author.bot || m.system || m.webhookId);

function tally(map, m) {
    const c = map.get(m.author.id) || { n: 0 };
    c.n++;
    c.u = String(m.author.username || '').toLowerCase();
    c.name = m.author.globalName || m.author.username || '';
    c.a = m.author.avatar || '';
    map.set(m.author.id, c);
}

function range(batch) {
    let min = null, max = null;
    for (const m of batch.values()) {
        if (min === null || big(m.id) < big(min)) min = m.id;
        if (max === null || big(m.id) > big(max)) max = m.id;
    }
    return { min, max };
}

// 채널 전체를 최신 → 과거 순으로 읽어요. 읽은 것 중 가장 새 메시지 id 를 돌려줘요.
async function readAll(ch, onMsg) {
    let before, newest = null;
    while (true) {
        const batch = await ch.messages.fetch(before ? { limit: 100, before } : { limit: 100 });
        if (!batch.size) break;
        const r = range(batch);
        if (newest === null) newest = r.max;
        for (const m of batch.values()) onMsg(m);
        before = r.min;
    }
    return newest;
}

// 커서 이후의 새 메시지를 오래된 것 → 최신 순으로 읽어요.
async function readAfter(ch, cursor, onMsg) {
    let after = cursor, newest = cursor;
    while (true) {
        const batch = await ch.messages.fetch({ limit: 100, after });
        if (!batch.size) break;
        const r = range(batch);
        for (const m of batch.values()) onMsg(m);
        after = r.max;
        newest = r.max;
    }
    return newest;
}

async function listTargets(guild) {
    const targets = new Map();
    const all = await guild.channels.fetch();
    for (const ch of all.values()) {
        if (!ch) continue;
        if (ch.isTextBased() && !ch.isThread()) targets.set(ch.id, ch);
        if (ch.threads && ch.threads.fetchArchived) {
            try {
                const r = await ch.threads.fetchArchived({ type: 'public', fetchAll: true });
                r.threads.forEach(t => targets.set(t.id, t));
            } catch (e) { /* 권한이 없으면 건너뛰어요 */ }
        }
    }
    try {
        const act = await guild.channels.fetchActiveThreads();
        act.threads.forEach(t => targets.set(t.id, t));
    } catch (e) { /* 건너뛰기 */ }
    return targets;
}

async function updateInChunks(obj) {
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i += 400) {
        const part = {};
        keys.slice(i, i + 400).forEach(k => { part[k] = obj[k]; });
        await db.ref().update(part);
    }
}

// ---------- 처음부터 전부 세기 ----------
async function snapshot(targets) {
    const counts = new Map(), cursors = {};
    let idx = 0;
    for (const ch of targets.values()) {
        idx++;
        let total = 0;
        try {
            const newest = await readAll(ch, m => { if (valid(m)) { tally(counts, m); total++; } });
            if (newest) cursors[ch.id] = newest;
            console.log('[' + idx + '/' + targets.size + '] #' + ch.name + ' — ' + total.toLocaleString() + '개');
        } catch (e) {
            console.log('[' + idx + '/' + targets.size + '] #' + ch.name + ' — 건너뜀 (' + e.message + ')');
        }
    }

    const existing = (await db.ref('stats/users').once('value')).val() || {};
    const batch = {};
    counts.forEach((c, id) => {
        const base = 'stats/users/' + id + '/';
        batch[base + 'b'] = c.n;
        batch[base + 'c'] = null; // 새로 셌으니 이전에 더해 둔 값은 비워요
        batch[base + 'u'] = c.u;
        batch[base + 'n'] = c.name;
        if (c.a) batch[base + 'a'] = c.a;
    });
    Object.keys(existing).forEach(id => {
        if (!counts.has(id) && (existing[id].b || existing[id].c)) {
            batch['stats/users/' + id + '/b'] = null;
            batch['stats/users/' + id + '/c'] = null;
        }
    });
    await updateInChunks(batch);
    await db.ref('stats/cursors').set(cursors);
    await db.ref('stats/meta').update({ backfill: Date.now(), mode: 'snapshot', cursorsReady: true });
    console.log('✅ 끝! ' + counts.size + '명의 채팅 수를 저장했어요. (채널 ' + Object.keys(cursors).length + '곳 표시 완료)');
}

// ---------- 새 메시지만 이어서 세기 ----------
async function sync(targets) {
    const meta = (await db.ref('stats/meta').once('value')).val() || {};
    if (!meta.cursorsReady) {
        console.error('[안내] 먼저 "npm run snapshot" 을 한 번 실행해 주세요. (어디까지 셌는지 표시가 필요해요)');
        process.exit(1);
    }
    const cursors = (await db.ref('stats/cursors').once('value')).val() || {};
    let added = 0, fresh = 0, skipped = 0;

    for (const ch of targets.values()) {
        const counts = new Map();
        const isFresh = !cursors[ch.id];
        try {
            const onMsg = m => { if (valid(m)) tally(counts, m); };
            const newest = isFresh ? await readAll(ch, onMsg) : await readAfter(ch, cursors[ch.id], onMsg);
            const batch = {};
            let n = 0;
            counts.forEach((c, id) => {
                const base = 'stats/users/' + id + '/';
                batch[base + 'c'] = INC(c.n);
                batch[base + 'u'] = c.u;
                batch[base + 'n'] = c.name;
                if (c.a) batch[base + 'a'] = c.a;
                n += c.n;
            });
            if (newest && (isFresh || big(newest) > big(cursors[ch.id]))) batch['stats/cursors/' + ch.id] = newest;
            if (Object.keys(batch).length) await db.ref().update(batch); // 더하기와 커서 저장을 한 번에 → 중복으로 안 세요
            added += n;
            if (isFresh) { fresh++; console.log('새 채널 #' + ch.name + ' — 전체 ' + n.toLocaleString() + '개 추가'); }
            else if (n) console.log('#' + ch.name + ' — 새 메시지 ' + n.toLocaleString() + '개');
        } catch (e) {
            skipped++;
            console.log('#' + ch.name + ' — 건너뜀 (' + e.message + ')');
        }
    }
    await db.ref('stats/meta').update({ backfill: Date.now() });
    console.log('✅ 끝! 새로 더한 메시지 ' + added.toLocaleString() + '개 (새로 발견한 채널 ' + fresh + '곳, 건너뜀 ' + skipped + '곳)');
}

// 디스코드 역할·가입일 동기화 (학생 카드용). 디스코드 아이디(username)를 키로 저장해요.
//  - 역할 "이름"과 가입일만 저장해요. (@everyone, 봇 전용 역할 제외)
async function syncRoles(guild) {
    const members = await guild.members.fetch();
    const out = {};
    members.forEach(m => {
        if (m.user.bot) return;
        const key = String(m.user.username || '').toLowerCase().replace(/[.#$\[\]\/]/g, ',');
        if (!key) return;
        const roles = m.roles.cache
            .filter(r => r.id !== guild.id && !r.managed)
            .sort((x, y) => y.position - x.position)
            .map(r => ({ n: r.name.slice(0, 30), c: r.color ? '#' + r.color.toString(16).padStart(6, '0') : '' }))
            .slice(0, 12);
        out[key] = { roles: roles, joined: m.joinedTimestamp || 0 };
    });
    await db.ref('dcinfo').set(out);
    console.log('🎭 디스코드 역할 동기화: ' + Object.keys(out).length + '명');
}

// 서버의 공개 채널·역할 목록을 사이트에 보여주기 위해 저장 (일반 학생이 볼 수 없는 비공개 채널은 제외)
async function syncServer(guild, withCounts) {
    await guild.channels.fetch();
    const ev = guild.roles.everyone;
    const cats = {};
    guild.channels.cache.forEach(ch => {
        if (![ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum].includes(ch.type)) return;
        const perm = ch.permissionsFor(ev);
        if (!perm || !perm.has(PermissionFlagsBits.ViewChannel)) return;
        const parent = ch.parent;
        if (parent) { const pp = parent.permissionsFor(ev); if (!pp || !pp.has(PermissionFlagsBits.ViewChannel)) return; }
        const ck = parent ? parent.id : '0';
        if (!cats[ck]) cats[ck] = { c: parent ? parent.name.slice(0, 30) : '', pos: parent ? parent.rawPosition : -1, list: [] };
        const voice = ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;
        cats[ck].list.push({ n: ch.name.slice(0, 40), v: voice ? 1 : 0, d: String(ch.topic || '').replace(/\s+/g, ' ').slice(0, 40), pos: ch.rawPosition });
    });
    const channels = Object.values(cats).sort((a, b) => a.pos - b.pos).map(c => ({
        c: c.c, list: c.list.sort((a, b) => (a.v - b.v) || (a.pos - b.pos)).map(x => ({ n: x.n, v: x.v, d: x.d }))
    }));
    const roles = guild.roles.cache
        .filter(r => r.id !== guild.id && !r.managed)
        .sort((x, y) => y.position - x.position)
        .map(r => { const o = { n: r.name.slice(0, 30), c: r.color ? '#' + r.color.toString(16).padStart(6, '0') : '' }; if (withCounts) o.k = r.members.size; return o; });
    await db.ref('dcserver').set({ channels: channels, roles: Array.from(roles.values()), t: Date.now() });
    console.log('📺 서버 채널/역할 저장: 채널 ' + channels.reduce((a, c) => a + c.list.length, 0) + '개, 역할 ' + roles.size + '개');
}

(async () => {
    let client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
    let canRoles = true;
    try {
        await client.login(TOKEN);
    } catch (e) {
        if (!/disallowed intents/i.test(String(e.message))) throw e;
        console.log('⚠️ 역할 동기화는 건너뜀: 디스코드 개발자 포털 > Bot > "Server Members Intent" 를 켜 주세요. (채팅 집계는 그대로 진행)');
        canRoles = false;
        client = new Client({ intents: [GatewayIntentBits.Guilds] });
        await client.login(TOKEN);
    }
    await new Promise(r => client.once(Events.ClientReady, r));
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) { console.error('[오류] 봇이 이 서버에 없어요. GUILD_ID 와 봇 초대를 확인해 주세요.'); process.exit(1); }
    if (canRoles) { try { await syncRoles(guild); } catch (e) { console.log('⚠️ 역할 동기화 실패: ' + e.message); } }
    try { await syncServer(guild, canRoles); } catch (e) { console.log('⚠️ 서버 채널/역할 저장 실패: ' + e.message); }
    const targets = await listTargets(guild);
    console.log('훑어볼 채널/스레드: ' + targets.size + '곳 (' + (MODE === 'sync' ? '새 메시지만' : '처음부터 전부') + ')');
    if (MODE === 'snapshot') await snapshot(targets); else await sync(targets);
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
