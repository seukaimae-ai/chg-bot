// 항상 켜 두는 봇 (Render 같은 서버용) — 한 번 켜 두면 아래 일을 전부 실시간으로 해요.
//   1) 채팅/음성 집계 (bot.js 와 같은 일)                          ← LIVE_STATS=0 으로 끌 수 있어요
//   2) 새 학생 입장 → 학생증 환영 (입장/학년 선택 즉시)               ← WELCOME_CHANNEL_ID 가 있어야 해요
//   3) 웹사이트 알림 DM + 출석 알림 (30분마다)                       ← LIVE_NOTIFY=0 으로 끌 수 있어요
//  - 시작할 때/10분마다 "놓친 입장자"가 없는지 한 번 더 확인해서, 재시작 중에 들어온 학생도 환영해요.
//  - Render 무료 서비스가 잠들지 않도록, 웹 주소(/)로 들어오면 "ok" 라고 답해요. (UptimeRobot 이 5분마다 들어와요)
//  - ⚠️ 채팅 집계를 켜면(기본) GitHub 의 "채팅 집계 자동 갱신(sync.yml)" 은 꺼야 해요. 같이 돌면 채팅이 두 번 세어져요.
require('dotenv').config();
const http = require('http');
const { Client, GatewayIntentBits, Events } = require('discord.js');
const { db, TOKEN, GUILD_ID } = require('./common');
const stats = require('./bot');
const welcome = require('./welcome');
const notify = require('./notify');

const SITE_URL = process.env.SITE_URL || '';
const CHANNEL = process.env.WELCOME_CHANNEL_ID || '';
const WAIT_MIN = process.env.WELCOME_WAIT_MIN ? parseInt(process.env.WELCOME_WAIT_MIN, 10) : 90;
const USE_STATS = process.env.LIVE_STATS !== '0';
const USE_NOTIFY = process.env.LIVE_NOTIFY !== '0';
const WELCOME_SWEEP_MS = 10 * 60 * 1000;
const NOTIFY_MS = 30 * 60 * 1000;

// ---- Render 가 "서비스가 살아 있나?" 확인하는 웹 주소 ----
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('ok'); })
    .listen(PORT, () => console.log('웹 주소 응답 준비됨 (포트 ' + PORT + ')'));

const client = new Client({ intents: stats.INTENTS.concat([GatewayIntentBits.GuildMembers]) });
if (USE_STATS) stats.attach(client);

// ---- 같은 일이 겹쳐서 돌지 않게 한 줄로 세워요 ----
function once(name, fn) {
    let busy = false, again = false;
    const go = async () => {
        if (busy) { again = true; return; }
        busy = true;
        try { await fn(); } catch (e) { console.error('[' + name + ' 오류]', e && e.message || e); }
        busy = false;
        if (again) { again = false; setTimeout(go, 1500); }
    };
    return go;
}

let guild = null;
const welcomeNow = once('환영', () => welcome.run({ db, guild, siteUrl: SITE_URL, channelId: CHANNEL, waitMin: WAIT_MIN, useCache: true }));
const notifyNow = once('알림', () => notify.run({ db, guild, siteUrl: SITE_URL, delay: 600 }));
let t = null;
const welcomeSoon = () => { clearTimeout(t); t = setTimeout(welcomeNow, 4000); }; // 이벤트가 몰려도 한 번만

client.on(Events.GuildMemberAdd, m => { if (m.guild.id === GUILD_ID && !m.user.bot) welcomeSoon(); });
client.on(Events.GuildMemberUpdate, (o, n) => {
    if (n.guild.id !== GUILD_ID || n.user.bot) return;
    const rolesChanged = o.roles.cache.size !== n.roles.cache.size || o.pending !== n.pending;
    if (rolesChanged) welcomeSoon(); // 온보딩에서 학년을 고르면 역할이 붙어요
});

client.once(Events.ClientReady, async () => {
    guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) { console.error('[오류] 봇이 이 서버에 없어요. GUILD_ID 와 봇 초대를 확인해 주세요.'); process.exit(1); }
    console.log('✅ 켜졌어요: ' + guild.name + (USE_STATS ? ' · 집계 ON' : '') + (CHANNEL ? ' · 환영 ON' : ' · 환영 OFF(WELCOME_CHANNEL_ID 없음)') + (USE_NOTIFY ? ' · 알림 ON' : ''));
    try { await guild.members.fetch(); } catch (e) { console.error('멤버 목록 불러오기 실패:', e.message); }
    if (CHANNEL) { await welcomeNow(); setInterval(welcomeNow, WELCOME_SWEEP_MS); }
    if (USE_NOTIFY) { setTimeout(notifyNow, 60 * 1000); setInterval(notifyNow, NOTIFY_MS); }
});

async function shutdown() {
    console.log('종료하는 중…');
    try { if (USE_STATS) await stats.flush(); } catch (e) { console.error(e); }
    process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', e => console.error('[처리되지 않은 오류]', e));
client.on('error', e => console.error('[디스코드 오류]', e));

client.login(TOKEN).catch(e => {
    if (/disallowed intents/i.test(String(e.message))) console.error('[오류] 디스코드 개발자 포털 > Bot > "Server Members Intent" 를 켜 주세요.');
    else console.error(e);
    process.exit(1);
});
