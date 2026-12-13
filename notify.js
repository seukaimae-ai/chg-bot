// 웹사이트 알림 → 디스코드 DM 으로 알려주기
//   npm run notify : (1) 듀오 신청 알림  (2) 새 공지  를 "DM 받기"를 켠 학생에게 개인 DM 으로 보내요.
//  - 학생이 마이페이지 알림창에서 "디스코드 DM으로도 받기"를 켜야 보내요. (notifSettings)
//  - 학생의 디코 아이디(username)로 서버 멤버를 찾아서 DM 을 보내요. (서버 멤버 DM 허용 필요)
//  - 같은 알림을 두 번 보내지 않도록 표시를 남겨요. (notifs/.../d, stats/meta/noticeCursor)
const { Client, GatewayIntentBits, Events } = require('discord.js');

const pKey = e => String(e || '').toLowerCase().replace(/\./g, ',');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const NOTICE_LISTS = ['notice-news', 'home-news'];

async function run({ db, guild, siteUrl, now, delay }) {
    now = now || Date.now();
    const site = siteUrl ? '\n' + siteUrl : '';
    const settings = (await db.ref('notifSettings').once('value')).val() || {};
    const optIn = Object.keys(settings).filter(k => settings[k] && settings[k].dm === true && settings[k].u);
    console.log('DM 받기를 켠 학생: ' + optIn.length + '명');

    // 공지 커서(처음 실행이면 지금까지의 공지는 보내지 않고 기준만 잡아요)
    const meta = (await db.ref('stats/meta').once('value')).val() || {};
    const posts = {};
    for (const lid of NOTICE_LISTS) posts[lid] = (await db.ref('posts/' + lid).once('value')).val() || {};
    const notices = [];
    NOTICE_LISTS.forEach(lid => Object.keys(posts[lid]).forEach(id => {
        const r = posts[lid][id];
        if (id.indexOf('ov_') === 0 || !r || !r.title || r.title === 'ov' || typeof r.t !== 'number') return;
        notices.push({ lid: lid, id: id, t: r.t, title: String(r.title), tag: r.tag || '', e: r.e });
    }));
    notices.sort((a, b) => a.t - b.t);
    const newest = notices.length ? notices[notices.length - 1].t : now;

    if (!optIn.length) {
        if (typeof meta.noticeCursor !== 'number') await db.ref('stats/meta').update({ noticeCursor: Math.max(newest, now) });
        return { sent: 0, failed: 0 };
    }

    // 서버 멤버 (디코 아이디 → 멤버)
    const members = await guild.members.fetch();
    const byName = new Map();
    members.forEach(m => { if (!m.user.bot) byName.set(String(m.user.username || '').toLowerCase(), m); });

    let sent = 0, failed = 0;
    async function dm(userKey, text) {
        const m = byName.get(String(settings[userKey].u).toLowerCase());
        if (!m) { failed++; console.log('  ⚠️ 서버에서 못 찾음: ' + settings[userKey].u); return 2; }
        try { await m.send(text); sent++; if (delay) await sleep(delay); return 1; }
        catch (e) { failed++; console.log('  ⚠️ DM 실패(' + settings[userKey].u + '): ' + (e.message || e)); return 2; }
    }

    // 1) 듀오 신청 알림
    const notifs = (await db.ref('notifs').once('value')).val() || {};
    const upd = {};
    for (const target of Object.keys(notifs)) {
        const s = settings[target];
        if (!s || s.dm !== true || !s.u) continue;
        for (const nid of Object.keys(notifs[target] || {})) {
            const v = notifs[target][nid];
            if (!v || v.ty !== 'duo' || v.d != null) continue;
            if (s.since && typeof v.t === 'number' && v.t < (typeof s.since === 'number' ? s.since : 0)) { upd['notifs/' + target + '/' + nid + '/d'] = 3; continue; } // 켜기 전 알림은 안 보냄
            const r = await dm(target, '🎮 **' + String(v.n || '누군가').slice(0, 20) + '**님이 듀오를 신청했어요!' + site);
            upd['notifs/' + target + '/' + nid + '/d'] = r;
        }
    }

    // 2) 새 공지
    if (typeof meta.noticeCursor !== 'number') {
        upd['stats/meta/noticeCursor'] = Math.max(newest, now);
        console.log('공지 기준 시각을 처음 저장했어요. (지금까지의 공지는 보내지 않아요)');
    } else {
        const fresh = notices.filter(n => n.t > meta.noticeCursor);
        for (const n of fresh) {
            for (const k of optIn) {
                if (pKey(n.e) === k) continue; // 올린 사람 본인 제외
                if (settings[k].since && typeof settings[k].since === 'number' && n.t < settings[k].since) continue;
                await dm(k, '📢 **새 공지가 올라왔어요**' + (n.tag ? ' [' + String(n.tag).slice(0, 10) + ']' : '') + '\n' + n.title.slice(0, 120) + site);
            }
        }
        if (fresh.length) upd['stats/meta/noticeCursor'] = fresh[fresh.length - 1].t;
    }

    if (Object.keys(upd).length) await db.ref().update(upd);
    console.log('✅ DM 보냄 ' + sent + '건, 실패 ' + failed + '건');
    return { sent: sent, failed: failed };
}

module.exports = { run };

if (require.main === module) {
    (async () => {
        const { db, TOKEN, GUILD_ID } = require('./common');
        let client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
        try { await client.login(TOKEN); }
        catch (e) {
            if (/disallowed intents/i.test(String(e.message))) {
                console.error('[오류] 디스코드 개발자 포털 > Bot > "Server Members Intent" 를 켜 주세요. (DM 대상을 찾는 데 필요해요)');
                process.exit(1);
            }
            throw e;
        }
        await new Promise(r => client.once(Events.ClientReady, r));
        const guild = client.guilds.cache.get(GUILD_ID);
        if (!guild) { console.error('[오류] 봇이 이 서버에 없어요. GUILD_ID 와 봇 초대를 확인해 주세요.'); process.exit(1); }
        await run({ db, guild, siteUrl: process.env.SITE_URL || '', delay: 600 });
        process.exit(0);
    })().catch(e => { console.error(e); process.exit(1); });
}
